import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";
import { DEMO_EXPERIMENTS } from "@/lib/demo-data";
import { evidenceFragments } from "@/lib/evidence";
import { analysisRepairFor, diagnosticSchema, providerReasonMessages, quotaExhaustedMessage } from "@/lib/generation-diagnostics";
import { errorLabel } from "@/lib/labels";
import { readResponseTrace } from "@/lib/request-trace";
import { PROVIDERS } from "@/lib/config";

const settings = { provider: "groq", model: "openai/gpt-oss-20b", apiKey: "test-only-key" };
const source = "已報名者資格保留。";
const output = "原報名有效。";
const facts = [{ id: "f1", text: source }];
const node = { id: "agent-1", output };
const retained = { status: "retained", outputRef: "p1", reason: "語意等價" };
const retainedOutput = { facts: { f1: retained }, distortions: [] };
const providerFetch = vi.fn<typeof fetch>();

function postOnce(body: object) {
  return POST(new Request("http://localhost/api/generate", {
    method: "POST", body: JSON.stringify({ ...settings, ...body }),
  }));
}

async function post(body: object) {
  const first = await postOnce(body);
  if (first.ok || first.status === 429) return first;
  const diagnostic = diagnosticSchema.safeParse((await first.clone().json()).diagnostic);
  const repair = diagnostic.success && analysisRepairFor(diagnostic.data);
  return repair ? postOnce({ ...body, repair }) : first;
}

function reply(data: unknown, finishReason = "stop", rawText?: string) {
  providerFetch.mockResolvedValueOnce(Response.json({
    id: "mock", object: "chat.completion", created: 0, model: settings.model,
    choices: [{ index: 0, finish_reason: finishReason, message: { role: "assistant", content: rawText ?? JSON.stringify(data) } }],
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  }, { headers: { "x-request-id": "req_mock_output" } }));
}

function providerBody(index: number) {
  return JSON.parse(String(providerFetch.mock.calls[index][1]?.body));
}

function rejectGroqJson(requestId = "req_mock_schema") {
  providerFetch.mockResolvedValueOnce(Response.json({ error: {
    code: "json_validate_failed", message: settings.apiKey, failed_generation: "private rejected generation",
  } }, { status: 400, headers: { "x-groq-request-id": requestId } }));
}

beforeEach(() => {
  providerFetch.mockReset();
  vi.stubGlobal("fetch", providerFetch);
});
afterEach(() => vi.unstubAllGlobals());

it("uses native Groq Schema and binds request IDs after repairing evidence", async () => {
  reply({ facts: [source] });
  const extraction = await post({ action: "facts", source });
  expect(await extraction.json()).toEqual({ facts });
  expect(providerBody(0)).toMatchObject({
    reasoning_effort: "low",
    response_format: { type: "json_schema", json_schema: { strict: true, schema: { required: ["facts"], additionalProperties: false } } },
  });
  expect(JSON.stringify(providerBody(0).messages)).toContain("independently judgeable claims");
  reply({ ...retainedOutput, facts: { f1: { ...retained, outputRef: "s1" } } });
  reply(retainedOutput);
  const savedFacts = [{ id: "original-fact-id", text: source }];
  const analysis = await post({ action: "analyze", source, facts: savedFacts, node: { ...node, id: "agent-7" } });
  expect(analysis.status).toBe(200);
  expect((await analysis.json()).analysis).toMatchObject({ nodeId: "agent-7", retentionRate: 1,
    facts: [{ id: "original-fact-id", status: "retained", evidence: output, reason: "語意等價" }] });
  const prompt = JSON.stringify(providerBody(1).messages);
  expect(prompt).toContain(output);
  expect(prompt).not.toMatch(/agent-|original-fact-id|nodeId/);
  expect(JSON.stringify(providerBody(2).messages)).toContain("Repair the evidence references");
  expect(providerFetch).toHaveBeenCalledTimes(3);
});

it.each([
  { data: { facts: {}, distortions: [] }, raw: undefined, code: "missing_id" },
  { data: { facts: { ...retainedOutput.facts, privateUnknownId: retained }, distortions: [] }, raw: undefined, code: "unknown_id" },
  { data: null, raw: `{"facts":{"f1":${JSON.stringify(retained)},"\\u00661":${JSON.stringify(retained)}},"distortions":[]}`, code: "duplicate_id" },
  { data: { facts: { f1: { ...retained, status: "none" } }, distortions: [] }, raw: undefined, code: "schema_mismatch" },
])("reports $code and no result after one repair", async ({ data, raw, code }) => {
  reply(data, "stop", raw);
  reply(data, "stop", raw);
  const response = await post({ action: "analyze", source, facts, node });
  expect(response.status).toBe(502);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const result = await response.json();
  expect(result.diagnostic).toMatchObject({ stage: "analyze", code, attempt: 2, requestId: "req_mock_output" });
  expect(result).not.toHaveProperty("analysis");
  expect(JSON.stringify(result)).not.toContain("privateUnknownId");
  expect(providerFetch).toHaveBeenCalledTimes(2);
});

