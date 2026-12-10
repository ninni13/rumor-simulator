import { diagnosticSchema, GenerationRequestError, quotaExhaustedMessage } from "./generation-diagnostics";
import { retryAfterMs } from "./provider-limits";
import type { GenerationDiagnostic } from "./generation-diagnostics";
import { readResponseTrace, type QuotaBucket, type RequestTrace, type TokenEstimate } from "./request-trace";

type Scope = Pick<GenerationDiagnostic, "provider" | "stage">;
export type RateWait = Scope & { seconds: number; reason?: "estimated_tokens" };
export type RequestBudget = { retries: number; deadline?: number };
type Tracking = {
  model: string;
  estimate: TokenEstimate;
  record?: (event: RequestTrace) => void;
};

const spacingMs = 350;
const maxWaitMs = 75_000;
const maxRetries = 2;
const quotaHoldMs = 60_000;

function wait(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

export function rateFailure(diagnostic: GenerationDiagnostic | undefined) {
  return diagnostic?.code === "rate_limited" || diagnostic?.code === "quota_exhausted";
}

function tokenDemand(provider: Scope["provider"], bucket: QuotaBucket["kind"], estimate: TokenEstimate) {
  if (bucket === "requests" || bucket === "daily-requests") return 1;
  if (bucket === "input-tokens") return estimate.inputTokens;
  if (bucket === "output-tokens") return estimate.outputAllowance;
  if (provider === "openai") return Math.max(estimate.inputTokens, estimate.outputAllowance);
  return estimate.inputTokens + estimate.outputAllowance;
}

export function createRequestScheduler() {
  // Provider-scoped for the tab: no credential, request body, or raw reply is retained here.
  type Lane = { tail: Promise<void>; next: number; cooldown: number; quota: boolean;
    limitsByModel: Map<string, (QuotaBucket & { resetAt: number })[]>; forecast: Map<string, number> };
  const lanes = new Map<Scope["provider"], Lane>();
  const stopped = new WeakMap<AbortSignal, GenerationRequestError>();

  async function send(request: () => Promise<Response>, scope: Scope, signal: AbortSignal, onWait?: (wait: RateWait | null) => void,
    budget: RequestBudget = { retries: 0 }, tracking?: Tracking) {
    const lane: Lane = lanes.get(scope.provider) ?? { tail: Promise.resolve(), next: 0, cooldown: 0, quota: false, limitsByModel: new Map(), forecast: new Map() };
    lanes.set(scope.provider, lane);
    const prior = lane.tail;
    let release!: () => void;
    const done = new Promise<void>((resolve) => { release = resolve; });
    lane.tail = prior.then(() => done);
    let detach: (() => void) | undefined;
    function record(entry: Pick<RequestTrace, "event" | "reason" | "waitMs" | "status" | "providerReported" | "code" | "providerReason" | "providerCode" | "providerStatus" | "providerRequestId" | "retryAfterSeconds">) {
      tracking?.record?.({ ...scope, ...entry, model: tracking.model, estimate: tracking.estimate, retry: budget.retries, at: Date.now() });
    }
    try {
      signal.throwIfAborted();
      await Promise.race([prior, new Promise<never>((_, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        detach = () => signal.removeEventListener("abort", abort);
      })]);
      budget.deadline ??= Date.now() + maxWaitMs;
      let lastDiagnostic: GenerationDiagnostic | undefined;
      function pause(reason: NonNullable<RequestTrace["reason"]>, until = lane.cooldown): never {
        const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
        const error = new GenerationRequestError(lane.quota ? quotaExhaustedMessage
          : "Provider rate limit reached. Resume when the cooldown ends.", {
          ...lastDiagnostic, ...scope, code: lane.quota ? "quota_exhausted" : "rate_limited",
          retryAfterSeconds: seconds,
        });
        stopped.set(signal, error);
        record({ event: "paused", reason, waitMs: seconds * 1000, code: error.diagnostic?.code });
        throw error;
      }
      for (;;) {
        signal.throwIfAborted();
        const interrupted = stopped.get(signal);
        if (interrupted) { record({ event: "paused", reason: "run_paused" }); throw interrupted; }
        if (lane.cooldown <= Date.now()) lane.quota = false;
        const now = Date.now();
        const tokenUntil = tracking ? Math.max(0, ...(lane.limitsByModel.get(tracking.model) ?? [])
          .filter((bucket) => bucket.resetAt > now && bucket.remaining < tokenDemand(scope.provider, bucket.kind, tracking.estimate))
          .map(({ resetAt }) => resetAt)) : 0;
        const estimateWait = tokenUntil > lane.cooldown;
        if (tracking) lane.forecast.set(tracking.model, tokenUntil);
        const cooldownUntil = Math.max(lane.cooldown, tokenUntil);
        if (lane.quota) pause("quota");
        if (cooldownUntil > now) {
          record({ event: "waiting", reason: estimateWait ? "estimated_tokens" : "retry_after", waitMs: cooldownUntil - now });
          if (cooldownUntil > budget.deadline) pause("wait_limit", cooldownUntil);
        }
        while (Date.now() < Math.max(cooldownUntil, lane.next)) {
          const now = Date.now();
          if (cooldownUntil > now) onWait?.({ ...scope, seconds: Math.ceil((cooldownUntil - now) / 1000),
            ...(estimateWait && { reason: "estimated_tokens" as const }) });
          await wait(Math.min(cooldownUntil > now ? 1000 : spacingMs, Math.max(cooldownUntil, lane.next) - now), signal);
        }
        onWait?.(null);
        let response: Response;
        try { response = await request(); }
        catch (error) { if (!signal.aborted) record({ event: "network_error" }); throw error; }
        // Even an aborted request may already have returned a usable quota signal.
        lane.next = Date.now() + spacingMs;
        const providerReported = readResponseTrace(response);
        if (tracking) lane.limitsByModel.set(tracking.model, (providerReported?.limits ?? []).flatMap((bucket) =>
          bucket.resetInMs ? [{ ...bucket, resetAt: Date.now() + bucket.resetInMs }] : []));
        const cooldown = retryAfterMs(response.headers.get("X-Rumor-Cooldown"));
        if (cooldown !== undefined) lane.cooldown = Math.max(lane.cooldown, Date.now() + cooldown);
        const parsed = response.ok ? undefined : diagnosticSchema.safeParse((await response.clone().json().catch(() => undefined))?.diagnostic);
        const diagnostic = parsed?.success ? parsed.data : undefined;
        const reset = retryAfterMs(response.headers.get("Retry-After"));
        record({ event: "response", status: response.status, providerReported, code: diagnostic?.code, providerReason: diagnostic?.providerReason, providerCode: diagnostic?.providerCode, providerStatus: diagnostic?.providerStatus, providerRequestId: diagnostic?.requestId,
          retryAfterSeconds: reset === undefined ? undefined : Math.ceil(reset / 1000) });
        if (response.status !== 429) {
          if (response.headers.get("X-Rumor-Quota") === "exhausted") {
            lane.quota = true;
            if (!cooldown) lane.cooldown = Math.max(lane.cooldown, Date.now() + quotaHoldMs);
          }
          return response;
        }
        lastDiagnostic = diagnostic;
        lane.quota = lastDiagnostic?.code === "quota_exhausted";
        const backoff = 2_000 * 2 ** budget.retries;
        lane.cooldown = Math.max(lane.cooldown, Date.now() + (lane.quota
          ? Math.max(quotaHoldMs, reset ?? 0)
          : Math.max(backoff, reset ?? 0)));
        if (lane.quota) pause("quota");
        if (lastDiagnostic?.retryAllowed === false) pause("provider_no_retry");
        if (budget.retries === maxRetries) pause("retry_limit");
        budget.retries++;
      }
    } catch (error) {
      if (signal.aborted) record({ event: "cancelled" });
      throw error;
    } finally {
      detach?.();
      release();
    }
  }

  function cooldown(provider: Scope["provider"], model?: string, now = Date.now()) {
    const lane = lanes.get(provider);
    if (!lane) return null;
    const forecast = model ? lane.forecast.get(model) ?? 0 : 0;
    const until = Math.max(forecast, lane.cooldown);
    return until > now ? { until, quota: lane.quota && lane.cooldown > now, estimated: forecast > lane.cooldown } : null;
  }

  return { send, cooldown };
}

export const requestScheduler = createRequestScheduler();
