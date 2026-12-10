"use client";

import { cosineSimilarity } from "./analysis";
import type { SimulationNode } from "./types";

type Extractor = (text: string, options: { pooling: "mean"; normalize: boolean }) => Promise<{ data: Float32Array }>;
let extractorPromise: Promise<Extractor> | null = null;

async function extractor(): Promise<Extractor> {
  if (!extractorPromise) {
    extractorPromise = import("@huggingface/transformers").then(async ({ pipeline }) => {
      return await pipeline("feature-extraction", "Xenova/multilingual-e5-small", { dtype: "q8" }) as unknown as Extractor;
    });
  }
  return extractorPromise;
}

async function embed(text: string): Promise<number[]> {
  const model = await extractor();
  // E5 uses the query prefix for both inputs in symmetric similarity tasks.
  const output = await model(`query: ${text}`, { pooling: "mean", normalize: true });
  return Array.from(output.data);
}

export async function addSimilarities(nodes: SimulationNode[], source: string, onProgress: (message: string) => void): Promise<SimulationNode[]> {
  onProgress("Loading multilingual-e5-small in this browser…");
  const vectors = new Map<string, number[]>();
  for (const node of nodes) {
    const text = node.id === "source" ? source : node.output;
    if (text) vectors.set(node.id, await embed(text));
  }
  return nodes.map((node) => {
    const vector = vectors.get(node.id);
    function similarityTo(otherId: string) {
      const other = vectors.get(otherId);
      return vector && other ? cosineSimilarity(other, vector) : null;
    }
    return {
      ...node,
      sourceSimilarity: node.id === "source" ? null : similarityTo("source"),
      similarities: node.parentIds.map((parentId) => ({ parentId, value: similarityTo(parentId) })),
    };
  });
}