it("assigns fact IDs only after extraction of separate claims", async () => {
  const scheduleSource = "因空調檢修，原訂週五上午十點的導覽改到週六上午十一點。";
  const claims = ["導覽因空調檢修而改期。", "導覽原訂週五上午十點。", "導覽改在週六上午十一點。"];
  reply({ facts: claims });
  const extraction = await post({ action: "facts", source: scheduleSource });
  expect(extraction.status).toBe(200);
  const extracted = await extraction.json();
  expect(extracted.facts).toEqual(claims.map((text, index) => ({ id: `f${index + 1}`, text })));
  const prompt = providerBody(0).messages.find(({ role }: { role: string }) => role === "user").content;
  expect(prompt).toContain("Separate the stated reason for a schedule change from the original schedule and the new schedule.");
  expect(prompt).toContain(`Source data: ${JSON.stringify(scheduleSource)}`);

  const omitted = { status: "omitted", outputRef: "", reason: "缺少原始資訊。" };
  reply({ facts: { f3: retained, f2: omitted, f1: omitted },
    distortions: ["f1", "f2"].map((factId, index) => ({ type: "omission", factId, sourceRef: `s${index + 1}`, outputRef: "", reason: "缺少原始資訊。" })) });
  const response = await post({ action: "analyze", source: scheduleSource, ...extracted,
    node: { id: "agent-1", output: "導覽改在週六上午十一點。" } });
  expect(response.status).toBe(200);
  expect((await response.json()).analysis).toMatchObject({ retentionRate: 1 / 3,
    facts: [{ id: "f1", status: "omitted" }, { id: "f2", status: "omitted" }, { id: "f3", status: "retained" }] });
});

it("handles an empty source fact list without manufacturing a score", async () => {
  reply({ facts: {}, distortions: [] });
  const response = await post({ action: "analyze", source, facts: [], node });
  expect(response.status).toBe(200);
  expect((await response.json()).analysis).toMatchObject({ facts: [], retentionRate: null });
  expect(providerBody(0).response_format.json_schema.schema.properties.facts).toMatchObject({
    type: "object", properties: {}, additionalProperties: false,
  });
});

it("rejects ambiguous request IDs before asking the provider to analyze", async () => {
  const response = await post({ action: "analyze", source, facts: [...facts, ...facts], node });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ diagnostic: { stage: "analyze", code: "duplicate_id" } });
  expect(providerFetch).not.toHaveBeenCalled();
});

it.each([
  { finish: "length", text: "活動星期日開始。", reason: "length", code: "output_truncated" },
  { finish: "stop", text: "因", reason: "stop", code: "invalid_retelling" },
  { finish: "content_filter", text: "活動星期日開始。", reason: "content-filter", code: "output_blocked" },
  { finish: "stop", text: "", reason: "stop", code: "invalid_retelling" },
])("rejects abnormal retellings with finish $finish and diagnostic $code", async ({ finish, text, reason, code }) => {
  providerFetch.mockResolvedValueOnce(Response.json({
    id: "mock", object: "chat.completion", created: 0, model: settings.model,
    choices: [{ index: 0, finish_reason: finish, message: { role: "assistant", content: text, reasoning: "private reasoning" } }],
    usage: { prompt_tokens: 50, completion_tokens: 500, total_tokens: 550, completion_tokens_details: { reasoning_tokens: 470 } },
  }, { headers: { "x-groq-request-id": "req_retell" } }));
  const response = await post({ action: "retell", role: { id: "simplifying", name: "簡化", behavior: "" },
    received: [{ parentId: "source", text: "因場地維修，活動改到星期日。" }] });
  expect(response.status).toBe(502);
  const body = await response.json();
  expect(body.diagnostic).toMatchObject({ stage: "retell", code, finishReason: reason,
    requestId: "req_retell", maxOutputTokens: 500, outputTokens: 500, reasoningTokens: 470 });
  expect(body).not.toHaveProperty("text");
  expect(JSON.stringify(body)).not.toContain("private reasoning");
  expect(providerBody(0)).toMatchObject({ max_tokens: 500, reasoning_effort: "low" });
  expect(providerBody(0).stream ?? false).toBe(false);
  expect(providerFetch).toHaveBeenCalledTimes(1);
});

