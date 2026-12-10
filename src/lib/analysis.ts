import { z } from "zod";
import { hasSubstantiveText } from "./retelling";
import type { Experiment, FactUnit, NodeAnalysis } from "./types";

export function analysisWireSchema(schema: z.ZodType) {
  const wire = z.toJSONSchema(schema, { reused: "ref", io: "input" });
  delete wire.$schema;
  return wire;
}

export const factsOutputSchema = z.strictObject({
  facts: z.array(z.string()),
});
const factsResponseSchema = z.object({
  facts: z.array(z.object({ id: z.string().trim().min(1).max(40), text: z.string().trim().min(1).max(1000) })).max(50),
});

export const analysisResponseSchema = z.object({
  nodes: z.array(z.object({
    nodeId: z.string().min(1),
    facts: z.array(z.object({
      id: z.string().min(1),
      status: z.enum(["retained", "omitted", "altered"]),
      evidence: z.string(),
      reason: z.string(),
    })),
    distortions: z.array(z.object({
      type: z.enum(["omission", "addition", "exaggeration", "alteration"]),
      factId: z.string().nullable(),
      sourceEvidence: z.string(),
      outputEvidence: z.string(),
      reason: z.string(),
    })),
  })),
});

export class AnalysisValidationError extends Error {
  constructor(readonly kind: "unknown_id" | "duplicate_id" | "missing_id" | "schema_mismatch" | "invalid_evidence", message: string) {
    super(message);
  }
}

export function checkAnalysisOutputKeys(text: string, expectedFactKeys?: string[]) {
  const parsed = JSON.parse(text);
  // JSON.parse keeps only the last occurrence of a key. Inspect the tokens of
  // the already valid JSON before accepting the parsed object from the SDK.
  const scopes: ({ keys: Set<string>; lastKey?: string; factFields: boolean } | null)[] = [];
  for (const [token, quotedKey, colon] of text.matchAll(/("(?:\\.|[^"\\])*")\s*(:)?|[{}\[\]]/g)) {
    if (token === "{") {
      scopes.push({ keys: new Set(), factFields: Boolean(expectedFactKeys) && scopes.length === 1 && scopes[0]?.lastKey === "facts" });
    } else if (token === "[") {
      scopes.push(null);
    } else if (token === "}" || token === "]") {
      scopes.pop();
    } else if (colon) {
      const scope = scopes.at(-1)!;
      const key: string = JSON.parse(quotedKey);
      if (scope.keys.has(key)) {
        throw new AnalysisValidationError(scope.factFields ? "duplicate_id" : "schema_mismatch", "Duplicate JSON property");
      }
      scope.keys.add(key);
      scope.lastKey = key;
    }
  }
  const facts: unknown = parsed?.facts;
  if (!expectedFactKeys || !facts || typeof facts !== "object" || Array.isArray(facts)) return;
  if (Object.keys(facts).some((key) => !expectedFactKeys.includes(key))) {
    throw new AnalysisValidationError("unknown_id", "Unexpected fact field");
  }
  if (expectedFactKeys.some((key) => !Object.hasOwn(facts, key))) {
    throw new AnalysisValidationError("missing_id", "Missing fact judgment");
  }
}

export function validateFacts(raw: unknown): FactUnit[] {
  const { facts } = factsResponseSchema.parse(raw);
  const ids = new Set<string>();
  for (const fact of facts) {
    if (ids.has(fact.id)) throw new AnalysisValidationError("duplicate_id", "Duplicate fact ID");
    ids.add(fact.id);
  }
  return facts;
}

