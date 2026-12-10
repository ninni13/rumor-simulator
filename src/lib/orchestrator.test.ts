import { afterEach, describe, expect, it, vi } from "vitest";
import { generateDag } from "./dag";
import { DEFAULT_GENERATION } from "./config";
import { runLlmAnalysis, runPropagation } from "./orchestrator";
import type { Experiment } from "./types";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("orchestrator", () => {
  it("waits for all direct parents and supplies no unrelated messages", async () => {
    const dag = generateDag({ type: "network", agentCount: 6, treeDepth: 2, branchFactor: 2 });
    const calls: { role: { name: string }; received: { parentId: string; text: string }[] }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)); calls.push(body);
      return new Response(JSON.stringify({ text: `output-${calls.length}` }), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const experiment: Experiment = { id: "test", name: "test", mode: "live", prerecorded: false, createdAt: new Date(0).toISOString(), source: "source", provider: "groq", model: "openai/gpt-oss-20b", topology: { type: "network", agentCount: 6, treeDepth: 2, branchFactor: 2 }, generation: { ...DEFAULT_GENERATION }, nodes: dag.nodes, edges: dag.edges, facts: [], analysisStatus: "pending" };
    const nodes = await runPropagation(experiment, { apiKey: "test-key-123", signal: new AbortController().signal, onNodes: () => undefined, onProgress: () => undefined });
    const mergeCall = calls.find((call) => call.received.map((item) => item.parentId).join(",") === "agent-1,agent-2");
    expect(mergeCall?.received).toHaveLength(2);
    expect(mergeCall?.received.map((item) => item.parentId)).toEqual(["agent-1", "agent-2"]);
    expect(nodes.every((node) => node.status === "complete")).toBe(true);
  });

  it("blocks descendants of a failed node without retrying forever", async () => {
    const dag = generateDag({ type: "chain", agentCount: 3, treeDepth: 2, branchFactor: 2 });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "provider failed" }), { status: 400, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const experiment: Experiment = { id: "test", name: "test", mode: "live", prerecorded: false, createdAt: new Date(0).toISOString(), source: "source", provider: "groq", model: "openai/gpt-oss-20b", topology: { type: "chain", agentCount: 3, treeDepth: 2, branchFactor: 2 }, generation: { ...DEFAULT_GENERATION }, nodes: dag.nodes, edges: dag.edges, facts: [], analysisStatus: "pending" };
    const nodes = await runPropagation(experiment, { apiKey: "test-key-123", signal: new AbortController().signal, onNodes: () => undefined, onProgress: () => undefined });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(nodes.find((node) => node.id === "agent-1")?.status).toBe("failed");
    expect(nodes.find((node) => node.id === "agent-2")?.status).toBe("blocked");
    expect(nodes.find((node) => node.id === "agent-3")?.status).toBe("blocked");
  });

  it("does not propagate or analyze a fragment even if the generation endpoint returns HTTP 200", async () => {
    const topology = { type: "chain", agentCount: 4, treeDepth: 2, branchFactor: 2 } as const;
    const source = "因場地維修，活動改在星期日。";
    const experiment: Experiment = { id: "test", name: "test", mode: "live", prerecorded: false,
      createdAt: new Date(0).toISOString(), source, provider: "groq", model: "openai/gpt-oss-20b",
      topology, generation: { ...DEFAULT_GENERATION }, ...generateDag(topology), facts: [], analysisStatus: "pending" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ text: source }))
      .mockResolvedValueOnce(Response.json({ text: "因" }))
      .mockResolvedValueOnce(Response.json({ facts: [] }))
      .mockResolvedValueOnce(Response.json({ analysis: { nodeId: "agent-1", facts: [], distortions: [] } }));
    vi.stubGlobal("fetch", fetchMock);
    const options = { apiKey: "test-key-123", signal: new AbortController().signal, onNodes: () => undefined, onProgress: () => undefined };
    const nodes = await runPropagation(experiment, options);
    expect(nodes.slice(1).map(({ status }) => status)).toEqual(["complete", "failed", "blocked", "blocked"]);
    expect(nodes[2].output).toBeUndefined();
    expect(nodes[2].error).toContain("incomplete retelling fragment");
    await runLlmAnalysis(experiment, nodes, { ...options, onFacts: () => undefined });
    const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
    expect(requests.map(({ action }) => action)).toEqual(["retell", "retell", "facts", "analyze"]);
    expect(requests[3].node).toEqual({ id: "agent-1", output: source });
  });

  it("keeps 3 of 6 tree retellings when a first-level branch is rejected", async () => {
    const topology = { type: "tree", agentCount: 6, treeDepth: 2, branchFactor: 2 } as const;
    const experiment: Experiment = { id: "test", name: "test", mode: "live", prerecorded: false,
      createdAt: new Date(0).toISOString(), source: "source", provider: "groq", model: "openai/gpt-oss-20b",
      topology, generation: { ...DEFAULT_GENERATION }, ...generateDag(topology), facts: [], analysisStatus: "pending" };
    const failure = "Provider rejected the request.";
    let retells = 0;
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.action === "retell" && ++retells !== 2) return Response.json({ text: "Retold source" });
      return Response.json({ error: failure }, { status: 400 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const options = { apiKey: "test-key-123", signal: new AbortController().signal, onNodes: () => undefined, onProgress: () => undefined };
    const nodes = await runPropagation(experiment, options);
    expect(nodes.slice(1).map(({ status }) => status)).toEqual(["complete", "failed", "complete", "complete", "blocked", "blocked"]);
    expect(nodes[2].error).toBe(failure);
    expect(retells).toBe(4);
    await expect(runLlmAnalysis(experiment, nodes, { ...options, onFacts: () => undefined })).rejects.toThrow(failure);
    expect(nodes.filter(({ id, output }) => id !== "source" && output)).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});

it("waits across fact extraction and evidence repair without repeating facts or consuming the repair", async () => {
  vi.useFakeTimers();
  const topology = { type: "chain", agentCount: 1, treeDepth: 2, branchFactor: 2 } as const;
  const source = "活動改到星期日。";
  const experiment: Experiment = { id: "live-fixed", name: "test", mode: "live", prerecorded: false,
    createdAt: new Date(0).toISOString(), source, provider: "gemini", model: "gemini-3.5-flash-lite", topology,
    generation: DEFAULT_GENERATION, ...generateDag(topology), facts: [], analysisStatus: "pending" };
  const facts = [{ id: "f1", text: source }];
  const analysis = { nodeId: "agent-1", facts: [{ id: "f1", status: "retained", evidence: source, reason: "同義" }], distortions: [] };
  const rate = (stage: "facts" | "analyze") => Response.json({ diagnostic: { stage, provider: "gemini", code: "rate_limited" } }, { status: 429 });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ text: source }, { headers: { "X-Rumor-Cooldown": "3" } }))
    .mockResolvedValueOnce(rate("facts"))
    .mockResolvedValueOnce(Response.json({ facts }))
    .mockResolvedValueOnce(Response.json({ diagnostic: { stage: "analyze", provider: "gemini", code: "invalid_evidence", attempt: 1 } }, { status: 502 }))
    .mockResolvedValueOnce(rate("analyze"))
    .mockResolvedValueOnce(Response.json({ analysis }));
  vi.stubGlobal("fetch", fetchMock);
  const options = { apiKey: "test-key-123", signal: new AbortController().signal, onNodes: () => undefined,
    onProgress: vi.fn(), onWait: vi.fn(), onFacts: vi.fn() };
  const work = runPropagation(experiment, options).then((nodes) => runLlmAnalysis(experiment, nodes, options));
  await vi.runAllTimersAsync();
  expect(await work).toEqual([{ ...analysis, retentionRate: 1 }]);
  const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
  expect(requests.map(({ action, repair }) => [action, repair])).toEqual([
    ["retell", undefined], ["facts", undefined], ["facts", undefined],
    ["analyze", undefined], ["analyze", "evidence"], ["analyze", "evidence"],
  ]);
  expect(options.onWait).toHaveBeenCalledWith({ stage: "facts", provider: "gemini", seconds: 3 });
  expect(options.onFacts).toHaveBeenCalledTimes(1);
});