it.each([
  { input: "通知大家，講座改在週日，原先的場次改為星期天。", output: "講座改在週日。" },
  { input: "講座改在週日，已報名者資格保留。", output: "講座改在週日，已報名者資格保留。" },
  { input: "好", output: "好" },
])("sends the simplifying priorities and accepts a complete retelling of $input", async ({ input, output }) => {
  reply(null, "stop", ` ${output} `);
  const response = await post({ action: "retell", role: { id: "simplifying", name: "簡化", behavior: "" },
    received: [{ parentId: "agent-1", text: input }] });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ text: output });
  expect(providerBody(0).messages).toEqual([
    { role: "system", content: expect.stringContaining("優先濃縮文字") },
    { role: "user", content: expect.stringContaining(`<upstream_message index="1" parent_id="agent-1">\n${input}\n</upstream_message>`) },
  ]);
});

it.each([
  { output: "請留意！若工程延誤，活動可能改期。", evidence: "若工程延誤，活動可能改期。", types: [], status: "retained", reason: "提醒語氣不改變條件或確定性。" },
  { output: "若工程延誤，活動很可能改期。", evidence: "若工程延誤，活動很可能改期。", types: ["exaggeration", "alteration"], status: "altered", reason: "將可能改為很可能。" },
])("keeps the mocked style or certainty judgment grounded for $output", async ({ output, evidence, types, status, reason }) => {
  const source = "若工程延誤，活動可能改期。";
  const outputRef = types.length ? "p1..p2" : "p2..p3";
  reply({ facts: { f1: { status, outputRef, reason } },
    distortions: types.map((type) => ({ type, factId: "f1", sourceRef: "s1..s2", outputRef, reason })) });
  const response = await postOnce({ action: "analyze", source, facts: [{ id: "f1", text: source }], node: { id: "agent-1", output } });
  expect(response.status).toBe(200);
  const { analysis } = await response.json();
  expect(analysis.facts[0]).toMatchObject({ status, evidence });
  expect(analysis.distortions.map(({ type }: { type: string }) => type)).toEqual(types);
  expect(analysis.retentionRate).toBe(status === "retained" ? 1 : 0);
  expect(JSON.stringify(providerBody(0).messages)).toContain("Paired examples for calibration only");
});

it("uses the same seven original facts for a full copy, a simplification, and its downstream copy", async () => {
  const fixture = DEMO_EXPERIMENTS[0];
  const concise = "市立圖書館的媒體識讀講座改在週日下午兩點，已報名者資格保留。";
  const originalReferences = ["s1", "s2", "s2", "s3", "s4", "s5..s6", "s7"];
  const conciseReferences = ["", "", "p1", "", "p2", "", ""];
  const makeJudgments = (references: string[]) => ({
    facts: Object.fromEntries(fixture.facts.map(({ id }, index) => [id, {
      status: references[index] ? "retained" : "omitted", outputRef: references[index],
      reason: references[index] ? "保留此項資訊。" : "未提此項資訊。",
    }])),
    distortions: fixture.facts.flatMap((_, index) => references[index] ? [] : [{ type: "omission",
      factId: fixture.facts[index].id, sourceRef: originalReferences[index], outputRef: "", reason: "缺少原始資訊。" }]),
  });
  const request = { action: "analyze", source: fixture.source, facts: fixture.facts };
  const fullRefs = originalReferences.map((ref) => ref.replaceAll("s", "p"));
  reply(makeJudgments(fullRefs));
  reply(makeJudgments(conciseReferences));
  reply(makeJudgments(conciseReferences));
  reply(makeJudgments(Array(fixture.facts.length).fill("p1")));
  reply(makeJudgments(Array(fixture.facts.length).fill("")));
  const scored = [];
  for (const [index, output] of [fixture.source, concise, concise, "因"].entries()) {
    const response = await post({ ...request, node: { id: `agent-${index + 1}`, output } });
    expect(response.status).toBe(200);
    scored.push((await response.json()).analysis);
  }
  expect(scored.map(({ nodeId }) => nodeId)).toEqual(["agent-1", "agent-2", "agent-3", "agent-4"]);
  expect(scored.map(({ retentionRate }) => retentionRate)).toEqual([1, 2 / 7, 2 / 7, 0]);
  expect(scored[3].facts).toHaveLength(7);
  expect(scored[3].facts.every(({ status, evidence }: { status: string; evidence: string }) => status === "omitted" && evidence === "")).toBe(true);
  expect(scored[3].distortions.every(({ type }: { type: string }) => type === "omission")).toBe(true);
  for (let index = 0; index < 5; index++) {
    const prompt: string = providerBody(index).messages.find(({ role }: { role: string }) => role === "user").content;
    expect(prompt).toContain("Do not carry facts forward");
    const data = JSON.parse(prompt.split("\nData: ")[1].split("\n")[0]);
    expect(data.facts).toEqual(Object.fromEntries(fixture.facts.map(({ id, text }) => [id, text])));
    expect(data).not.toHaveProperty("retellings");
    expect(data.sourceFragments).toEqual(Object.fromEntries(evidenceFragments(fixture.source, "s").map(({ id, text }) => [id, text])));
  }
});

