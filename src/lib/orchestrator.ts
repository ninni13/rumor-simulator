"use client";

import type { Experiment, FactUnit, NodeAnalysis, SimulationNode } from "./types";
import { AnalysisValidationError, analysisWireSchema, factsOutputSchema, validateFacts, validateNodeAnalysis } from "./analysis";
import { analysisRepairFor, diagnosticSchema, GenerationRequestError, isGroqJsonValidationFailure, type GenerationDiagnostic } from "./generation-diagnostics";
import { rateFailure, requestScheduler, type RateWait } from "./rate-limit";
import { REQUEST_OUTPUT_LIMITS, VALIDATION_OUTPUT_LIMITS } from "./config";
import { analysisPrompt, factsPrompt, retellSystemPrompt, retellUserPrompt } from "./prompts";
import { evidenceResponseSchema } from "./evidence";
import type { RequestTrace, TokenEstimate } from "./request-trace";
import { retellingError } from "./retelling";

interface RunOptions {
  apiKey: string;
  signal: AbortSignal;
  onNodes: (nodes: SimulationNode[]) => void;
  onProgress: (message: string) => void;
  onWait?: (wait: RateWait | null) => void;
  onTrace?: (event: RequestTrace) => void;
}

type ModelRequest = {
  provider: Experiment["provider"]; model: string; apiKey: string; temperature: number;
} & (
  { action: "validate" }
  | { action: "retell"; maxOutputTokens: number; role: SimulationNode["role"]; received: SimulationNode["received"]; nodeId: string }
  | { action: "facts"; source: string }
  | { action: "analyze"; source: string; facts: FactUnit[]; node: { id: string; output: string } }
);

function estimateTokens(body: ModelRequest): TokenEstimate {
  const text = body.action === "validate" ? "Reply with exactly: OK"
    : body.action === "retell" ? retellSystemPrompt(body.role) + retellUserPrompt(body.received)
    : body.action === "facts" ? factsPrompt(body.source) + JSON.stringify(analysisWireSchema(factsOutputSchema))
    : analysisPrompt(body.source, body.facts, body.node.output) + JSON.stringify(analysisWireSchema(evidenceResponseSchema(body.facts)));
  const outputAllowance = body.action === "validate" ? VALIDATION_OUTPUT_LIMITS[body.provider]
    : body.action === "retell" ? body.maxOutputTokens : REQUEST_OUTPUT_LIMITS[body.action];
  // UTF-8 length heuristic with an allowance for message framing and repair instructions.
  return { inputTokens: Math.ceil(new TextEncoder().encode(text).length / 3) + 64, outputAllowance };
}

async function post<T>(
  body: ModelRequest,
  { signal, onWait, onTrace }: Pick<RunOptions, "signal" | "onWait" | "onTrace">,
  resume?: GenerationDiagnostic["repair"],
): Promise<T> {
  const scope = { stage: body.action, provider: body.provider };
  const budget = { retries: 0 };
  const estimate = estimateTokens(body);
  const nodeId = body.action === "analyze" ? body.node.id : body.action === "retell" ? body.nodeId : undefined;
  async function send(repair?: ReturnType<typeof analysisRepairFor>) {
    const payload = JSON.stringify({ ...body, ...(body.action === "retell" && { nodeId: undefined }), repair });
    let response: Response;
    try {
      response = await requestScheduler.send(() => fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        signal,
        cache: "no-store",
      }), scope, signal, onWait, budget, {
        model: body.model, estimate, record: onTrace && ((event) => onTrace({ ...event, nodeId, repair })),
      });
    } catch (error) {
      if (repair && error instanceof GenerationRequestError && error.diagnostic && rateFailure(error.diagnostic)) {
        throw new GenerationRequestError(error.message, { ...error.diagnostic, repair });
      }
      throw error;
    }
    signal.throwIfAborted();
    const data = await response.json().catch(() => {
      throw new Error("The server returned an unreadable response.");
    }) as T & { error?: string; diagnostic?: unknown };
    if (!response.ok) {
      const diagnostic = diagnosticSchema.safeParse(data?.diagnostic);
      throw new GenerationRequestError(data?.error || "Request failed", diagnostic.success ? diagnostic.data : undefined);
    }
    return data;
  }

  if (resume) return send(resume);
  try { return await send(); }
  catch (error) {
    const repair = error instanceof GenerationRequestError && analysisRepairFor(error.diagnostic);
    if (repair) return send(repair);
    throw error;
  }
}

