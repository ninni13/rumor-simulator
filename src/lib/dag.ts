import { cloneRole, LIMITS } from "./config";
import type { SimulationEdge, SimulationNode, TopologySettings } from "./types";

type BareNode = Pick<SimulationNode, "id" | "label" | "depth" | "parentIds">;

function sourceNode(): BareNode {
  return { id: "source", label: "SOURCE", depth: 0, parentIds: [] };
}

function chain(count: number): BareNode[] {
  return [sourceNode(), ...Array.from({ length: count }, (_, i) => ({
    id: `agent-${i + 1}`,
    label: `Agent ${i + 1}`,
    depth: i + 1,
    parentIds: [i === 0 ? "source" : `agent-${i}`],
  }))];
}

function broadcast(count: number): BareNode[] {
  return [sourceNode(), ...Array.from({ length: count }, (_, i) => ({
    id: `agent-${i + 1}`,
    label: `Agent ${i + 1}`,
    depth: 1,
    parentIds: ["source"],
  }))];
}

function tree(depth: number, branchFactor: number): BareNode[] {
  const nodes: BareNode[] = [sourceNode()];
  let parents = ["source"];
  let sequence = 1;
  for (let d = 1; d <= depth; d += 1) {
    const next: string[] = [];
    for (const parentId of parents) {
      for (let b = 0; b < branchFactor; b += 1) {
        if (sequence > LIMITS.maxAgents) return nodes;
        const id = `agent-${sequence}`;
        nodes.push({ id, label: `Agent ${sequence}`, depth: d, parentIds: [parentId] });
        next.push(id);
        sequence += 1;
      }
    }
    parents = next;
  }
  return nodes;
}

function network(): BareNode[] {
  return [
    sourceNode(),
    { id: "agent-1", label: "Agent 1", depth: 1, parentIds: ["source"] },
    { id: "agent-2", label: "Agent 2", depth: 1, parentIds: ["source"] },
    { id: "agent-3", label: "Agent 3", depth: 2, parentIds: ["agent-1", "agent-2"] },
    { id: "agent-4", label: "Agent 4", depth: 2, parentIds: ["agent-1"] },
    { id: "agent-5", label: "Agent 5", depth: 3, parentIds: ["agent-3", "agent-4"] },
    { id: "agent-6", label: "Agent 6", depth: 3, parentIds: ["agent-2", "agent-3"] },
  ];
}

export function generateDag(settings: TopologySettings): { nodes: SimulationNode[]; edges: SimulationEdge[] } {
  const count = Math.max(1, Math.min(LIMITS.maxAgents, Math.floor(settings.agentCount)));
  const bare = settings.type === "chain"
    ? chain(count)
    : settings.type === "broadcast"
      ? broadcast(count)
      : settings.type === "tree"
        ? tree(Math.max(1, Math.min(3, settings.treeDepth)), Math.max(2, Math.min(3, settings.branchFactor)))
        : network();
  if (bare.length - 1 > LIMITS.maxAgents) throw new Error("Agent limit exceeded");

  const childMap = new Map<string, string[]>();
  for (const node of bare) {
    for (const parent of node.parentIds) childMap.set(parent, [...(childMap.get(parent) ?? []), node.id]);
  }
  const nodes: SimulationNode[] = bare.map((node) => ({
    ...node,
    role: cloneRole(),
    childIds: childMap.get(node.id) ?? [],
    status: node.id === "source" ? "complete" : "idle",
    received: [],
  }));
  const edges = bare.flatMap((node) => node.parentIds.map((parent) => ({ id: `${parent}-${node.id}`, source: parent, target: node.id })));
  assertDag(nodes);
  return { nodes, edges };
}

export function assertDag(nodes: Pick<SimulationNode, "id" | "parentIds">[]): void {
  const ids = new Set(nodes.map((node) => node.id));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  function visit(id: string) {
    if (visiting.has(id)) throw new Error("Topology contains a cycle");
    if (visited.has(id)) return;
    const node = byId.get(id);
    if (!node) throw new Error(`Unknown node: ${id}`);
    visiting.add(id);
    for (const parent of node.parentIds) {
      if (!ids.has(parent)) throw new Error(`Unknown parent: ${parent}`);
      visit(parent);
    }
    visiting.delete(id);
    visited.add(id);
  }
  nodes.forEach((node) => visit(node.id));
}

export function terminalNodes(nodes: SimulationNode[]): SimulationNode[] {
  return nodes.filter((node) => node.id !== "source" && node.childIds.length === 0);
}
