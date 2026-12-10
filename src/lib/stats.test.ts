import { describe, expect, it } from "vitest";
import { validateNodeAnalysis } from "./analysis";
import { DEMO_EXPERIMENTS } from "./demo-data";
import { getStatistics } from "./stats";

describe("statistics and demo fixtures", () => {
  it("keeps all network terminals instead of choosing one", () => {
    const network = DEMO_EXPERIMENTS.find((item) => item.id === "demo-network")!;
    const stats = getStatistics(network);
    expect(stats.terminals.map((node) => node.id)).toEqual(["agent-5", "agent-6"]);
    expect(stats.agents).toBe(6);
    expect(stats.byDepth.slice(1).map(({ similarityEdgeSamples, incomingEdges, retentionNodeSamples, nodes }) =>
      [similarityEdgeSamples, incomingEdges, retentionNodeSamples, nodes])).toEqual([[3, 3, 2, 2], [4, 4, 2, 2]]);
  });

  it("counts distortion types by affected node, non-exclusively", () => {
    const exaggerated = DEMO_EXPERIMENTS.find((item) => item.id === "demo-exaggerating-chain")!;
    const stats = getStatistics(exaggerated);
    expect(stats.distortionCounts.exaggeration).toBe(3);
    expect(stats.distortionCounts.omission).toBe(4);
    expect(exaggerated.nodes.at(-1)?.analysis?.distortions.filter((item) => item.type === "omission")).toHaveLength(5);
  });

  it("retains paraphrases, keeps omitted dates separate, and uses verbatim evidence", () => {
    const cautious = DEMO_EXPERIMENTS[0];
    expect(cautious.nodes[2].analysis?.facts[4]).toMatchObject({ status: "retained", evidence: "原報名有效" });
    expect(cautious.nodes[3].analysis?.facts.slice(1, 3).map((fact) => fact.status)).toEqual(["omitted", "retained"]);
    expect(cautious.nodes[3].analysis?.retentionRate).toBe(6 / 7);
  });

  it("excludes unavailable scores without changing eligible edge and node counts", () => {
    const network = structuredClone(DEMO_EXPERIMENTS[2]);
    network.nodes[3].similarities![0].value = null;
    network.nodes[3].analysis = undefined;
    expect(getStatistics(network).byDepth[1]).toMatchObject({
      similarityEdgeSamples: 2, incomingEdges: 3, retentionNodeSamples: 1, nodes: 2,
    });
  });

  it("has three clearly pre-recorded, complete datasets", () => {
    expect(DEMO_EXPERIMENTS).toHaveLength(3);
    for (const demo of DEMO_EXPERIMENTS) {
      expect(demo.prerecorded).toBe(true);
      expect(demo.provenance).toContain("Codex development session");
      expect(demo.nodes.filter((node) => node.id !== "source").every((node) => node.output && node.analysis)).toBe(true);
    }
  });
});

it("checks all 14 reviewed Demo nodes against the shared seven-fact basis", () => {
  const expected = [
    ["RRRRRRR", "RRRRRRO", "RORRRRR", "OORRROO"],
    ["AORRRRO", "AORRROO", "OOROAAO", "OOOOAAO"],
    ["RRRRRRO", "OOROROO", "OOROROR", "OOROROO", "RORORRR", "OORRRAO"],
  ];
  for (const [index, demo] of DEMO_EXPERIMENTS.entries()) {
    expect(demo.factBasis).toEqual(DEMO_EXPERIMENTS[0].factBasis);
    expect(demo.facts).toEqual(DEMO_EXPERIMENTS[0].facts);
    expect(demo.facts).toHaveLength(7);
    for (const [nodeIndex, node] of demo.nodes.slice(1).entries()) {
      const analysis = node.analysis!;
      const signature = expected[index][nodeIndex];
      expect(analysis.facts.map(({ status }) => status[0].toUpperCase()).join("")).toBe(signature);
      expect(analysis.retentionRate).toBe([...signature].filter((status) => status === "R").length / 7);
      expect(validateNodeAnalysis({ nodes: [analysis] }, [node.id], demo.facts, {
        source: demo.source, outputs: new Map([[node.id, node.output!]]),
      })).toEqual([analysis]);
    }
  }
});