export function validateNodeAnalysis(raw: unknown, nodeIds: string[], facts: FactUnit[], evidence?: { source: string; outputs: Map<string, string> }): NodeAnalysis[] {
  const parsed = analysisResponseSchema.parse(raw);
  const expectedNodes = new Set(nodeIds);
  const expectedFacts = new Map(facts.map((fact) => [fact.id, fact.text]));
  const seenNodes = new Set<string>();
  const analyses = parsed.nodes.map((node) => {
    if (!expectedNodes.has(node.nodeId)) throw new AnalysisValidationError("unknown_id", "Unexpected node ID");
    if (seenNodes.has(node.nodeId)) throw new AnalysisValidationError("duplicate_id", "Duplicate node ID");
    seenNodes.add(node.nodeId);
    const seenFacts = new Set<string>();
    for (const fact of node.facts) {
      if (!expectedFacts.has(fact.id)) throw new AnalysisValidationError("unknown_id", "Unexpected fact ID");
      if (seenFacts.has(fact.id)) throw new AnalysisValidationError("duplicate_id", "Duplicate fact ID");
      seenFacts.add(fact.id);
    }
    if (seenFacts.size !== expectedFacts.size) throw new AnalysisValidationError("missing_id", "Missing fact judgment");
    if (evidence) {
      const output = evidence.outputs.get(node.nodeId) ?? "";
      for (const fact of node.facts) {
        const quote = fact.evidence.trim();
        if (fact.status === "omitted" ? quote : !quote || !output.includes(quote)) {
          throw new AnalysisValidationError("invalid_evidence", "Invalid fact evidence");
        }
        if (fact.status !== "omitted" && !hasSubstantiveText(quote)) {
          // A single symbol can be an entire fact (for example a grade), but cannot support a longer claim by itself.
          const token = quote.match(/[\p{L}\p{N}]/u)?.[0];
          if (fact.status !== "retained" || !token || expectedFacts.get(fact.id)?.replace(/[^\p{L}\p{N}]/gu, "") !== token) {
            throw new AnalysisValidationError("invalid_evidence", "A bare fragment cannot support a fact judgment. Mark absent claims omitted.");
          }
        }
      }
      for (const item of node.distortions) {
        const sourceQuote = item.sourceEvidence.trim();
        const outputQuote = item.outputEvidence.trim();
        if ((!sourceQuote && item.type !== "addition") || (item.type === "omission" ? Boolean(outputQuote) : !outputQuote) ||
          !evidence.source.includes(sourceQuote) || !output.includes(outputQuote)) {
          throw new AnalysisValidationError("invalid_evidence", "Invalid distortion evidence");
        }
      }
    }
    const judgments = new Map(node.facts.map((fact) => [fact.id, fact]));
    for (const item of node.distortions) {
      if (item.type === "addition") {
        if (item.factId !== null) throw new AnalysisValidationError("invalid_evidence", "Additions cannot link to an original fact.");
        continue;
      }
      const fact = item.factId === null ? undefined : judgments.get(item.factId);
      const requiredStatus = item.type === "omission" ? "omitted" : "altered";
      if (!fact || fact.status !== requiredStatus) {
        throw new AnalysisValidationError("invalid_evidence", "Distortion must link to a fact with the matching judgment.");
      }
      if (requiredStatus === "altered" && (!item.outputEvidence.trim() || !fact.evidence.includes(item.outputEvidence))) {
        throw new AnalysisValidationError("invalid_evidence", "Changed fact evidence must include its linked distortion evidence.");
      }
    }
    for (const fact of node.facts) {
      const requiredType = fact.status === "omitted" ? "omission" : "alteration";
      if (fact.status !== "retained" && !node.distortions.some((item) => item.factId === fact.id && item.type === requiredType)) {
        throw new AnalysisValidationError("invalid_evidence", "Each omitted or altered fact requires its own matching distortion.");
      }
    }
    const retained = node.facts.filter((fact) => fact.status === "retained").length;
    return { ...node, retentionRate: facts.length === 0 ? null : retained / facts.length };
  });
  if (seenNodes.size !== expectedNodes.size) throw new AnalysisValidationError("missing_id", "Missing node judgment");
  return analyses;
}

export function cosineSimilarity(a: number[], b: number[]): number | null {
  if (a.length === 0 || a.length !== b.length) return null;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] ** 2;
    normB += b[i] ** 2;
  }
  if (normA === 0 || normB === 0) return null;
  return Math.max(-1, Math.min(1, dot / (Math.sqrt(normA) * Math.sqrt(normB))));
}

export function mergeAnalyses(experiment: Experiment, analyses: NodeAnalysis[]): Experiment {
  const byId = new Map(analyses.map((item) => [item.nodeId, item]));
  return { ...experiment, nodes: experiment.nodes.map((node) =>
    byId.has(node.id) ? { ...node, analysis: byId.get(node.id) } : node) };
}

export function completeAnalysis(experiment: Experiment, analyses: NodeAnalysis[]): Experiment {
  return { ...mergeAnalyses(experiment, analyses), analysisStatus: "complete" };
}