it("resumes a stopped repair after a long 429 with saved facts, cosine and verified siblings", async () => {
  vi.useFakeTimers();
  const topology = { type: "chain", agentCount: 3, treeDepth: 2, branchFactor: 2 } as const;
  const source = "活動改到星期日。";
  const analysis = (nodeId: string) => ({ nodeId, facts: [], distortions: [], retentionRate: null });
  const experiment: Experiment = { id: "live-fixed", name: "test", mode: "live", prerecorded: false,
    createdAt: new Date(0).toISOString(), source, provider: "openai", model: "gpt-6-luna", topology,
    generation: DEFAULT_GENERATION, ...generateDag(topology), facts: [], factsExtracted: true, analysisStatus: "pending" };
  experiment.nodes = experiment.nodes.map((node) => ({ ...node, output: node.id === "source" ? source : `${source}${node.id}`, status: "complete", sourceSimilarity: 0.9 }));
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ analysis: analysis("agent-1") }))
    .mockResolvedValueOnce(Response.json({ diagnostic: { stage: "analyze", provider: "openai", code: "schema_mismatch", attempt: 1 } }, { status: 502 }))
    .mockResolvedValueOnce(Response.json({ diagnostic: { stage: "analyze", provider: "openai", code: "rate_limited" } }, { status: 429, headers: { "Retry-After": "120" } }))
    .mockResolvedValueOnce(Response.json({ analysis: analysis("agent-2") }))
    .mockResolvedValueOnce(Response.json({ analysis: analysis("agent-3") }));
  vi.stubGlobal("fetch", fetchMock);
  const onAnalyses = vi.fn();
  const options = { apiKey: "test-key-123", signal: new AbortController().signal, onAnalyses, onProgress: vi.fn(), onFacts: vi.fn() };
  const first = runLlmAnalysis(experiment, experiment.nodes, options).catch((error) => error);
  await vi.runAllTimersAsync();
  const paused = await first;
  expect(paused.diagnostic).toMatchObject({ code: "rate_limited", repair: "structure", nodeId: "agent-2" });
  expect(onAnalyses).toHaveBeenCalledExactlyOnceWith([analysis("agent-1")]);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  const snapshot = { ...experiment, analysisDiagnostic: paused.diagnostic, nodes: experiment.nodes.map((node) =>
    node.id === "agent-1" ? { ...node, analysis: analysis(node.id) } : node) };
  await vi.advanceTimersByTimeAsync(120_000);
  const resumed = runLlmAnalysis(snapshot, snapshot.nodes, { ...options, signal: new AbortController().signal });
  await vi.runAllTimersAsync();
  expect(await resumed).toEqual([analysis("agent-2"), analysis("agent-3")]);
  const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
  expect(requests.map(({ action, node, repair }) => [action, node.id, repair])).toEqual([
    ["analyze", "agent-1", undefined], ["analyze", "agent-2", undefined], ["analyze", "agent-2", "structure"],
    ["analyze", "agent-2", "structure"], ["analyze", "agent-3", undefined],
  ]);
  expect(snapshot.id).toBe(experiment.id);
  expect(snapshot.nodes.map((node) => [node.output, node.sourceSimilarity])).toEqual(experiment.nodes.map((node) => [node.output, node.sourceSimilarity]));
});

