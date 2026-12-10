import { afterEach, expect, it, vi } from "vitest";
import { providerLimit, retryAfterMs } from "./provider-limits";
import { createRequestScheduler } from "./rate-limit";

afterEach(() => vi.useRealTimers());
const context = { provider: "groq", stage: "retell" } as const;
const scope = (stage: "facts" | "analyze") => ({ ...context, stage });
const abort = () => new AbortController().signal;
const limited = (headers: HeadersInit = {}, code = "rate_limited", extra = {}) => Response.json({
  diagnostic: { ...context, code, providerStatus: 429, ...extra },
}, { status: 429, headers });
const ok = () => Response.json({ ok: true });

it("parses Retry-After, depleted buckets, and provider-specific quota details", () => {
  expect(retryAfterMs("3")).toBe(3000);
  expect(retryAfterMs("Wed, 21 Oct 2015 07:28:00 GMT", Date.parse("2015-10-21T07:27:58Z"))).toBe(2000);
  for (const bad of ["-2", "1.5", "Bearer test", "1000 ms"]) expect(retryAfterMs(bad)).toBeUndefined();
  expect(providerLimit("groq", { "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "2m59.56s" }, true))
    .toMatchObject({ quota: true, delayMs: 179560 });
  expect(providerLimit("openai", { "retry-after-ms": "700", "x-ratelimit-remaining-project-tokens": "0",
    "x-ratelimit-reset-project-tokens": "1.5s", "x-ratelimit-remaining-requests": "9", "x-ratelimit-reset-requests": "3m" }, true))
    .toMatchObject({ quota: false, delayMs: 1500 });
  expect(providerLimit("openai", {}, true, { code: "insufficient_quota" })).toMatchObject({ quota: true });
  expect(providerLimit("anthropic", { "anthropic-ratelimit-output-tokens-remaining": "0",
    "anthropic-ratelimit-output-tokens-reset": "2026-12-10T00:00:02Z" }, false, undefined, Date.parse("2026-12-10T00:00:00Z")))
    .toMatchObject({ delayMs: 2000 });
  expect(providerLimit("anthropic", {}, true, { details: { error_code: "enforced_spend_limit_reached" } })).toMatchObject({ quota: true });
  expect(providerLimit("gemini", {}, true, { details: [
    { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "5.3s" },
    { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel" }] },
  ] })).toMatchObject({ quota: true, delayMs: 5300, retryAdviceInMs: 5300 });
});

it("bounds consecutive 429s and shows the remaining wait", async () => {
  vi.useFakeTimers({ now: 0 });
  const scheduler = createRequestScheduler();
  const times: number[] = [];
  const send = async () => {
    times.push(Date.now());
    return limited(times.length === 1 ? { "Retry-After": "3" } : {});
  };
  const onWait = vi.fn();
  const rejected = expect(scheduler.send(send, context, abort(), onWait)).rejects.toMatchObject({
    diagnostic: { code: "rate_limited", retryAfterSeconds: 8 },
  });
  await vi.runAllTimersAsync();
  await rejected;
  expect(times).toEqual([0, 3000, 7000]);
  expect(onWait).toHaveBeenCalledWith({ ...context, seconds: 3 });
  expect(onWait).toHaveBeenCalledWith({ ...context, seconds: 1 });
});

it("serializes across phases and observes proactive cooldown before the next call", async () => {
  vi.useFakeTimers({ now: 0 });
  const scheduler = createRequestScheduler();
  const signal = abort();
  const starts: [string, number][] = [];
  const send = (stage: string, result: Response) => async () => { starts.push([stage, Date.now()]); return result; };
  const requests = Promise.all([
    scheduler.send(send("retell", new Response(null, { headers: { "X-Rumor-Cooldown": "5" } })), context, signal),
    scheduler.send(send("facts", ok()), scope("facts"), signal),
    scheduler.send(send("analyze", ok()), scope("analyze"), signal),
  ]);
  await vi.runAllTimersAsync();
  await requests;
  expect(starts).toEqual([["retell", 0], ["facts", 5000], ["analyze", 5350]]);
});

it.each([
  { response: () => limited({ "Retry-After": "120" }), code: "rate_limited", wait: 120 },
  { response: () => limited({}, "quota_exhausted"), code: "quota_exhausted", wait: 60 },
  { response: () => limited({}, "rate_limited", { retryAllowed: false }), code: "rate_limited", wait: 2 },
])("pauses $code, avoids repeated traffic, and recovers after the indicated cooldown", async ({ response, code, wait }) => {
  vi.useFakeTimers({ now: 0 });
  const scheduler = createRequestScheduler();
  const send = vi.fn(async () => response());
  const signal = abort();
  await expect(scheduler.send(send, context, signal)).rejects.toMatchObject({ diagnostic: { code } });
  const queued = vi.fn(async () => ok());
  await expect(scheduler.send(queued, scope("facts"), signal)).rejects.toMatchObject({ diagnostic: { code } });
  expect(scheduler.cooldown("groq")?.until).toBe(wait * 1000);
  expect(queued).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(wait * 1000);
  expect((await scheduler.send(queued, scope("analyze"), abort())).ok).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
});

it("aborts a pending backoff and does not retry other HTTP errors", async () => {
  vi.useFakeTimers({ now: 0 });
  const scheduler = createRequestScheduler();
  const controller = new AbortController();
  const send = vi.fn(async () => limited());
  const result = scheduler.send(send, context, controller.signal);
  const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
  await vi.advanceTimersByTimeAsync(100);
  controller.abort();
  await rejected;
  expect(send).toHaveBeenCalledTimes(1);
  const other = vi.fn(async () => new Response(null, { status: 502 }));
  const next = scheduler.send(other, scope("facts"), abort());
  await vi.runAllTimersAsync();
  expect((await next).status).toBe(502);
  expect(other).toHaveBeenCalledTimes(1);
});

it("shares the 429 budget with the repair of the same logical request", async () => {
  vi.useFakeTimers({ now: 0 });
  const scheduler = createRequestScheduler();
  const signal = abort();
  const budget = { retries: 0 };
  const original = vi.fn().mockResolvedValueOnce(limited()).mockResolvedValueOnce(limited())
    .mockResolvedValueOnce(new Response(null, { status: 502 }));
  const first = scheduler.send(original, scope("analyze"), signal, undefined, budget);
  await vi.runAllTimersAsync();
  expect((await first).status).toBe(502);
  const repair = vi.fn(async () => limited());
  const rejected = expect(scheduler.send(repair, scope("analyze"), signal, undefined, budget)).rejects.toMatchObject({
    diagnostic: { code: "rate_limited" },
  });
  await vi.runAllTimersAsync();
  await rejected;
  expect(original).toHaveBeenCalledTimes(3);
  expect(repair).toHaveBeenCalledTimes(1);
});

it.each([
  { provider: "groq", expected: 5000 },
  { provider: "openai", expected: 350 },
] as const)("schedules positive token balances using the $provider bucket semantics", async ({ provider, expected }) => {
  vi.useFakeTimers({ now: 0 });
  const scheduler = createRequestScheduler();
  const signal = abort();
  const record = vi.fn();
  const onWait = vi.fn();
  const tracking = { model: "model", estimate: { inputTokens: 100, outputAllowance: 60 }, record };
  const providerReported = { limits: [{ kind: "tokens", remaining: 159, resetInMs: 5000 }], usage: { inputTokens: 37 } };
  await scheduler.send(async () => new Response(null, { headers: { "X-Rumor-Trace": JSON.stringify(providerReported) } }),
    { provider, stage: "retell" }, signal, undefined, undefined, tracking);
  const send = vi.fn(async () => Date.now());
  const result = scheduler.send(async () => { await send(); return ok(); }, { provider, stage: "analyze" },
    signal, onWait, { retries: 0 }, tracking);
  await vi.runAllTimersAsync();
  expect((await result).ok).toBe(true);
  await expect(send.mock.results[0].value).resolves.toBe(expected);
  expect(record).toHaveBeenCalledWith(expect.objectContaining({ event: "response", providerReported, estimate: tracking.estimate }));
  if (provider === "groq") {
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ event: "waiting", reason: "estimated_tokens", retry: 0 }));
    expect(onWait).toHaveBeenCalledWith({ provider, stage: "analyze", reason: "estimated_tokens", seconds: 5 });
  } else expect(onWait).toHaveBeenCalledExactlyOnceWith(null);
});

it("uses Anthropic input/output buckets and ignores Groq-style metadata for Gemini", () => {
  const fields = {
    "anthropic-ratelimit-input-tokens-remaining": "1200",
    "anthropic-ratelimit-input-tokens-reset": "2026-12-10T00:00:02Z",
    "anthropic-ratelimit-output-tokens-remaining": "200",
    "x-ratelimit-remaining-requests": "0",
    "x-ratelimit-reset-requests": "2m",
  };
  const now = Date.parse("2026-12-10T00:00:00Z");
  expect(providerLimit("anthropic", fields, false, undefined, now).limits).toEqual([
    { kind: "input-tokens", remaining: 1200, resetInMs: 2000 },
    { kind: "output-tokens", remaining: 200, resetInMs: undefined },
  ]);
  expect(providerLimit("gemini", fields, false, undefined, now)).toMatchObject({ limits: [], quota: false });
});
