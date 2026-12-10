import { terminalNodes } from "./dag";
import type { DistortionType, Experiment, ExperimentStatistics } from "./types";

const validNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function getStatistics(experiment: Experiment): ExperimentStatistics {
  const agents = experiment.nodes.filter((node) => node.id !== "source");
  const depths = [...new Set(agents.map((node) => node.depth))].sort((a, b) => a - b);
  const distortionCounts: Record<DistortionType, number> = { omission: 0, addition: 0, exaggeration: 0, alteration: 0 };
  for (const node of agents) {
    const types = new Set(node.analysis?.distortions.map((item) => item.type) ?? []);
    types.forEach((type) => { distortionCounts[type] += 1; });
  }
  return {
    agents: agents.length,
    complete: agents.filter((node) => node.status === "complete").length,
    failed: agents.filter((node) => node.status === "failed" || node.status === "blocked").length,
    terminals: terminalNodes(experiment.nodes),
    analyzedNodes: agents.filter((node) => node.analysis).length,
    byDepth: depths.map((depth) => {
      const atDepth = agents.filter((node) => node.depth === depth);
      const similarities = atDepth.flatMap((node) => node.parentIds.map((parentId) =>
        node.similarities?.find((entry) => entry.parentId === parentId)?.value)).filter(validNumber);
      const retentions = atDepth.map((node) => node.analysis?.retentionRate).filter(validNumber);
      return {
        depth,
        similarity: similarities.length ? similarities.reduce((sum, value) => sum + value, 0) / similarities.length : null,
        similarityEdgeSamples: similarities.length,
        incomingEdges: atDepth.reduce((count, node) => count + node.parentIds.length, 0),
        retention: retentions.length ? retentions.reduce((sum, value) => sum + value, 0) / retentions.length : null,
        retentionNodeSamples: retentions.length,
        nodes: atDepth.length,
      };
    }),
    distortionCounts,
  };
}
