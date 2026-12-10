import type { QuotaBucket } from "./request-trace";
import type { ProviderId } from "./types";

export function retryAfterMs(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return;
  const header = value.trim();
  if (/^\d+$/.test(header)) {
    const delay = Number(header) * 1_000;
    return Number.isSafeInteger(delay) ? delay : undefined;
  }
  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(header)) return;
  const timestamp = Date.parse(header);
  if (Number.isFinite(timestamp)) return Math.max(0, timestamp - now);
}

function durationMs(value: string | undefined): number | undefined {
  if (!value || !/^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/.test(value)) return;
  const units: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  const result = [...value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g)]
    .reduce((sum, [, n, unit]) => sum + Number(n) * units[unit], 0);
  return Number.isSafeInteger(Math.ceil(result)) ? Math.ceil(result) : undefined;
}

const limitHeaders: Record<ProviderId, { prefix: string; buckets: string[] }> = {
  groq: { prefix: "x-ratelimit", buckets: ["requests", "tokens"] },
  openai: { prefix: "x-ratelimit", buckets: ["requests", "tokens", "project-tokens"] },
  anthropic: { prefix: "anthropic-ratelimit", buckets: ["requests", "tokens", "input-tokens", "output-tokens"] },
  // Gemini exposes RetryInfo and QuotaFailure but no portable remaining-bucket headers.
  gemini: { prefix: "", buckets: [] },
};

export function providerLimit(provider: ProviderId, input: Record<string, string> | undefined, limited: boolean,
  error?: { code?: unknown; type?: unknown; details?: unknown }, now = Date.now()) {
  const headers = new Headers(input);
  const { prefix, buckets } = limitHeaders[provider];
  const waits: number[] = [];
  const retryAfter = retryAfterMs(headers.get("retry-after"), now);
  if (retryAfter !== undefined && limited) waits.push(retryAfter);
  const retryAfterMsHeader = headers.get("retry-after-ms");
  if (provider === "openai" && limited && retryAfterMsHeader && /^\d+$/.test(retryAfterMsHeader)
    && Number.isSafeInteger(Number(retryAfterMsHeader))) waits.push(Number(retryAfterMsHeader));
  const retryAfterInMs = waits.length ? Math.max(...waits) : undefined;
  let retryAdviceInMs: number | undefined;

  const limits: QuotaBucket[] = [];
  for (const bucket of buckets) {
    const key = provider === "anthropic" ? `${prefix}-${bucket}-remaining` : `${prefix}-remaining-${bucket}`;
    const remaining = headers.get(key);
    if (!remaining || !/^\d+$/.test(remaining) || !Number.isSafeInteger(Number(remaining))) continue;
    const reset = provider === "anthropic" ? headers.get(`${prefix}-${bucket}-reset`) : headers.get(`${prefix}-reset-${bucket}`);
    const delta = provider === "anthropic" && reset && /^\d{4}-\d\d-\d\dT/.test(reset)
      ? Math.max(0, Date.parse(reset) - now) : durationMs(reset ?? undefined);
    const resetInMs = delta !== undefined && Number.isFinite(delta) ? Math.ceil(delta) : undefined;
    const kind = provider === "groq" && bucket === "requests" ? "daily-requests" : bucket as QuotaBucket["kind"];
    limits.push({ kind, remaining: Number(remaining), resetInMs });
    if (Number(remaining) === 0 && resetInMs !== undefined) waits.push(resetInMs);
  }

  let quota = limits.some(({ kind, remaining }) => kind === "daily-requests" && remaining === 0);
  if (limited) {
    const details = error?.details;
    const info = Array.isArray(details) ? details : [];
    const billingCodes = ["insufficient_quota", "billing_hard_limit_reached", "spend_limit_exceeded", "spend_cap_exceeded", "enforced_spend_limit_reached"];
    quota ||= [error?.code, error?.type, details && typeof details === "object" && "error_code" in details ? details.error_code : undefined]
      .some((value) => typeof value === "string" && billingCodes.includes(value));
    if (provider === "gemini") {
      for (const detail of info) {
        if (!detail || typeof detail !== "object") continue;
        if (detail["@type"] === "type.googleapis.com/google.rpc.RetryInfo" && typeof detail.retryDelay === "string") {
          const delay = durationMs(detail.retryDelay);
          if (delay !== undefined) {
            waits.push(delay);
            retryAdviceInMs = Math.max(retryAdviceInMs ?? 0, delay);
          }
        }
        if (detail["@type"] === "type.googleapis.com/google.rpc.QuotaFailure" && Array.isArray(detail.violations)) {
          quota ||= detail.violations.some((violation: { quotaId?: unknown; quotaMetric?: unknown; quotaValue?: unknown } | null) =>
            [violation?.quotaId, violation?.quotaMetric].some((name) => typeof name === "string" && /per[_ -]?day/i.test(name))
              || violation?.quotaValue === "0" || violation?.quotaValue === 0);
        }
      }
    }
  }
  return { limits, quota, retryAfterInMs: retryAfterInMs ?? retryAfter, retryAdviceInMs, delayMs: waits.length ? Math.max(...waits) : undefined,
    retryAllowed: headers.get("x-should-retry") !== "false" };
}
