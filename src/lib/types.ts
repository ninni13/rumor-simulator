import type { GenerationDiagnostic } from "./generation-diagnostics";

export type Locale = "zh-TW" | "en";
export type ProviderId = "groq" | "gemini" | "openai" | "anthropic";
export type TopologyType = "chain" | "broadcast" | "tree" | "network";
export type RoleId = "neutral" | "cautious" | "exaggerating" | "anxious" | "optimistic" | "skeptical" | "simplifying" | "custom";
export type NodeStatus = "idle" | "queued" | "running" | "complete" | "failed" | "blocked" | "stopped";
export type FactStatus = "retained" | "omitted" | "altered";
export type DistortionType = "omission" | "addition" | "exaggeration" | "alteration";

export interface RoleConfig {
  id: RoleId;
  name: string;
  behavior: string;
  customName?: string;
  customBehavior?: string;
}

export interface SimulationNode {
  id: string;
  label: string;
  depth: number;
  role: RoleConfig;
  parentIds: string[];
  childIds: string[];
  status: NodeStatus;
  received: { parentId: string; text: string }[];
  output?: string;
  error?: string;
  analysis?: NodeAnalysis;
  similarities?: { parentId: string; value: number | null }[];
  sourceSimilarity?: number | null;
}

export interface SimulationEdge {
  id: string;
  source: string;
  target: string;
}

export interface FactUnit {
  id: string;
  text: string;
}

export interface FactBasis {
  id: string;
  provider: ProviderId;
  model: string;
}

export interface FactJudgment {
  id: string;
  status: FactStatus;
  evidence: string;
  reason: string;
}

export interface Distortion {
  factId: string | null;
  type: DistortionType;
  sourceEvidence: string;
  outputEvidence: string;
  reason: string;
}

export interface NodeAnalysis {
  nodeId: string;
  facts: FactJudgment[];
  distortions: Distortion[];
  retentionRate: number | null;
}

export interface TopologySettings {
  type: TopologyType;
  agentCount: number;
  treeDepth: number;
  branchFactor: number;
}

export interface GenerationSettings {
  temperature: number;
  maxOutputTokens: number;
  concurrency: number;
}

export interface Experiment {
  id: string;
  name: string;
  mode: "live" | "demo";
  prerecorded: boolean;
  provenance?: string;
  createdAt: string;
  sequence?: number;
  propagationStatus?: "running" | "settled" | "stopped" | "paused";
  source: string;
  provider: ProviderId;
  model: string;
  topology: TopologySettings;
  generation: GenerationSettings;
  nodes: SimulationNode[];
  edges: SimulationEdge[];
  facts: FactUnit[];
  analysisStatus: "pending" | "running" | "complete" | "failed" | "stopped";
  analysisError?: string;
  analysisErrorStage?: "facts" | "analyze";
  analysisDiagnostic?: GenerationDiagnostic;
  factBasis?: FactBasis;
  factsExtracted?: boolean;
  embeddingFailed?: boolean;
}

export interface DepthStatistic {
  depth: number;
  similarity: number | null;
  similarityEdgeSamples: number;
  incomingEdges: number;
  retention: number | null;
  retentionNodeSamples: number;
  nodes: number;
}

export interface ExperimentStatistics {
  agents: number;
  complete: number;
  failed: number;
  terminals: SimulationNode[];
  byDepth: DepthStatistic[];
  distortionCounts: Record<DistortionType, number>;
  analyzedNodes: number;
}