it("reports a truncated provider response without returning partial scores", async () => {
  reply({ nodes: [] }, "length");
  reply({ nodes: [] }, "length");
  const response = await post({ action: "analyze", source, facts, node });
  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({ error: "The analysis response reached the output limit.",
    diagnostic: { stage: "analyze", code: "output_truncated", attempt: 2 } });
  expect(providerFetch).toHaveBeenCalledTimes(2);
});

it("sanitizes upstream errors without retrying a rejected key", async () => {
  providerFetch.mockResolvedValueOnce(Response.json({ error: { message: settings.apiKey } }, { status: 401 }));
  const response = await post({ action: "facts", source });
  expect(await response.json()).toEqual({ error: "API key was rejected by the provider.",
    diagnostic: { stage: "facts", provider: "groq", code: "provider_error", providerStatus: 401, attempt: 1 } });
  expect(providerFetch).toHaveBeenCalledTimes(1);
});

it("preserves the upstream 429 status and does not retry a rate-limited retelling", async () => {
  providerFetch.mockResolvedValueOnce(Response.json({ error: { message: settings.apiKey } }, {
    status: 429, headers: { "Retry-After": "6" },
  }));
  const response = await post({ action: "retell", role: { id: "neutral", name: "Neutral", behavior: "Retell naturally." },
    received: [{ parentId: "source", text: source }] });
  expect(response.status).toBe(429);
  expect(response.headers.get("Retry-After")).toBe("6");
  expect(await response.json()).toEqual({ error: "Provider rate limit reached. Wait and run the experiment again.",
    diagnostic: { stage: "retell", provider: "groq", code: "rate_limited", providerStatus: 429, retryAfterSeconds: 6 } });
  expect(providerFetch).toHaveBeenCalledTimes(1);
});

it.each([
  { value: null, raw: "{", code: "invalid_json" },
  { value: { facts: [{ id: "f1", text: 123 }] }, raw: undefined, code: "schema_mismatch" },
])("distinguishes extraction failures of kind $code", async ({ value, raw, code }) => {
  reply(value, "stop", raw);
  reply(value, "stop", raw);
  const response = await post({ action: "facts", source });
  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({ diagnostic: { stage: "facts", code, attempt: 2, requestId: "req_mock_output" } });
});

it("rejects ungrounded evidence after correction with no scores in the response", async () => {
  const invalid = { ...retainedOutput, facts: { f1: { ...retained, outputRef: "s1" } } };
  reply(invalid);
  reply(invalid);
  const response = await post({ action: "analyze", source, facts, node });
  expect(response.status).toBe(502);
  const result = await response.json();
  expect(result.diagnostic).toMatchObject({ stage: "analyze", code: "invalid_evidence", attempt: 2 });
  expect(result).not.toHaveProperty("analysis");
  expect(JSON.stringify(result)).not.toContain(source);
});

