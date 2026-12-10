import { z } from "zod";
import { AnalysisValidationError, analysisResponseSchema, validateNodeAnalysis } from "./analysis";
import type { FactUnit } from "./types";

const renderedNode = analysisResponseSchema.shape.nodes.element;
const judgmentSchema = z.strictObject({
  status: renderedNode.shape.facts.element.shape.status, outputRef: z.string(), reason: z.string(),
});

export function factKey(index: number) {
  return `f${index + 1}`;
}

export function evidenceResponseSchema(facts: FactUnit[]) {
  const fields: Record<string, typeof judgmentSchema> = Object.fromEntries(facts.map((_, index) => [factKey(index), judgmentSchema]));
  return z.strictObject({
    facts: z.strictObject(fields),
    distortions: z.array(z.strictObject({
      type: renderedNode.shape.distortions.element.shape.type, factId: z.string().nullable(), sourceRef: z.string(), outputRef: z.string(), reason: z.string(),
    })),
  });
}
export type ReferencedNode = z.infer<ReturnType<typeof evidenceResponseSchema>>;

export function evidenceFragments(text: string, prefix: string) {
  return [...text.matchAll(/[^，、；。！？;\r\n]+[，、；。！？;]*|[，、；。！？;]+/gu)]
    .filter((match) => match[0].trim()).map((match, index) => ({
    id: `${prefix}${index + 1}`, text: match[0], start: match.index, end: match.index + match[0].length,
  }));
}

function resolve(text: string, prefix: string, reference: string, field: string, required: boolean) {
  if (!required) {
    if (reference === "") return "";
    throw new AnalysisValidationError("invalid_evidence", `${field} must be empty.`);
  }
  const fragments = evidenceFragments(text, prefix);
  const parts = reference.split("..");
  const start = fragments.findIndex((item) => item.id === parts[0]);
  const end = parts.length === 1 ? start : fragments.findIndex((item) => item.id === parts[1]);
  if (parts.length > 2 || start < 0 || end < start) {
    throw new AnalysisValidationError("invalid_evidence", `${field} must reference the correct text's fragment IDs.`);
  }
  return text.slice(fragments[start].start, fragments[end].end).trim();
}

export function resolveNodeAnalysis(nodeId: string, node: ReferencedNode, facts: FactUnit[], source: string, output: string) {
  const ids = new Map(facts.map(({ id }, index) => [factKey(index), id]));
  const rendered = {
    nodeId,
    facts: facts.map(({ id }, index) => {
      const { outputRef, ...fact } = node.facts[factKey(index)];
      return { id, ...fact, evidence: resolve(output, "p", outputRef, "Fact outputRef", fact.status !== "omitted") };
    }),
    distortions: node.distortions.map(({ sourceRef, outputRef, factId, ...item }) => {
      const id = factId === null ? null : ids.get(factId);
      if (id === undefined) throw new AnalysisValidationError("invalid_evidence", "Distortion references an unknown fact.");
      return {
        ...item, factId: id,
        sourceEvidence: resolve(source, "s", sourceRef, "Distortion sourceRef", item.type !== "addition" || sourceRef !== ""),
        outputEvidence: resolve(output, "p", outputRef, "Distortion outputRef", item.type !== "omission"),
      };
    }),
  };
  return validateNodeAnalysis({ nodes: [rendered] }, [nodeId], facts, {
    source, outputs: new Map([[nodeId, output]]),
  })[0];
}
