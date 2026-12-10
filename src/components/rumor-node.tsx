"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { SimulationNode } from "@/lib/types";
import { errorLabel, label, nodeLabel, roleLabel, statusNames } from "@/lib/labels";
import { useApp } from "./providers";

export type FlowData = { simulation: SimulationNode; selected: boolean };

export function RumorNode({ data }: NodeProps<Node<FlowData>>) {
  const item = data.simulation;
  const { locale } = useApp();
  return <div className={`node-card ${data.selected ? "node-selected" : ""}`}
    data-node-role={item.id === "source" ? "source" : item.role.id}
    data-node-status={item.status}
    title={item.error ? errorLabel(locale, item.error) : undefined}>
    {item.id !== "source" && <Handle type="target" position={Position.Left} />}
    <div className="node-head"><span>{nodeLabel(locale, item.id)}</span><span className={`status-dot ${item.status}`} aria-hidden="true" /></div>
    <div className="node-role">{item.id === "source" ? label(locale, ["原始訊息", "Original message"]) : roleLabel(locale, item.role)}</div>
    <div className="node-status">{label(locale, statusNames[item.status])}{data.selected && ` · ${label(locale, ["已選取", "Selected"])}`}</div>
    {item.childIds.length > 0 && <Handle type="source" position={Position.Right} />}
  </div>;
}