it.each([
  { code: "invalid_json_schema", safeCode: "invalid_json_schema", schemaRejected: true },
  { code: "invalid_request_error", safeCode: "invalid_request_error", schemaRejected: false },
  { code: "private-provider-value", safeCode: "invalid_request_error", schemaRejected: false },
])("classifies upstream Groq 400 ($code) without disclosing failed generation", async ({ code, safeCode, schemaRejected }) => {
  const data = { error: { code, type: "invalid_request_error", message: settings.apiKey, failed_generation: source } };
  providerFetch.mockResolvedValueOnce(Response.json(data, { status: 400, headers: { "x-groq-request-id": "req_groq_example" } }));
  const response = await post({ action: "facts", source });
  const result = await response.json();
  expect(response.status).toBe(schemaRejected ? 502 : 400);
  expect(result.diagnostic).toEqual({ stage: "facts", provider: "groq", providerStatus: 400, providerCode: safeCode,
    code: schemaRejected ? "provider_schema_rejected" : "provider_error", requestId: "req_groq_example", attempt: 1 });
  expect(JSON.stringify(result)).not.toContain(settings.apiKey);
  expect(JSON.stringify(result)).not.toContain(source);
  expect(providerFetch).toHaveBeenCalledTimes(1);
});

it.each(["facts", "analyze"] as const)("repairs Groq %s schema rejection with unchanged strict schema and input data", async (action) => {
  rejectGroqJson();
  const judgment = { facts: { f1: { status: "omitted", outputRef: "", reason: "省略報名資格。" } },
    distortions: [{ type: "omission", factId: "f1", sourceRef: "s1", outputRef: "", reason: "省略報名資格。" }] };
  reply(action === "facts" ? { facts: [source] } : judgment);
  const response = await post(action === "facts" ? { action, source }
    : { action, source, facts, node: { ...node, output: "活動照常。" } });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject(action === "facts" ? { facts } : { analysis: { retentionRate: 0,
    distortions: [{ type: "omission", sourceEvidence: source, outputEvidence: "" }] } });
  const { messages: originalMessages, ...original } = providerBody(0);
  const { messages: repairMessages, ...repaired } = providerBody(1);
  expect(repaired).toEqual(original);
  expect(repaired.response_format.json_schema.strict).toBe(true);
  expect(repairMessages.slice(1)).toEqual(originalMessages.slice(1));
  expect(repairMessages[0].content).toContain("The provider rejected the previous JSON.");
  expect(repairMessages[0].content).toContain(action === "facts" ? "claim strings" : "required fact fields");
  expect(JSON.stringify(repairMessages)).not.toContain("private rejected generation");
  expect(JSON.stringify(repairMessages)).not.toContain(settings.apiKey);
  expect(providerFetch).toHaveBeenCalledTimes(2);
});

it("stops after the repair fails and returns only safe metadata for the latest rejection", async () => {
  rejectGroqJson("req_first");
  rejectGroqJson("req_second");
  const response = await post({ action: "analyze", source, facts, node });
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "The provider rejected the structured analysis response.",
    diagnostic: { stage: "analyze", provider: "groq", code: "provider_schema_rejected", providerStatus: 400,
      providerCode: "json_validate_failed", requestId: "req_second", attempt: 2 } });
  expect(providerFetch).toHaveBeenCalledTimes(2);
});

