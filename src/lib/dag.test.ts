import { describe, expect, it } from "vitest";
import { assertDag, generateDag, terminalNodes } from "./dag";
import type { TopologyType } from "./types";

describe("DAG generation", () => {
  for (const type of ["chain", "broadcast", "tree", "network"] as TopologyType[]) {
    it(`generates an acyclic ${type} topology within the agent cap`, () => {
      const graph = generateDag({ type, agentCount: 12, treeDepth: 3, branchFactor: 3 });
      expect(() => assertDag(graph.nodes)).not.toThrow();
      expect(graph.nodes.length - 1).toBeLessThanOrEqual(12);
      expect(graph.edges.length).toBeGreaterThan(0);
    });
  }

  it("builds the fixed network with multi-parent merges and multiple terminals", () => {
    const graph = generateDag({ type: "network", agentCount: 1, treeDepth: 1, branchFactor: 2 });
    expect(graph.nodes.find((node) => node.id === "agent-3")?.parentIds).toEqual(["agent-1", "agent-2"]);
    expect(terminalNodes(graph.nodes).map((node) => node.id)).toEqual(["agent-5", "agent-6"]);
  });

  it("rejects cycles", () => {
    expect(() => assertDag([{ id: "a", parentIds: ["b"] }, { id: "b", parentIds: ["a"] }])).toThrow(/cycle/);
  });
});
