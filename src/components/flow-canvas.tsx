"use client";

import { useMemo, useState } from "react";
import { Background, BackgroundVariant, Controls, MarkerType, ReactFlow, type EdgeMarker, type FitViewOptions, type Node, type XYPosition } from "@xyflow/react";
import type { SimulationNode } from "@/lib/types";
import { label, nodeLabel } from "@/lib/labels";
import { useApp } from "./providers";
import { RumorNode, type FlowData } from "./rumor-node";

// The renderer lives in its own Fast Refresh boundary.
const nodeTypes = { rumor: RumorNode };
const arrow: EdgeMarker = { type: MarkerType.ArrowClosed, color: "#292923", width: 20, height: 20 };
const minZoom = .05;
const fitViewOptions: FitViewOptions = { padding: { top: "54px", bottom: "42px", x: "24px" }, minZoom, maxZoom: 1.15 };

export function FlowCanvas({ nodes, edges, selectedId, onSelect }: { nodes: SimulationNode[]; edges: { id: string; source: string; target: string }[]; selectedId?: string; onSelect: (id: string) => void }) {
  const { locale } = useApp();
  const [positions, setPositions] = useState<Record<string, XYPosition>>({});
  const flowNodes = useMemo(() => {
    const groups = new Map<number, SimulationNode[]>();
    nodes.forEach((node) => groups.set(node.depth, [...(groups.get(node.depth) ?? []), node]));
    return nodes.map((node) => {
      const atDepth = groups.get(node.depth)!;
      const index = atDepth.findIndex((item) => item.id === node.id);
      return {
        id: node.id,
        type: "rumor",
        position: positions[node.id] ?? { x: node.depth * 193, y: (index - (atDepth.length - 1) / 2) * 109 },
        ariaLabel: nodeLabel(locale, node.id),
        selected: node.id === selectedId,
        data: { simulation: node, selected: node.id === selectedId },
      } satisfies Node<FlowData>;
    });
  }, [nodes, selectedId, positions, locale]);
  const flowEdges = useMemo(() => edges.map((edge) => {
    const highlighted = edge.target === selectedId || edge.source === selectedId;
    return {
      ...edge,
      selectable: false,
      animated: nodes.find((node) => node.id === edge.target)?.status === "running",
      className: highlighted ? "rumor-edge-highlighted" : undefined,
      markerEnd: arrow,
    };
  }), [edges, nodes, selectedId]);
  return <ReactFlow nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes} forceColorMode="light"
    onNodeDragStop={(_, node) => setPositions((previous) => ({ ...previous, [node.id]: node.position }))}
    onNodeClick={(_, node) => onSelect(node.id)}
    onKeyDown={(event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const id = (event.target as HTMLElement).closest(".react-flow__node")?.getAttribute("data-id");
      if (id) onSelect(id);
    }}
    fitView fitViewOptions={fitViewOptions}
    minZoom={minZoom} maxZoom={2}
    ariaLabelConfig={{
      "controls.ariaLabel": label(locale, ["畫布控制", "Canvas controls"]),
      "controls.zoomIn.ariaLabel": label(locale, ["放大", "Zoom in"]),
      "controls.zoomOut.ariaLabel": label(locale, ["縮小", "Zoom out"]),
      "controls.fitView.ariaLabel": label(locale, ["顯示全圖", "Fit view"]),
      "node.a11yDescription.default": label(locale, ["按 Enter 或空白鍵查看節點。", "Press Enter or Space to inspect the node."]),
    }}
    nodesConnectable={false} nodesDraggable panOnDrag>
    <Background variant={BackgroundVariant.Dots} gap={22} size={1.5} />
    <Controls showInteractive={false} fitViewOptions={fitViewOptions} />
  </ReactFlow>;
}