function cloneNodes(nodes: SimulationNode[]): SimulationNode[] {
  return nodes.map((node) => ({ ...node, received: node.received.map((item) => ({ ...item })), role: { ...node.role } }));
}

export async function validateProvider(provider: Experiment["provider"], model: string, apiKey: string, signal: AbortSignal, onWait?: RunOptions["onWait"], onTrace?: RunOptions["onTrace"]) {
  const result = await post<{ ok: boolean }>({ action: "validate", provider, model, apiKey, temperature: 0 }, { signal, onWait, onTrace });
  if (result?.ok !== true) throw new Error("The server returned an unreadable response.");
}

export async function runPropagation(experiment: Experiment, options: RunOptions, resume = false): Promise<SimulationNode[]> {
  let nodes: SimulationNode[] = cloneNodes(experiment.nodes).map((node): SimulationNode => {
    if (node.id === "source") return { ...node, status: "complete", output: experiment.source };
    if (resume && ["complete", "failed", "blocked"].includes(node.status)) return node;
    return { ...node, status: "queued", output: undefined, error: undefined, analysis: undefined, similarities: undefined, sourceSimilarity: undefined, received: [] };
  });
  const emit = () => options.onNodes(cloneNodes(nodes));
  emit();

  while (nodes.some((node) => node.status === "queued")) {
    if (options.signal.aborted) throw new DOMException("Stopped", "AbortError");
    const byId = new Map(nodes.map((node) => [node.id, node]));
    let changed = false;
    nodes = nodes.map((node) => {
      if (node.status !== "queued") return node;
      const parents = node.parentIds.map((id) => byId.get(id));
      if (parents.some((parent) => parent?.status === "failed" || parent?.status === "blocked" || parent?.status === "stopped")) {
        changed = true;
        return { ...node, status: "blocked", error: "A direct upstream node did not complete." };
      }
      return node;
    });
    if (changed) emit();
    const current = new Map(nodes.map((node) => [node.id, node]));
    const ready = nodes.filter((node) => node.status === "queued" && node.parentIds.every((id) => current.get(id)?.status === "complete"));
    if (!ready.length) {
      if (changed) continue;
      if (nodes.some((node) => node.status === "queued")) throw new Error("No schedulable nodes remain.");
      break;
    }
    const batch = ready.slice(0, experiment.generation.concurrency);
    const batchIds = new Set(batch.map((node) => node.id));
    nodes = nodes.map((node) => batchIds.has(node.id) ? { ...node, status: "running" } : node);
    options.onProgress(`Generating ${batch.map((node) => node.label).join(", ")}…`);
    emit();
    let paused: GenerationRequestError | undefined;
    await Promise.all(batch.map(async (node) => {
      const snapshot = new Map(nodes.map((item) => [item.id, item]));
      const received = node.parentIds.map((parentId) => ({ parentId, text: snapshot.get(parentId)?.output ?? "" }));
      try {
        const result = await post<{ text: string }>({
          action: "retell",
          nodeId: node.id,
          provider: experiment.provider,
          model: experiment.model,
          apiKey: options.apiKey,
          temperature: experiment.generation.temperature,
          maxOutputTokens: experiment.generation.maxOutputTokens,
          role: node.role,
          received,
        }, options);
        if (options.signal.aborted) return;
        const issue = retellingError(result?.text, received);
        if (issue) throw new Error(issue);
        nodes = nodes.map((item) => item.id === node.id ? { ...item, status: "complete", received, output: result.text } : item);
      } catch (error) {
        if (options.signal.aborted) return;
        if (error instanceof GenerationRequestError && rateFailure(error.diagnostic)) {
          paused ??= error;
          nodes = nodes.map((item) => item.id === node.id ? { ...item, status: "queued" } : item);
        } else nodes = nodes.map((item) => item.id === node.id ? { ...item, status: "failed", received, error: error instanceof Error ? error.message : "Generation failed" } : item);
      }
      emit();
    }));
    if (paused) throw paused;
  }
  return nodes;
}

