"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Copy, KeyRound, PanelLeftClose, PanelRightClose, Play, Shuffle, Square, Users } from "lucide-react";
import { stoppedExperiment, useApp } from "@/components/providers";
import { Badge, Button, Card, Input, Select, Textarea } from "@/components/ui";
import { FlowCanvas } from "@/components/flow-canvas";
import { Results } from "@/components/results";
import { DEFAULT_GENERATION, LIMITS, PROVIDERS, ROLES, cloneRole } from "@/lib/config";
import { generateDag } from "@/lib/dag";
import { addSimilarities } from "@/lib/embedding";
import { runLlmAnalysis, runPropagation, validateProvider } from "@/lib/orchestrator";
import { GenerationRequestError } from "@/lib/generation-diagnostics";
import { rateFailure, requestScheduler, type RateWait } from "@/lib/rate-limit";
import { completeAnalysis, mergeAnalyses } from "@/lib/analysis";
import type { Experiment, ProviderId, RoleConfig, TopologySettings } from "@/lib/types";

import { analysisStatusLabel, cosineLabel, demoLabel, distortionNames, errorLabel, label, nodeLabel, progressLabel, retentionLabel, roleLabel, roleTypeLabel, statusNames, topologyNames } from "@/lib/labels";

const scenarios = [
  "市立圖書館因冷氣系統維修，原訂本週六下午兩點的媒體識讀講座改到週日下午兩點，地點仍在三樓演講廳。已報名者資格保留；若工程延誤，時間可能再調整，請以圖書館官網公告為準。",
  "校方表示，明天戶外運動會照常舉行，但氣象預報有短暫陣雨機率。上午七點會再次評估，若改期將透過校網與班級群組通知。",
  "社區中心預計下月試辦週末共享冰箱，第一階段只收未開封且在保存期限內的常溫食品；確切開始日期仍待志工排班確認。",
];

function createLive(): Experiment {
  const topology: TopologySettings = { type: "chain", agentCount: 4, treeDepth: 2, branchFactor: 2 };
  const dag = generateDag(topology);
  return { id: `live-${Date.now()}`, name: "Live experiment", mode: "live", prerecorded: false, createdAt: new Date().toISOString(), source: scenarios[0], provider: "groq", model: PROVIDERS.groq.models[0], topology, generation: { ...DEFAULT_GENERATION }, nodes: dag.nodes, edges: dag.edges, facts: [], analysisStatus: "pending" };
}

function cloneExperiment(experiment: Experiment): Experiment {
  return { ...experiment, topology: { ...experiment.topology }, generation: { ...experiment.generation }, facts: experiment.facts.map((f) => ({ ...f })), nodes: experiment.nodes.map((n) => ({ ...n, role: { ...n.role }, received: n.received.map((r) => ({ ...r })), similarities: n.similarities?.map((s) => ({ ...s })), analysis: n.analysis ? { ...n.analysis, facts: n.analysis.facts.map((f) => ({ ...f })), distortions: n.analysis.distortions.map((d) => ({ ...d })) } : undefined })), edges: experiment.edges.map((e) => ({ ...e })) };
}