it("returns one attempt per invocation and leaves the repair unchanged across 429", async () => {
  reply({ facts: {}, distortions: [] });
  const body = { action: "analyze", source, facts, node };
  const first = await postOnce(body);
  expect(await first.json()).toMatchObject({ diagnostic: { code: "missing_id", attempt: 1 } });
  expect(providerFetch).toHaveBeenCalledTimes(1);

  providerFetch.mockResolvedValueOnce(Response.json({ error: { code: "rate_limit_exceeded", message: source } }, { status: 429,
    headers: { "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "18.4s" } }));
  const repair = { ...body, repair: "structure" };
  const limited = await postOnce(repair);
  expect(limited.status).toBe(429);
  expect(limited.headers.get("Retry-After")).toBe("19");
  const failure = await limited.json();
  expect(failure.diagnostic).toMatchObject({ code: "rate_limited", providerCode: "rate_limit_exceeded" });
  expect(failure.diagnostic).not.toHaveProperty("attempt");
  expect(providerFetch).toHaveBeenCalledTimes(2);

  reply(retainedOutput);
  expect((await postOnce(repair)).status).toBe(200);
  expect(providerBody(2)).toEqual(providerBody(1));
});

it("normalizes depleted success headers without exposing raw provider values", async () => {
  providerFetch.mockResolvedValueOnce(Response.json({
    id: "mock", object: "chat.completion", created: 0, model: settings.model,
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ facts: [source] }) } }],
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  }, { headers: { "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "2m59.56s" } }));
  const response = await postOnce({ action: "facts", source });
  expect(response.status).toBe(200);
  expect(response.headers.get("X-Rumor-Cooldown")).toBe("180");
  expect(response.headers.get("X-Rumor-Quota")).toBe("exhausted");
  expect(response.headers.get("x-ratelimit-reset-requests")).toBeNull();
});

it.each([
  { provider: "gemini", model: "gemini-3.5-flash-lite", error: { status: "RESOURCE_EXHAUSTED", code: 429, message: source }, code: "RESOURCE_EXHAUSTED" },
  { provider: "openai", model: "gpt-6-luna", error: { code: "insufficient_quota", type: "insufficient_quota", message: source }, code: "insufficient_quota" },
  { provider: "anthropic", model: "claude-haiku-4-5-20251001", error: { type: "rate_limit_error", message: source }, code: "rate_limit_error" },
])("extracts safe $provider diagnostics without reflecting the key as a request ID", async ({ provider, model, error, code }) => {
  const key = "req_test_secret";
  providerFetch.mockResolvedValueOnce(Response.json({ type: "error", error }, { status: 429,
    headers: { "x-request-id": key, "request-id": "req_checked_header", "retry-after": "7" } }));
  const response = await post({ action: "facts", source, provider, model, apiKey: key });
  expect(response.status).toBe(429);
  expect(response.headers.get("Retry-After")).toBe("7");
  const result = await response.json();
  expect(result.diagnostic).toMatchObject({ stage: "facts", provider, providerStatus: 429, providerCode: code, requestId: "req_checked_header" });
  expect(JSON.stringify(result)).not.toContain(key);
  expect(JSON.stringify(result)).not.toContain(source);
});

const sdkFixtures = ([
  { provider: "groq", data: (text: string) => ({
    id: "mock", object: "chat.completion", created: 0, model: settings.model,
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: text } }],
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30, prompt_tokens_details: { cached_tokens: 3 }, completion_tokens_details: { reasoning_tokens: 7 } },
  }) },
  { provider: "gemini", data: (text: string) => ({
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 7, cachedContentTokenCount: 3, totalTokenCount: 22 },
    candidates: [{ finishReason: "STOP", content: { role: "model", parts: [{ text }] } }],
  }) },
  { provider: "openai", data: (text: string) => ({
    id: "resp_mock", status: "completed", usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30, input_tokens_details: { cached_tokens: 3 }, output_tokens_details: { reasoning_tokens: 7 } }, output: [{ type: "message", role: "assistant", id: "msg_mock",
      content: [{ type: "output_text", text, annotations: [] }] }],
  }) },
  { provider: "anthropic", data: (text: string) => ({
    type: "message", content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 3 },
  }) },
] as const satisfies readonly { provider: keyof typeof PROVIDERS; data: (text: string) => object }[])
  .flatMap(({ provider, data }) => PROVIDERS[provider].models.map((model) => ({ provider, model, data })));

