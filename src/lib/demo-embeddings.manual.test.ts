import { describe, expect, it } from "vitest";
import { pipeline } from "@huggingface/transformers";
import { DEMO_EXPERIMENTS } from "./demo-data";
import { cosineSimilarity } from "./analysis";
import { generateDag } from "./dag";
import { addSimilarities } from "./embedding";

const manual = process.env.COMPUTE_DEMO_EMBEDDINGS === "1" ? describe : describe.skip;
const noProgress = () => {};

manual("multilingual-e5-small q8", () => {
  it("uses symmetric embeddings for identical, paraphrased and different retellings", async () => {
    const source = DEMO_EXPERIMENTS[0].source;
    const paraphrase = "因空調要維修，市立圖書館原定本週六下午兩點的媒體識讀講座改在週日下午兩點，地點照舊在三樓演講廳。原報名仍有效；施工延期的話時間可能再變，以官網公告為準。";
    const unrelated = "獵戶座星雲距離地球約一千三百光年。";
    const { nodes } = generateDag({ type: "chain", agentCount: 4, treeDepth: 2, branchFactor: 2 });
    const outputs = [source, source, paraphrase, unrelated, paraphrase];
    const scored = await addSimilarities(nodes.map((node, index) => ({ ...node, output: outputs[index] })), source, noProgress);
    const edgeScores = scored.slice(1).map(({ similarities }) => similarities![0].value!);

    const extractor = await pipeline("feature-extraction", "Xenova/multilingual-e5-small", { dtype: "q8" });
    const options = { pooling: "mean", normalize: true } as const;
    const query = await extractor(`query: ${source}`, options);
    const passage = await extractor(`passage: ${source}`, options);
    const legacy = cosineSimilarity(Array.from(query.data), Array.from(passage.data));
    await extractor.dispose();

    console.log({ identicalWithMixedPrefixes: legacy, edgeScores, sourceScores: scored.slice(1).map((node) => node.sourceSimilarity) });
    expect(legacy).toBeLessThan(0.995);
    expect(edgeScores[0]).toBeCloseTo(1, 10);
    expect(edgeScores[1]).toBeGreaterThan(edgeScores[2]);
    expect(edgeScores[2]).toBeCloseTo(edgeScores[3], 10);
    expect(scored[1].sourceSimilarity).toBeCloseTo(1, 10);
    expect(scored[2].sourceSimilarity).toBeCloseTo(edgeScores[1], 10);
    expect(scored[2].sourceSimilarity!).toBeGreaterThan(scored[3].sourceSimilarity!);
  }, 120_000);

  it("recomputes every Demo edge and source score through the Live calculation", async () => {
    const results = [];
    for (const experiment of DEMO_EXPERIMENTS) {
      const scored = await addSimilarities(experiment.nodes, experiment.source, noProgress);
      results.push({ id: experiment.id, agents: scored.slice(1) });
      console.log(`DEMO_EMBEDDINGS=${JSON.stringify({
        id: experiment.id,
        similarities: scored.slice(1).map((node) => {
          const edges = node.similarities!.map(({ value }) => value);
          return edges.length === 1 ? edges[0] : edges;
        }),
        sourceScores: scored.slice(1).map(({ sourceSimilarity }) => sourceSimilarity),
      })}`);
    }
    for (const { id, agents } of results) {
      const saved = DEMO_EXPERIMENTS.find((experiment) => experiment.id === id)!;
      for (const node of agents) {
        const original = saved.nodes.find(({ id }) => id === node.id)!;
        expect(node.sourceSimilarity).toBeCloseTo(original.sourceSimilarity!, 6);
        expect(node.similarities?.map(({ parentId }) => parentId)).toEqual(original.parentIds);
        node.similarities?.forEach(({ value }, index) => {
          expect(value).toBeCloseTo(original.similarities![index].value!, 6);
        });
      }
    }
  }, 120_000);
});
