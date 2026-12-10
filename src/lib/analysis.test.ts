import { describe, expect, it } from "vitest";
import { completeAnalysis, cosineSimilarity, validateFacts, validateNodeAnalysis } from "./analysis";
import { DEMO_EXPERIMENTS } from "./demo-data";

describe("analysis validation", () => {
  it("calculates cosine and handles zero vectors", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBe(1);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBe(-1);
    expect(cosineSimilarity([0, 0], [1, 0])).toBeNull();
    expect(cosineSimilarity([1], [1, 2])).toBeNull();
  });

  it("rejects duplicate fact IDs", () => {
    expect(() => validateFacts({ facts: [{ id: "f1", text: "A" }, { id: "f1", text: "B" }] })).toThrow(/Duplicate/);
  });

  it("requires every fact exactly once and computes retention", () => {
    const facts = [{ id: "f1", text: "A" }, { id: "f2", text: "B" }];
    const raw = { nodes: [{ nodeId: "n1", facts: [{ id: "f1", status: "retained", evidence: "A", reason: "same" }, { id: "f2", status: "omitted", evidence: "", reason: "missing" }], distortions: [{ type: "omission", factId: "f2", sourceEvidence: "B", outputEvidence: "", reason: "missing" }] }] };
    expect(validateNodeAnalysis(raw, ["n1"], facts)[0].retentionRate).toBe(.5);
    expect(() => validateNodeAnalysis({ nodes: [{ ...raw.nodes[0], facts: raw.nodes[0].facts.slice(0, 1) }] }, ["n1"], facts)).toThrow(/Missing/);
  });

  it("uses N/A semantics when the source has no fact units", () => {
    const result = validateNodeAnalysis({ nodes: [{ nodeId: "n1", facts: [], distortions: [] }] }, ["n1"], []);
    expect(result[0].retentionRate).toBeNull();
  });

  it("attaches retried analysis without changing run identity, retellings or existing cosine", () => {
    const demo = DEMO_EXPERIMENTS[0];
    const analyses = demo.nodes.flatMap((node) => node.analysis ? [node.analysis] : []);
    const failed = { ...demo, id: "live-3", sequence: 3, analysisStatus: "failed" as const,
      nodes: demo.nodes.map((node) => ({ ...node, analysis: undefined })) };
    const retried = completeAnalysis(failed, analyses);
    expect(retried).toMatchObject({ id: "live-3", sequence: 3, analysisStatus: "complete" });
    expect(retried.nodes.map(({ analysis, ...node }) => {
      expect(analysis).toEqual(analyses.find(({ nodeId }) => nodeId === node.id));
      return { ...node, analysis: undefined };
    })).toEqual(failed.nodes);
    expect(retried.nodes[1].sourceSimilarity).toBeTypeOf("number");
    expect(retried.nodes[1].similarities?.[0].value).toBeTypeOf("number");
  });
});