it("rebinds only identical retellings within one experiment, including across analysis retries", async () => {
  vi.useFakeTimers();
  const topology = { type: "chain", agentCount: 4, treeDepth: 2, branchFactor: 2 } as const;
  const source = "活動改到星期日。";
  const same = "改在星期日舉行。";
  const experiment: Experiment = { id: "live-fixed", name: "test", mode: "live", prerecorded: false,
    createdAt: new Date(0).toISOString(), source, provider: "groq", model: "openai/gpt-oss-20b", topology,
    generation: DEFAULT_GENERATION, ...generateDag(topology), facts: [{ id: "f1", text: source }],
    factsExtracted: true, analysisStatus: "pending" };
  experiment.nodes = experiment.nodes.map((node) => ({ ...node, status: "complete", output: node.id === "source" ? source
    : node.id === "agent-3" ? "改在星期日舉行！" : same }));
  const fetchMock = vi.fn(async (_url, init) => {
    const { node } = JSON.parse(init.body);
    return Response.json({ analysis: { nodeId: node.id, facts: [{ id: "f1", status: "retained", evidence: node.output, reason: "語意等價" }],
      distortions: [], retentionRate: 1 } });
  });
  vi.stubGlobal("fetch", fetchMock);
  const onTrace = vi.fn();
  const options = { apiKey: "test-key-123", signal: new AbortController().signal, onProgress: vi.fn(), onFacts: vi.fn(), onTrace };
  const pending = runLlmAnalysis(experiment, experiment.nodes, options);
  await vi.runAllTimersAsync();
  const analyses = await pending;
  expect(analyses.map(({ nodeId, retentionRate }) => [nodeId, retentionRate])).toEqual([
    ["agent-1", 1], ["agent-2", 1], ["agent-3", 1], ["agent-4", 1],
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(onTrace.mock.calls.map(([event]) => [event.nodeId, event.event])).toEqual([
    ["agent-1", "response"], ["agent-2", "reused"], ["agent-3", "response"], ["agent-4", "reused"],
  ]);
  const partial = experiment.nodes.map((node) => ({ ...node, analysis: ["agent-1", "agent-3"].includes(node.id)
    ? analyses.find((analysis) => analysis.nodeId === node.id) : undefined }));
  const resumed = await runLlmAnalysis(experiment, partial, options);
  expect(resumed.map(({ nodeId }) => nodeId)).toEqual(["agent-2", "agent-4"]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const invalid = partial.map((node) => node.id === "agent-1" && node.analysis ? {
    ...node, analysis: { ...node.analysis, facts: node.analysis.facts.map((fact) => ({ ...fact, evidence: "沒有出現在轉述的引句" })) },
  } : node);
  const repaired = runLlmAnalysis(experiment, invalid, options);
  await vi.runAllTimersAsync();
  expect((await repaired).map(({ nodeId }) => nodeId)).toEqual(["agent-2", "agent-4"]);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  const separate = runLlmAnalysis({ ...experiment, id: "live-new" }, experiment.nodes, options);
  await vi.runAllTimersAsync();
  await separate;
  expect(fetchMock).toHaveBeenCalledTimes(5);
});
