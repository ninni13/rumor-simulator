"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { DEMO_EXPERIMENTS } from "@/lib/demo-data";
import type { RequestTrace } from "@/lib/request-trace";
import type { Experiment, FactBasis, FactUnit, Locale, ProviderId } from "@/lib/types";

type ExperimentTrace = RequestTrace & { experimentId?: string };

interface AppContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  experiments: Experiment[];
  beginExperiment: (draft: Experiment) => Experiment;
  recordExperiment: (result: Experiment) => void;
  stopExperiment: (id: string) => void;
  apiKeys: Partial<Record<ProviderId, string>>;
  requestTraces: ExperimentTrace[];
  recordTrace: (trace: ExperimentTrace) => void;
  setApiKey: (provider: ProviderId, key: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function stoppedExperiment(experiment: Experiment): Experiment {
  return {
    ...experiment,
    propagationStatus: experiment.propagationStatus === "running" ? "stopped" : experiment.propagationStatus,
    analysisStatus: experiment.analysisStatus === "running" ? "stopped" : experiment.analysisStatus,
    nodes: experiment.nodes.map((node) => ["idle", "running", "queued"].includes(node.status) && node.id !== "source"
      ? { ...node, status: "stopped", error: "Stopped by user" } : node),
  };
}

export function Providers({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>("zh-TW");
  const [experiments, setExperiments] = useState<Experiment[]>(DEMO_EXPERIMENTS);
  const [apiKeys, setApiKeys] = useState<Partial<Record<ProviderId, string>>>({});
  const [requestTraces, setRequestTraces] = useState<ExperimentTrace[]>([]);
  const recordTrace = useCallback((trace: ExperimentTrace) => {
    setRequestTraces((current) => [...current.slice(-199), trace]);
  }, []);
  const nextSequence = useRef(0);
  const factBases = useRef(new Map<string, { basis: FactBasis; facts: FactUnit[] }>());
  const beginExperiment = useCallback((draft: Experiment): Experiment => {
    const sequence = ++nextSequence.current;
    const settings = structuredClone(draft);
    const baseline = factBases.current.get(settings.source);
    const snapshot: Experiment = {
      ...settings, id: `live-${sequence}`, sequence, createdAt: new Date().toISOString(),
      propagationStatus: "running", facts: baseline?.facts ?? [], factBasis: baseline?.basis,
      factsExtracted: Boolean(baseline), analysisStatus: "pending",
      analysisError: undefined, analysisErrorStage: undefined, analysisDiagnostic: undefined, embeddingFailed: undefined,
      nodes: settings.nodes.map((node) => ({
        ...node, status: node.id === "source" ? "complete" : "queued",
        output: node.id === "source" ? settings.source : undefined,
        received: [], error: undefined, analysis: undefined, similarities: undefined, sourceSimilarity: undefined,
      })),
    };
    setExperiments((current) => [snapshot, ...current]);
    return snapshot;
  }, []);
  const recordExperiment = useCallback((result: Experiment) => {
    if (result.mode === "live" && result.factsExtracted && result.factBasis && !factBases.current.has(result.source)) {
      factBases.current.set(result.source, { basis: result.factBasis, facts: result.facts });
    }
    setExperiments((current) => current.map((saved) => saved.id === result.id && saved.mode === "live" ? {
      ...saved,
      propagationStatus: result.propagationStatus,
      analysisStatus: result.analysisStatus,
      analysisError: result.analysisError,
      analysisErrorStage: result.analysisErrorStage,
      analysisDiagnostic: result.analysisDiagnostic,
      factsExtracted: result.factsExtracted,
      factBasis: result.factBasis,
      embeddingFailed: result.embeddingFailed,
      facts: result.facts,
      nodes: saved.nodes.map((node, index) => {
        const update = result.nodes[index];
        if (!update || node.id !== update.id) return node;
        const { status, output, received, error, analysis, similarities, sourceSimilarity } = update;
        return { ...node, status, output, received, error, analysis, similarities, sourceSimilarity };
      }),
    } : saved));
  }, []);
  const stopExperiment = useCallback((id: string) => {
    setExperiments((current) => current.map((saved) => saved.id === id ? stoppedExperiment(saved) : saved));
  }, []);
  const value = useMemo<AppContextValue>(() => ({
    locale,
    setLocale,
    experiments,
    beginExperiment,
    recordExperiment,
    stopExperiment,
    apiKeys,
    requestTraces,
    recordTrace,
    setApiKey: (provider, key) => setApiKeys((current) => ({ ...current, [provider]: key })),
  }), [locale, experiments, apiKeys, beginExperiment, recordExperiment, stopExperiment, requestTraces, recordTrace]);
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used within Providers");
  return value;
}