it.each(sdkFixtures)(
  "uses native $provider/$model Structured Outputs with the same contract", async ({ provider, model, data }) => {
  providerFetch.mockResolvedValueOnce(Response.json(data(JSON.stringify({ facts: [source] }))));
  const extraction = await post({ action: "facts", source, provider, model });
  expect(extraction.status).toBe(200);
  expect(await extraction.json()).toEqual({ facts });
  if (provider === "openai") expect(providerBody(0)).not.toHaveProperty("temperature");
  const usage = readResponseTrace(extraction)?.usage;
  expect(usage).toMatchObject({
    inputTokens: provider === "anthropic" ? 13 : 10, cachedTokens: 3,
    ...(provider !== "anthropic" && { reasoningTokens: 7 }),
  });
  if (provider === "anthropic") expect(usage?.reasoningTokens).toBeUndefined();
  providerFetch.mockResolvedValueOnce(Response.json(data(JSON.stringify({
    facts: { f1: retained, f2: { status: "omitted", outputRef: "", reason: "未提入場時間。" } },
    distortions: [
      { type: "omission", factId: "f2", sourceRef: "s2", outputRef: "", reason: "未提入場時間。" },
      { type: "addition", factId: null, sourceRef: "", outputRef: "p2", reason: "新增證件要求。" },
    ],
  }))));
  const extra = { id: "f2", text: "兩點入場。" };
  const result = await post({ action: "analyze", source: source + extra.text, facts: [...facts, extra],
    node: { ...node, output: output + "須出示證件。" }, provider, model });
  expect(result.status).toBe(200);
  expect((await result.json()).analysis).toMatchObject({ retentionRate: 0.5,
    distortions: [{ type: "omission", factId: "f2" }, { type: "addition", factId: null }] });
  const body = providerBody(1);
  if (provider === "gemini") expect(body.generationConfig.responseMimeType).toBe("application/json");
  if (provider === "openai") expect(body.text.format).toMatchObject({ type: "json_schema", strict: true });
  if (provider === "anthropic") expect(body.output_config.format.type).toBe("json_schema");
  const schema = provider === "groq" ? body.response_format.json_schema.schema
    : provider === "gemini" ? body.generationConfig.responseJsonSchema
    : provider === "openai" ? body.text.format.schema : body.output_config.format.schema;
  expect(schema).toMatchObject({ required: ["facts", "distortions"], additionalProperties: false,
    properties: { facts: { required: ["f1", "f2"], additionalProperties: false } } });
  expect(schema.properties.distortions.items.required).toContain("factId");
  const fields = schema.properties.facts.properties;
  expect(fields.f1.$ref).toMatch(/^#\/\$defs\//);
  expect(fields.f2.$ref).toBe(fields.f1.$ref);
  expect(schema.$defs[fields.f1.$ref.split("/").at(-1)]).toMatchObject({
    required: ["status", "outputRef", "reason"], additionalProperties: false,
  });
});

it("exposes only safe retry metadata when Gemini reports a 429 without token counters", async () => {
  providerFetch.mockResolvedValueOnce(Response.json({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: source, details: [
    { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "5.3s" },
  ] } }, { status: 429, headers: { "Retry-After": "3", "x-ratelimit-remaining-requests": "0" } }));
  const response = await postOnce({ action: "facts", source, provider: "gemini", model: PROVIDERS.gemini.models[0] });
  expect(response.status).toBe(429);
  expect(response.headers.get("Retry-After")).toBe("6");
  expect(readResponseTrace(response)).toMatchObject({ limits: [], retryAfterInMs: 3000, retryAdviceInMs: 5300 });
  expect(readResponseTrace(response)?.usage).toBeUndefined();
  expect(response.headers.get("X-Rumor-Trace")).not.toContain(source);
  expect(response.headers.get("X-Rumor-Trace")).not.toContain(settings.apiKey);
});

it("repairs a certainty change marked retained by linking both valid distortions to the altered fact", async () => {
  const source = "講座可能改期。";
  const output = "講座一定改期。";
  const request = { action: "analyze", source, facts: [{ id: "f1", text: source }], node: { id: "agent-1", output } };
  const label = { type: "exaggeration", factId: "f1", sourceRef: "s1", outputRef: "p1", reason: "確定性提高。" };
  reply({ facts: { f1: retained }, distortions: [label] });
  const invalid = await postOnce(request);
  expect(invalid.status).toBe(502);
  expect(await invalid.json()).toMatchObject({ diagnostic: { code: "invalid_evidence", attempt: 1 } });
  reply({ facts: { f1: { ...retained, status: "altered" } }, distortions: [label, { ...label, type: "alteration" }] });
  const repaired = await postOnce({ ...request, repair: "evidence" });
  expect(repaired.status).toBe(200);
  expect(await repaired.json()).toMatchObject({ analysis: { retentionRate: 0,
    distortions: [{ type: "exaggeration", factId: "f1" }, { type: "alteration", factId: "f1" }] } });
  expect(providerBody(1).messages[0].content).toContain("its linked judgment status");
});