export async function runLlmAnalysis(experiment: Experiment, nodes: SimulationNode[], options: Omit<RunOptions, "onNodes"> & {
  onFacts: (facts: FactUnit[]) => void;
  onAnalyses?: (analyses: NodeAnalysis[]) => void;
}): Promise<NodeAnalysis[]> {
  const complete = nodes.filter((node) => node.id !== "source" && node.status === "complete" && node.output && !node.analysis);
  const shared = { provider: experiment.provider, model: experiment.model, apiKey: options.apiKey,
    temperature: experiment.generation.temperature, source: experiment.source };
  const resume = experiment.analysisDiagnostic;
  let facts = experiment.facts;
  if (!experiment.factsExtracted) {
    options.onProgress("Extracting source fact units…");
    const response = await post({ ...shared, action: "facts" }, options, resume?.stage === "facts" ? resume.repair : undefined);
    try { facts = validateFacts(response); }
    catch { throw new Error("The model returned invalid analysis JSON or missing IDs."); }
  }
  options.signal.throwIfAborted();
  options.onFacts(facts);
  const total = nodes.filter((node) => node.id !== "source" && node.status === "complete" && node.output).length;
  const previouslyValidated = total - complete.length;
  // Source, facts, provider and settings are fixed for this experiment. The node
  // payload is the complete variable analysis input. Keep the app ID out of the key.
  const analysisInput = (node: SimulationNode) => ({ output: node.output! });
  const cache = new Map<string, NodeAnalysis>();
  for (const node of nodes) {
    if (node.id === "source" || node.status !== "complete" || !node.output || node.analysis?.nodeId !== node.id) continue;
    cache.set(JSON.stringify(analysisInput(node)), node.analysis);
  }
  const analyses: NodeAnalysis[] = [];
  let firstFailure: GenerationRequestError | undefined;
  for (const node of complete) {
    const { id } = node;
    options.onProgress(`Analyzing ${previouslyValidated + analyses.length}/${total} validated…`);
    options.signal.throwIfAborted();
    const input = analysisInput(node);
    const key = JSON.stringify(input);
    const evidence = { source: experiment.source, outputs: new Map([[id, input.output]]) };
    let reused: NodeAnalysis | undefined;
    const previous = cache.get(key);
    if (previous) {
      try { [reused] = validateNodeAnalysis({ nodes: [{ ...previous, nodeId: id }] }, [id], facts, evidence); }
      catch { cache.delete(key); }
    }
    if (reused) {
      options.onTrace?.({ provider: experiment.provider, model: experiment.model, stage: "analyze", nodeId: id, event: "reused", at: Date.now() });
      analyses.push(reused);
      options.onAnalyses?.([reused]);
      continue;
    }
    let result;
    try {
      result = await post<{ analysis: unknown }>({ ...shared, action: "analyze", facts, node: { id, ...input } }, options,
        resume?.stage === "analyze" && resume.nodeId === id ? resume.repair : undefined);
    } catch (error) {
      if (error instanceof GenerationRequestError && error.diagnostic && rateFailure(error.diagnostic)) {
        throw new GenerationRequestError(error.message, { ...error.diagnostic, nodeId: id });
      }
      if (!(error instanceof GenerationRequestError) || !error.diagnostic ||
          !(isGroqJsonValidationFailure(error.diagnostic) ||
            ["invalid_json", "schema_mismatch", "unknown_id", "duplicate_id", "missing_id", "invalid_evidence",
              "output_truncated", "output_blocked"].includes(error.diagnostic.code))) throw error;
      firstFailure ??= error;
      continue;
    }
    options.signal.throwIfAborted();
    let validated: NodeAnalysis[];
    try {
      validated = validateNodeAnalysis({ nodes: [result?.analysis] }, [id], facts, evidence);
    } catch (error) {
      const code = error instanceof AnalysisValidationError ? error.kind : "schema_mismatch";
      firstFailure ??= new GenerationRequestError(code === "invalid_evidence"
        ? "The model returned analysis evidence that did not match the text."
        : "The model returned invalid analysis JSON or missing IDs.", { stage: "analyze", provider: experiment.provider, code });
      continue;
    }
    cache.set(key, validated[0]);
    analyses.push(...validated);
    options.onAnalyses?.(validated);
  }
  if (firstFailure) throw firstFailure;
  return analyses;
}
