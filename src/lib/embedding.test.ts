import { expect, it, vi } from "vitest";
import { generateDag } from "./dag";
import { addSimilarities } from "./embedding";

const { extract, pipeline } = vi.hoisted(() => ({
  extract: vi.fn<(text: string) => Promise<{ data: Float32Array }>>(),
  pipeline: vi.fn(),
}));
vi.mock("@huggingface/transformers", () => ({ pipeline }));

it("uses the same encoder options and compares the source and each direct parent by ID", async () => {
  const { nodes } = generateDag({ type: "network", agentCount: 6, treeDepth: 2, branchFactor: 2 });
  const source = "原文  保留空格。";
  const outputs = new Map([["agent-1", "第一則。"], ["agent-2", "第二則。"], ["agent-3", "合流。"]]);
  const vectors = new Map([
    [source, [1, 1]], ["第一則。", [1, 0]], ["第二則。", [0, 1]], ["合流。", [1, 0]],
  ]);
  pipeline.mockResolvedValue(extract);
  extract.mockImplementation(async (input) => ({ data: Float32Array.from(vectors.get(input.slice("query: ".length))!) }));
  const input = nodes.map((node) => ({ ...node, output: node.id === "source" ? "unused source node text" : outputs.get(node.id) }));
  const result = await addSimilarities(input, source, () => {});
  const byId = new Map(result.map((node) => [node.id, node]));

  expect(pipeline).toHaveBeenCalledWith("feature-extraction", "Xenova/multilingual-e5-small", { dtype: "q8" });
  expect(extract.mock.calls).toEqual([...vectors.keys()].map((text) => [`query: ${text}`, { pooling: "mean", normalize: true }]));
  expect(byId.get("source")).toMatchObject({ sourceSimilarity: null, similarities: [] });
  expect(byId.get("agent-3")?.similarities).toEqual([
    { parentId: "agent-1", value: 1 }, { parentId: "agent-2", value: 0 },
  ]);
  expect(byId.get("agent-3")?.sourceSimilarity).toBeCloseTo(Math.SQRT1_2);
  expect(byId.get("agent-1")?.similarities).toEqual([{ parentId: "source", value: byId.get("agent-1")?.sourceSimilarity }]);
  expect(byId.get("agent-4")?.sourceSimilarity).toBeNull();
  expect(byId.get("agent-4")?.similarities?.every(({ value }) => value === null)).toBe(true);
});