it.each(sdkFixtures)("sends the minimal validate payload for $provider/$model", async ({ provider, model, data }) => {
  providerFetch.mockResolvedValueOnce(Response.json(data("OK")));
  const response = await postOnce({ action: "validate", provider, model });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(providerFetch).toHaveBeenCalledTimes(1);
  const [url, init] = providerFetch.mock.calls[0];
  const prompt = "Reply with exactly: OK";
  const wire = providerBody(0);
  switch (provider) {
    case "groq":
      expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
      expect(wire).toEqual({ model, max_tokens: 8, temperature: 0, messages: [{ role: "user", content: prompt }] });
      break;
    case "gemini":
      expect(url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`);
      expect(wire).toEqual({ generationConfig: { maxOutputTokens: 8, temperature: 0 },
        contents: [{ role: "user", parts: [{ text: prompt }] }] });
      break;
    case "openai":
      expect(url).toBe("https://api.openai.com/v1/responses");
      expect(wire).toEqual({ model, max_output_tokens: 16, reasoning: { effort: "none" },
        input: [{ role: "user", content: [{ type: "input_text", text: prompt }] }] });
      break;
    case "anthropic":
      expect(url).toBe("https://api.anthropic.com/v1/messages");
      expect(wire).toEqual({ model, max_tokens: 8, temperature: 0,
        messages: [{ role: "user", content: [{ type: "text", text: prompt }] }] });
      expect(new Headers(init?.headers).get("anthropic-version")).toBe("2023-06-01");
      expect(new Headers(init?.headers).has("anthropic-workspace-id")).toBe(false);
      break;
  }
});

it.each([
  { name: "OpenAI output token limit", provider: "openai", status: 400, stage: "validate",
    fields: { type: "invalid_request_error", param: "max_output_tokens" }, reason: "output_limit", zh: "輸出 token 上限" },
  { name: "Anthropic output token limit", provider: "anthropic", status: 400, stage: "facts",
    fields: { type: "invalid_request_error", message: "max_tokens: out of range" }, reason: "output_limit", zh: "輸出 token 上限" },
  { name: "Anthropic workspace header", provider: "anthropic", status: 400, stage: "validate",
    fields: { type: "invalid_request_error", message: "This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header." },
    reason: "workspace_header", zh: "限定單一工作區" },
  { name: "OpenAI model access", provider: "openai", status: 404, stage: "validate",
    fields: { type: "invalid_request_error", code: "model_not_found" }, reason: "model_access", zh: "模型存取" },
  { name: "Gemini access denial", provider: "gemini", status: 403, stage: "validate",
    fields: { status: "PERMISSION_DENIED", code: 403 }, reason: "model_access", zh: "模型存取" },
  { name: "Anthropic billing", provider: "anthropic", status: 402, stage: "validate",
    fields: { type: "billing_error" }, reason: "billing", zh: "帳務設定" },
  { name: "Anthropic low credit", provider: "anthropic", status: 400, stage: "validate",
    fields: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." },
    reason: "billing", zh: "帳務設定" },
] as const)("sanitizes and localizes $name", async ({ provider, status, stage, fields, reason, zh }) => {
  const { message = "Untrusted provider text" } = fields as { message?: string };
  providerFetch.mockResolvedValueOnce(Response.json({ type: "error", request_id: "req_sanitized",
    error: { ...fields, message: `${message} ${settings.apiKey} ${source}`, details: { privateValue: source } },
  }, { status }));
  const response = await postOnce({ action: stage, provider, model: PROVIDERS[provider].models[0], source });
  expect(response.status).toBe(400);
  const result = await response.json();
  expect(result.diagnostic).toMatchObject({ provider, stage, providerStatus: status, code: "provider_error",
    providerReason: reason, requestId: "req_sanitized" });
  expect(result.error).toBe(providerReasonMessages[reason]);
  expect(errorLabel("en", result.error)).toBe(result.error);
  expect(errorLabel("zh-TW", result.error)).toContain(zh);
  expect(JSON.stringify(result)).not.toContain(settings.apiKey);
  expect(JSON.stringify(result)).not.toContain(source);
  expect(JSON.stringify(result)).not.toContain(message);
  expect(providerFetch).toHaveBeenCalledTimes(1);
});

it.each([
  { provider: "openai", status: 429, error: { type: "insufficient_quota", code: "insufficient_quota" } },
  { provider: "anthropic", status: 400,
    error: { type: "invalid_request_error", message: "You have reached your specified workspace API usage limits." } },
] as const)("retains $provider quota recovery and presents the quota explanation", async ({ provider, status, error }) => {
  providerFetch.mockResolvedValueOnce(Response.json({ type: "error", error }, { status }));
  const response = await postOnce({ action: "validate", provider, model: PROVIDERS[provider].models[0] });
  expect(response.status).toBe(429);
  const result = await response.json();
  expect(result.diagnostic).toMatchObject({ code: "quota_exhausted", providerStatus: status });
  expect(result.error).toBe(quotaExhaustedMessage);
  expect(errorLabel("zh-TW", result.error)).toContain("支出上限");
  expect(providerFetch).toHaveBeenCalledTimes(1);
});

it("leaves ambiguous Anthropic 400 errors generic even when the message mentions a workspace", async () => {
  providerFetch.mockResolvedValueOnce(Response.json({ type: "error", error: {
    type: "invalid_request_error", message: "Private context includes anthropic-workspace-id.",
  } }, { status: 400 }));
  const response = await postOnce({ action: "validate", provider: "anthropic", model: PROVIDERS.anthropic.models[0] });
  const result = await response.json();
  expect(result.diagnostic).not.toHaveProperty("providerReason");
  expect(JSON.stringify(result)).not.toContain("Private context");
});