function SimulatorContent() {
  const query = useSearchParams();
  const { locale, experiments, beginExperiment, recordExperiment, stopExperiment, apiKeys, setApiKey, requestTraces, recordTrace } = useApp();
  const zh = locale === "zh-TW";
  const demos = useMemo(() => experiments.filter((item) => item.mode === "demo"), [experiments]);
  const initialMode = query.get("mode") === "demo" ? "demo" : "live";
  const [mode, setMode] = useState<"live" | "demo">(initialMode);
  const [experiment, setExperiment] = useState<Experiment>(() => initialMode === "demo" && demos[0] ? cloneExperiment(demos[0]) : createLive());
  const [selectedId, setSelectedId] = useState("agent-1");
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("Ready");
  const [keyOpen, setKeyOpen] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [keyStatus, setKeyStatus] = useState<"idle" | "checking" | "invalid">("idle");
  const [error, setError] = useState("");
  const [keyToast, setKeyToast] = useState(false);
  const [retryTarget, setRetryTarget] = useState<Experiment | null>(null);
  const [resumeTarget, setResumeTarget] = useState<Experiment | null>(null);
  const [rateWait, setRateWait] = useState<RateWait | null>(null);
  const [copyStatus, setCopyStatus] = useState<"copied" | "select" | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const controllerRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const activeExperimentRef = useRef<string | null>(null);

  useEffect(() => () => {
    runIdRef.current += 1;
    controllerRef.current?.abort();
    if (activeExperimentRef.current) stopExperiment(activeExperimentRef.current);
    activeExperimentRef.current = null;
  }, [stopExperiment]);

  useEffect(() => {
    if (!keyToast) return;
    const timer = window.setTimeout(() => setKeyToast(false), 4500);
    return () => window.clearTimeout(timer);
  }, [keyToast]);

  const recoverySettings = resumeTarget ?? retryTarget ?? experiment;
  const draftCooldown = mode === "live" ? requestScheduler.cooldown(experiment.provider, experiment.model, clock) : null;
  const recoveryCooldown = mode === "live" ? requestScheduler.cooldown(recoverySettings.provider, recoverySettings.model, clock) : null;
  const cooldown = recoveryCooldown ?? draftCooldown;
  const cooldownUntil = Math.max(recoveryCooldown?.until ?? 0, draftCooldown?.until ?? 0);
  useEffect(() => {
    if (!cooldownUntil) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);
  const cooldownSeconds = cooldown ? Math.ceil((cooldown.until - clock) / 1000) : 0;
  const phaseLabels = {
    retell: zh ? "轉述" : "Retelling", facts: zh ? "事實擷取" : "Fact extraction",
    analyze: zh ? "節點分析" : "Node analysis", validate: zh ? "金鑰驗證" : "Key validation",
  };
  const traceEvents = requestTraces.filter((event) => event.experimentId === experiment.id ||
    (!event.experimentId && event.provider === experiment.provider && event.model === experiment.model));
  const traceSummary = JSON.stringify({ version: 1, events: traceEvents }, null, 2);
  const cooldownText = rateWait?.reason === "estimated_tokens"
    ? (zh ? `${phaseLabels[rateWait.stage]}的預估用量超過供應商目前餘額，${rateWait.seconds} 秒後繼續。`
      : `${phaseLabels[rateWait.stage]} exceeds the reported balance at its estimated size. Resuming in ${rateWait.seconds}s.`)
    : rateWait
    ? (zh ? `${phaseLabels[rateWait.stage]}遇到速率限制，${rateWait.seconds} 秒後自動繼續。`
      : `${phaseLabels[rateWait.stage]} rate limited. Resuming in ${rateWait.seconds}s.`)
    : !running && cooldown ? (zh ? `${cooldown.quota ? "供應商額度耗盡，可於" : cooldown.estimated ? "預估用量超過供應商目前餘額，" : "供應商冷卻中，"}${cooldownSeconds} 秒後手動重試。`
      : `${cooldown.quota ? "Provider quota exhausted" : cooldown.estimated ? "Estimated usage exceeds the reported balance" : "Provider cooldown"}. Manual retry in ${cooldownSeconds}s.`) : "";
  const selected = experiment.nodes.find((node) => node.id === selectedId);
  const missingAnalysis = selected?.status === "complete" ? analysisStatusLabel(locale, experiment.analysisStatus) : (zh ? "等待轉述" : "Awaiting retelling");
  const updateExperiment = (patch: Partial<Experiment>) => setExperiment((current) => ({ ...current, ...patch }));
  const updateTopology = (patch: Partial<TopologySettings>) => {
    const topology = { ...experiment.topology, ...patch };
    const dag = generateDag(topology);
    const roles = experiment.nodes.filter((node) => node.id !== "source").map((node) => node.role);
    const nodes = dag.nodes.map((node, index) => node.id === "source" ? node : { ...node, role: { ...(roles[index - 1] || cloneRole()) } });
    setRetryTarget(null); setResumeTarget(null);
    updateExperiment({ topology, nodes, edges: dag.edges, facts: [], factBasis: undefined, factsExtracted: false, propagationStatus: undefined,
      analysisStatus: "pending", analysisError: undefined, analysisErrorStage: undefined, analysisDiagnostic: undefined, embeddingFailed: undefined });
  };
  const updateNodeRole = (id: string, role: RoleConfig) => updateExperiment({ nodes: experiment.nodes.map((node) => node.id === id ? { ...node, role: { ...role } } : node) });
  const applyRole = (role: RoleConfig) => updateExperiment({ nodes: experiment.nodes.map((node) => node.id === "source" ? node : { ...node, role: { ...role } }) });
  const randomRoles = () => updateExperiment({ nodes: experiment.nodes.map((node) => node.id === "source" ? node : { ...node, role: { ...ROLES[Math.floor(Math.random() * ROLES.length)] } }) });
  const chooseDemo = (id: string) => { const demo = demos.find((item) => item.id === id); if (demo) { setExperiment(cloneExperiment(demo)); setSelectedId("agent-1"); } };
  const switchMode = (next: "live" | "demo") => {
    setRetryTarget(null); setResumeTarget(null); setRateWait(null);
    setMode(next);
    setExperiment(next === "demo" && demos[0] ? cloneExperiment(demos[0]) : createLive());
    setSelectedId("agent-1");
    setProgress(next === "demo" ? "Pre-recorded data loaded" : "Ready");
    setError("");
  };
  const copyDemoSettingsToLive = () => {
    const dag = generateDag(experiment.topology);
    const sourceRoles = experiment.nodes.filter((node) => node.id !== "source").map((node) => node.role);
    const next = createLive();
    next.source = experiment.source;
    next.topology = { ...experiment.topology };
    next.generation = { ...experiment.generation };
    next.nodes = dag.nodes.map((node, index) => node.id === "source" ? node : { ...node, role: { ...(sourceRoles[index - 1] || ROLES[0]) } });
    next.edges = dag.edges;
    setMode("live"); setExperiment(next); setSelectedId("agent-1"); setProgress("Demo settings copied; choose a provider and key.");
  };

  async function verifyKey() {
    const key = keyDraft.trim();
    if (!key || keyStatus === "checking") return;
    setKeyToast(false); setKeyStatus("checking"); setError("");
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      await validateProvider(experiment.provider, experiment.model, key, controller.signal, setRateWait, recordTrace);
      if (controller.signal.aborted) return;
      setApiKey(experiment.provider, key);
      setKeyDraft(""); setKeyStatus("idle"); setKeyOpen(false); setKeyToast(true);
    } catch (e) {
      if (controller.signal.aborted) return;
      setKeyStatus("invalid"); setError(e instanceof Error ? e.message : "Validation failed");
    } finally { if (!controller.signal.aborted) { setRateWait(null); setClock(Date.now()); } }
  }

  async function replayDemo() {
    const thisRun = ++runIdRef.current;
    setRunning(true); setError("");
    const complete = cloneExperiment(experiment);
    setExperiment({ ...complete, nodes: complete.nodes.map((node) => node.id === "source" ? node : { ...node, status: "queued" }) });
    const ordered = complete.nodes.filter((node) => node.id !== "source").sort((a, b) => a.depth - b.depth);
    for (const node of ordered) {
      if (runIdRef.current !== thisRun) return;
      setProgress(`Replaying ${node.label}…`);
      setExperiment((current) => ({ ...current, nodes: current.nodes.map((item) => item.id === node.id ? { ...item, status: "running" } : item) }));
      await new Promise((resolve) => window.setTimeout(resolve, 320));
      if (runIdRef.current !== thisRun) return;
      setExperiment((current) => ({ ...current, nodes: current.nodes.map((item) => item.id === node.id ? { ...item, status: "complete" } : item) }));
    }
    setRunning(false); setProgress("Replay complete");
  }

  async function startLive(resume?: Experiment) {
    const draft = resume ?? experiment;
    if (running || keyStatus === "checking" || requestScheduler.cooldown(draft.provider, draft.model)) return;
    const apiKey = apiKeys[draft.provider];
    if (!apiKey) { setKeyDraft(""); setKeyStatus("idle"); setKeyOpen(true); return; }
    if (!draft.source.trim()) { setError("Source required."); return; }
    const controller = new AbortController(); controllerRef.current = controller;
    const thisRun = ++runIdRef.current;
    setRunning(true); setError("");
    setRetryTarget(null); setResumeTarget(null); setRateWait(null);
    const base = resume ? { ...resume, propagationStatus: "running" as const } : beginExperiment(draft);
    activeExperimentRef.current = base.id;
    let latest = base;
    const active = () => runIdRef.current === thisRun && !controller.signal.aborted;
    const updateProgress = (message: string) => { if (active()) setProgress(message); };
    setExperiment(base);
    if (resume) recordExperiment(base);
    try {
      const nodes = await runPropagation(base, {
        apiKey, signal: controller.signal, onProgress: updateProgress,
        onTrace: (event) => recordTrace({ ...event, experimentId: base.id }),
        onWait: (wait) => { if (active()) setRateWait(wait); },
        onNodes: (updated) => {
          if (!active()) return;
          latest = { ...base, nodes: updated };
          setExperiment(latest);
          recordExperiment(latest);
        },
      }, Boolean(resume));
      if (!active()) return;
      const propagated: Experiment = { ...base, nodes, propagationStatus: "settled" };
      setExperiment(propagated);
      recordExperiment(propagated);
      if (!nodes.some((node) => node.id !== "source" && node.status === "complete")) {
        setProgress("No retellings completed.");
        return;
      }
      await analyzeRun(propagated, apiKey, controller.signal, active, true);
    } catch (e) {
      if (active()) {
        setError(e instanceof Error ? e.message : "Run failed");
        if (e instanceof GenerationRequestError && rateFailure(e.diagnostic)) {
          const paused: Experiment = { ...latest, propagationStatus: "paused" };
          setResumeTarget(paused);
          setExperiment(paused);
          recordExperiment(paused);
          setProgress("Propagation paused. Retellings preserved.");
        } else {
          setExperiment(stoppedExperiment(latest));
          stopExperiment(base.id);
        }
      }
    } finally {
      if (runIdRef.current === thisRun) {
        activeExperimentRef.current = null;
        setRunning(false); setRateWait(null); setClock(Date.now());
      }
    }
  }

  async function analyzeRun(base: Experiment, apiKey: string, signal: AbortSignal, active: () => boolean, computeSimilarities: boolean) {
    let result: Experiment = { ...base, analysisStatus: "running", analysisError: undefined, analysisErrorStage: undefined, analysisDiagnostic: undefined };
    setExperiment(result);
    recordExperiment(result);
    const onProgress = (message: string) => { if (active()) setProgress(message); };
    try {
      const analyses = await runLlmAnalysis(base, result.nodes, {
        apiKey, signal, onProgress, onTrace: (event) => recordTrace({ ...event, experimentId: base.id }),
        onWait: (wait) => { if (active()) setRateWait(wait); },
        onAnalyses: (validated) => {
          if (!active()) return;
          result = mergeAnalyses(result, validated);
          setExperiment(result);
          recordExperiment(result);
        },
        onFacts: (facts) => {
          result = { ...result, facts, factsExtracted: true, factBasis: base.factBasis ?? {
            id: base.id, provider: base.provider, model: base.model,
          } };
          if (active()) {
            setExperiment(result);
            recordExperiment(result);
          }
        },
      });
      result = completeAnalysis(result, analyses);
    } catch (cause) {
      result = { ...result, analysisStatus: "failed", analysisErrorStage: result.factsExtracted ? "analyze" : "facts",
        analysisDiagnostic: cause instanceof GenerationRequestError ? cause.diagnostic : undefined,
        analysisError: cause instanceof Error ? cause.message : "The model request failed. Check the selected model, key, and provider quota." };
    }
    if (!active()) return;
    setExperiment(result);
    recordExperiment(result);
    if (result.analysisStatus === "failed") setRetryTarget(result);
    if (computeSimilarities) {
      try { result = { ...result, nodes: await addSimilarities(result.nodes, result.source, onProgress) }; }
      catch { result = { ...result, embeddingFailed: true }; }
    }
    if (!active()) return;
    setExperiment(result);
    recordExperiment(result);
    setRetryTarget(result.analysisStatus === "failed" ? result : null);
    const partial = result.nodes.some((node) => node.id !== "source" && node.status !== "complete");
    setProgress(result.analysisStatus === "failed" ? "Analysis failed. Retellings preserved."
      : partial ? "Partially complete and saved for this session." : "Complete and saved for this session");
  }

  async function retryAnalysis() {
    if (!retryTarget || running || requestScheduler.cooldown(retryTarget.provider, retryTarget.model)) return;
    const key = apiKeys[retryTarget.provider];
    if (!key) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    const thisRun = ++runIdRef.current;
    activeExperimentRef.current = retryTarget.id;
    const active = () => runIdRef.current === thisRun && !controller.signal.aborted;
    setRunning(true); setError("");
    try { await analyzeRun(retryTarget, key, controller.signal, active, !retryTarget.embeddingFailed && retryTarget.nodes.some((node) => node.id !== "source" && node.status === "complete" && !node.similarities)); }
    finally {
      if (active()) {
        activeExperimentRef.current = null;
        setRunning(false); setRateWait(null); setClock(Date.now());
      }
    }
  }

  function stop() {
    runIdRef.current += 1; controllerRef.current?.abort(); setRunning(false); setRateWait(null); setClock(Date.now());
    if (mode === "live" && activeExperimentRef.current) {
      const stopped = stoppedExperiment(experiment);
      if (experiment.propagationStatus === "running") setResumeTarget(stopped);
      if (experiment.analysisStatus === "running") setRetryTarget(stopped);
    }
    if (activeExperimentRef.current) stopExperiment(activeExperimentRef.current);
    activeExperimentRef.current = null;
    setExperiment(stoppedExperiment);
    setProgress("Stopped; in-flight requests may still be billed. Late results are ignored.");
  }

  return <main className="workspace-page">
    <Card className="toolbar">
      <Button className={mode === "live" ? "" : "secondary"} disabled={running || keyStatus === "checking"} onClick={() => switchMode("live")}>LIVE</Button>
      <Button className={mode === "demo" ? "yellow" : "secondary"} disabled={running || keyStatus === "checking"} onClick={() => switchMode("demo")}>DEMO</Button>
      <Button className="secondary" onClick={() => setLeftOpen((v) => !v)} aria-label={zh ? "切換設定面板" : "Toggle settings"} aria-expanded={leftOpen}><PanelLeftClose size={17} /></Button>
      <Button className="secondary" onClick={() => setRightOpen((v) => !v)} aria-label={zh ? "切換詳情面板" : "Toggle details"} aria-expanded={rightOpen}><PanelRightClose size={17} /></Button>
      <span className="toolbar-status" role="status">{progressLabel(locale, progress)}{cooldownText && <span> · {cooldownText}</span>}</span><span className="spacer" />
      {mode === "demo" && <Button className="secondary" disabled={running} onClick={copyDemoSettingsToLive}><Copy size={16} /> {zh ? "複製設定至 Live" : "Copy settings to Live"}</Button>}
      {mode === "live" && <Button className="secondary" disabled={running} onClick={() => { setKeyDraft(""); setKeyStatus("idle"); setKeyOpen(true); }}><KeyRound size={17} /> {apiKeys[experiment.provider] ? (zh ? "金鑰已存於記憶體" : "Key in memory") : (zh ? "設定金鑰" : "Set key")}</Button>}
      {!running && resumeTarget && <Button className="secondary" disabled={Boolean(recoveryCooldown)} onClick={() => startLive(resumeTarget)}>{zh ? "繼續傳播" : "Resume propagation"}</Button>}
      {!running ? <Button disabled={mode === "live" && (Boolean(draftCooldown) || keyStatus === "checking")} onClick={mode === "demo" ? replayDemo : () => startLive()}><Play size={17} /> {experiment.nodes.some((n) => n.status === "complete" && n.id !== "source") && mode === "live" ? (zh ? "重新執行" : "Run again") : (zh ? "開始" : "Start")}</Button> : <Button className="danger" onClick={stop}><Square size={16} /> {zh ? "停止" : "Stop"}</Button>}
    </Card>
    {error && !keyOpen && <div className="warning" role="alert">{errorLabel(locale, error)}</div>}
    {keyToast && <div className="key-toast brutal-card sage" role="status">{zh ? "驗證成功，金鑰已暫存於記憶體。" : "Validated and held in memory."}</div>}
    <div className={`workspace ${leftOpen ? "" : "left-closed"} ${rightOpen ? "" : "right-closed"}`}>
      <Card className={`panel ${leftOpen ? "" : "closed"}`}>
        <h2>{mode === "demo" ? (zh ? "預錄實驗" : "Pre-recorded experiment") : (zh ? "實驗設定" : "Experiment settings")}</h2>
        {experiment.topology.type === "network" && <p className="help">{zh ? "固定 6 個角色。多條路徑分流後合流，合流節點等待所有直接上游。" : "Fixed at 6 agents. Merge nodes wait for all direct parents."}</p>}
        {mode === "demo" ? <>
          <div className="warning">{zh ? "預錄資料：不會呼叫即時模型。" : "PRE-RECORDED: no live model call."}</div>
          <div className="form-row"><label>{zh ? "選擇資料" : "Dataset"}</label><Select aria-label={zh ? "選擇資料" : "Dataset"} disabled={running} value={experiment.id} onChange={(e) => chooseDemo(e.target.value)}>{demos.map((demo) => <option key={demo.id} value={demo.id}>{demoLabel(locale, demo)}</option>)}</Select></div>
          <p className="help">{zh ? "轉述生成於 Codex 開發工作階段，評分依照原文逐項核對。" : "Retellings were generated during Codex development and reviewed against the source."}</p>
        </> : <>
          <h3>{zh ? "模型選擇" : "Model selection"}</h3>
          <div className="form-row"><label>{zh ? "供應商" : "Provider"}</label><Select value={experiment.provider} disabled={running} onChange={(e) => { const provider = e.target.value as ProviderId; updateExperiment({ provider, model: PROVIDERS[provider].models[0] }); setKeyStatus("idle"); }}>{Object.entries(PROVIDERS).map(([id, p]) => <option value={id} key={id}>{p.label}</option>)}</Select></div>
          <div className="form-row"><label>{zh ? "模型" : "Model"}</label><Select value={experiment.model} disabled={running} onChange={(e) => updateExperiment({ model: e.target.value })}>{PROVIDERS[experiment.provider].models.map((model) => <option key={model}>{model}</option>)}</Select></div>
          <p className="help">{zh ? "訊息與金鑰會經 HTTPS 傳到所選供應商。請勿輸入敏感資訊。" : "Messages and the key are sent over HTTPS to the selected provider. Do not enter sensitive data."}</p>
          <h3>{zh ? "訊息" : "Message"}</h3>
          <div className="form-row"><label>{zh ? "內建情境" : "Built-in scenario"}</label><Select disabled={running} onChange={(e) => updateExperiment({ source: scenarios[Number(e.target.value)] })}>{scenarios.map((_, i) => <option value={i} key={i}>{zh ? `情境 ${i + 1}` : `Scenario ${i + 1}`}</option>)}</Select></div>
          <div className="form-row"><label>{zh ? `原始訊息 (${experiment.source.length}/${LIMITS.maxSourceLength})` : `Source (${experiment.source.length}/${LIMITS.maxSourceLength})`}</label><Textarea aria-label={zh ? "原始訊息" : "Source message"} maxLength={LIMITS.maxSourceLength} value={experiment.source} disabled={running} onChange={(e) => updateExperiment({ source: e.target.value })} /></div>
          <h3>{zh ? "拓撲" : "Topology"}</h3>
          <div className="form-row"><label>{zh ? "結構" : "Structure"}</label><Select aria-label={zh ? "結構" : "Structure"} value={experiment.topology.type} disabled={running} onChange={(e) => updateTopology({ type: e.target.value as TopologySettings["type"] })}>{Object.entries(topologyNames).map(([id, names]) => <option key={id} value={id}>{label(locale, names)}</option>)}</Select></div>
          {(experiment.topology.type === "chain" || experiment.topology.type === "broadcast") && <div className="form-row"><label>{zh ? "角色數" : "Agents"} · {experiment.topology.agentCount}</label><Input disabled={running} type="range" min={1} max={LIMITS.maxAgents} value={experiment.topology.agentCount} onChange={(e) => updateTopology({ agentCount: Number(e.target.value) })} /></div>}
          {experiment.topology.type === "tree" && <><div className="form-row"><label>{zh ? "深度" : "Depth"} · {experiment.topology.treeDepth}</label><Input disabled={running} type="range" min={1} max={3} value={experiment.topology.treeDepth} onChange={(e) => updateTopology({ treeDepth: Number(e.target.value) })} /></div><div className="form-row"><label>{zh ? "分支數" : "Branches"} · {experiment.topology.branchFactor}</label><Select disabled={running} value={experiment.topology.branchFactor} onChange={(e) => updateTopology({ branchFactor: Number(e.target.value) })}><option value={2}>2</option><option value={3}>3 ({zh ? "最多 12 個角色" : "12-agent cap"})</option></Select></div></>}
          <h3>{zh ? "角色" : "Roles"}</h3>
          <div className="inline"><Button className="secondary" disabled={running} onClick={randomRoles}><Shuffle size={15} /> {zh ? "隨機" : "Random"}</Button><Button className="secondary" disabled={running} onClick={() => applyRole(ROLES[0])}><Users size={15} /> {zh ? "統一" : "Uniform"}</Button></div>
          <p className="help">{zh ? "點擊畫布節點可個別設定。" : "Click a canvas node to configure it."}</p>
        </>}
      </Card>
      <Card className="canvas">
        <Badge className="canvas-label">{label(locale, topologyNames[experiment.topology.type])} · {experiment.nodes.length - 1} {zh ? "個角色" : "agents"}</Badge>
        <details className="canvas-legend">
          <summary>{zh ? "角色配色" : "Role colors"}</summary>
          <ul>
            <li><span data-node-role="source" aria-hidden="true" />{zh ? "原始訊息" : "Original message"}</li>
            {ROLES.map(({ id }) => <li key={id}><span data-node-role={id} aria-hidden="true" />{roleTypeLabel(locale, id)}</li>)}
            <li><span data-node-role="custom" aria-hidden="true" />{roleTypeLabel(locale, "custom")}</li>
          </ul>
        </details>
        <FlowCanvas key={`${experiment.topology.type}:${experiment.edges.map(({ id }) => id).join(",")}`}
          nodes={experiment.nodes} edges={experiment.edges} selectedId={selectedId}
          onSelect={(id) => { setSelectedId(id); setRightOpen(true); }} />
      </Card>
      <Card className={`panel ${rightOpen ? "" : "closed"}`}>
        <h2>{zh ? "節點詳情" : "Node details"}</h2>
        <p className="help">{zh ? "在畫布點選節點，或按 Tab 移至節點後按 Enter。" : "Click a node, or focus it with Tab and press Enter."}</p>
        {!selected ? <p className="muted">{zh ? "選擇一個節點" : "Select a node"}</p> : <>
          <div className="inline"><Badge>{nodeLabel(locale, selected.id)}</Badge><Badge className="sage">{label(locale, statusNames[selected.status])}</Badge></div>
          {selected.id !== "source" && mode === "live" && !running && <>
            <h3>{zh ? "角色設定" : "Role"}</h3>
            <div className="form-row"><Select aria-label={zh ? "個別角色" : "Individual role"} value={selected.role.id} onChange={(e) => { const id = e.target.value; if (id === "custom") updateNodeRole(selected.id, { id: "custom", name: "自訂", behavior: "", customBehavior: "" }); else updateNodeRole(selected.id, { ...ROLES.find((r) => r.id === id)! }); }}>{ROLES.map((role) => <option key={role.id} value={role.id}>{roleLabel(locale, role)}</option>)}<option value="custom">{zh ? "自訂" : "Custom"}</option></Select></div>
            {selected.role.id === "custom" && <><div className="form-row"><label>{zh ? "名稱" : "Name"}</label><Input maxLength={LIMITS.maxRoleNameLength} value={selected.role.customName || ""} onChange={(e) => updateNodeRole(selected.id, { ...selected.role, customName: e.target.value })} /></div><div className="form-row"><label>{zh ? "行為描述" : "Behavior"}</label><Textarea maxLength={LIMITS.maxRoleBehaviorLength} value={selected.role.customBehavior || ""} onChange={(e) => updateNodeRole(selected.id, { ...selected.role, customBehavior: e.target.value })} /></div></>}
            <p className="help">{zh ? "此設定只套用至目前選取的角色，下次執行時生效。" : "Applies to this selected agent on the next run."}</p>
          </>}
          <h3>{zh ? "收到的直接上游訊息" : "Direct upstream messages"}</h3>
          {selected.id === "source" ? <div className="detail-block">{experiment.source}</div> : selected.received.length ? selected.received.map((item) => <div className="detail-block" key={item.parentId}><strong>{nodeLabel(locale, item.parentId)}</strong>{item.text}</div>) : <p className="muted">N/A</p>}
          {selected.id !== "source" && <><h3>{zh ? "轉述" : "Retelling"}</h3><div className="detail-block">{selected.output || (selected.error ? errorLabel(locale, selected.error) : "N/A")}</div>
            <h3>{zh ? "與各直接父節點的相似度" : "Similarity to each parent"}</h3>{selected.similarities?.length ? selected.similarities.map((item) => <div className="detail-block" key={item.parentId}><strong>{nodeLabel(locale, item.parentId)}</strong>{cosineLabel(item.value)}</div>) : <p className="muted">N/A</p>}
            <div className="detail-block"><strong>{zh ? "與來源的相似度" : "Source cosine"}</strong>{cosineLabel(selected.sourceSimilarity)}</div>
            <h3>{zh ? "原始事實保留" : "Source-fact retention"}</h3><div className="detail-block">{!selected.analysis ? missingAnalysis : selected.analysis.retentionRate == null ? "N/A" : `${retentionLabel(locale, selected.analysis.retentionRate)} (${selected.analysis.facts.filter((f) => f.status === "retained").length}/${experiment.facts.length})`}</div>
            {selected.analysis?.facts.map((fact) => <div className="detail-block evidence-card" key={fact.id}>
              <strong>{label(locale, statusNames[fact.status])}</strong>
              <dl>
                <dt>{zh ? "原始事實" : "Original fact"}</dt><dd>{experiment.facts.find((unit) => unit.id === fact.id)?.text ?? fact.id}</dd>
                <dt>{zh ? "轉述證據" : "Retelling evidence"}</dt><dd>{fact.evidence || (zh ? "轉述未提及" : "Absent from retelling")}</dd>
              </dl>
              <p className="muted">{fact.reason}</p>
            </div>)}
            <h3>{zh ? "失真解釋（可重疊）" : "Distortions (non-exclusive)"}</h3>
            {selected.analysis?.distortions.length ? selected.analysis.distortions.map((item, i) => <div className="detail-block evidence-card" key={`${item.type}-${i}`}>
              <strong>{label(locale, distortionNames[item.type])}</strong>
              <dl>
                <dt>{zh ? "原文證據" : "Original-text evidence"}</dt><dd>{item.sourceEvidence || (zh ? "原文無此資訊" : "Absent from original")}</dd>
                <dt>{zh ? "轉述證據" : "Retelling evidence"}</dt><dd>{item.outputEvidence || (zh ? "轉述未提及" : "Absent from retelling")}</dd>
              </dl>
              <p className="muted">{item.reason}</p>
            </div>) : <p className="muted">{selected.analysis ? (zh ? "未標示失真" : "No labeled distortion") : missingAnalysis}</p>}
          </>}
        </>}
      </Card>
    </div>
    <Results experiment={experiment} onRetry={mode === "live" && retryTarget && !running ? retryAnalysis : undefined} retryDisabled={Boolean(recoveryCooldown)} />
    {mode === "live" && traceEvents.length > 0 && <Card>
      <details onToggle={() => setCopyStatus(null)}>
        <summary>{zh ? "API 請求診斷" : "API request diagnostics"}</summary>
        <p className="help">{zh ? "此分頁最多保留最近 200 筆事件。預估 token 與供應商回報用量分列，未回報欄位留空。"
          : "This tab keeps the latest 200 events. Estimates and provider-reported usage are listed separately. Unreported fields are omitted."}</p>
        <Button className="secondary" onClick={async () => {
          try { await navigator.clipboard.writeText(traceSummary); setCopyStatus("copied"); }
          catch { setCopyStatus("select"); }
        }}>{zh ? "複製診斷摘要" : "Copy diagnostic summary"}</Button>
        {copyStatus && <p role="status">{copyStatus === "copied" ? (zh ? "已複製" : "Copied")
          : (zh ? "請選取下方文字並複製。" : "Select and copy the text below.")}</p>}
        <Textarea className="mt-2 font-mono text-xs" rows={6} readOnly aria-label={zh ? "診斷摘要" : "Diagnostic summary"} value={traceSummary} />
      </details>
    </Card>}
    {keyOpen && <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="key-title"><Card className="modal"><h2 id="key-title">{zh ? "設定 API Key" : "Set API Key"}</h2><p>{PROVIDERS[experiment.provider].label} · {experiment.model}</p><p className="help">{zh ? "金鑰只保存在此分頁的 React 記憶體，重新整理即清除；不會寫入 URL、Cookie 或瀏覽器儲存。驗證會產生一次最小模型請求。" : "The key stays only in this tab's React memory and clears on refresh. Validation makes one minimal model request."}</p><div className="form-row"><label htmlFor="key-value">{zh ? "API 金鑰" : "API Key"}</label><Input id="key-value" disabled={keyStatus === "checking"} type="password" autoComplete="off" value={keyDraft} onChange={(e) => { setKeyDraft(e.target.value); setKeyStatus("idle"); }} /></div><a href={PROVIDERS[experiment.provider].keyUrl} target="_blank" rel="noreferrer" className="help underline">{zh ? "前往官方金鑰頁面" : "Official key page"}</a>{rateWait?.stage === "validate" && <p role="status">{cooldownText}</p>}{keyStatus === "invalid" && <div className="warning" role="alert">{errorLabel(locale, error)}</div>}<div className="modal-actions"><Button className="secondary" onClick={() => { if (keyStatus === "checking") controllerRef.current?.abort(); setKeyOpen(false); setKeyDraft(""); setKeyStatus("idle"); setRateWait(null); setClock(Date.now()); setError(""); }}>{zh ? "關閉" : "Close"}</Button><Button disabled={keyStatus === "checking" || !keyDraft.trim()} onClick={verifyKey}>{keyStatus === "checking" ? (zh ? "驗證中…" : "Checking…") : (zh ? "驗證" : "Validate")}</Button></div></Card></div>}
  </main>;
}

export default function SimulatorPage() { return <Suspense><SimulatorContent /></Suspense>; }
