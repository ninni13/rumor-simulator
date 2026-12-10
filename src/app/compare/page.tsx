"use client";

import { useState } from "react";
import Link from "next/link";
import { useApp } from "@/components/providers";
import { Badge, Card, Select } from "@/components/ui";
import { Results } from "@/components/results";
import { experimentLabel, label, roleSummary, topologyNames } from "@/lib/labels";
import type { Experiment, Locale } from "@/lib/types";

function ExperimentColumn({ experiment, locale }: { experiment: Experiment; locale: Locale }) {
  const t = (zh: string, en: string) => label(locale, [zh, en]);
  const { topology, generation, factBasis, facts } = experiment;
  const basisLabel = factBasis && (experiment.prerecorded ? t("預錄共用事實清單", "Shared pre-recorded facts")
    : `Live #${factBasis.id.slice("live-".length)}`);
  return <Card className="experiment-column">
    <Badge className={experiment.prerecorded ? "yellow" : ""}>{experiment.prerecorded ? t("預錄", "Pre-recorded") : "Live"}</Badge>
    <h2>{experimentLabel(locale, experiment)}</h2>
    <table className="settings-table"><tbody>
      <tr><th scope="row">{t("供應商／模型", "Provider / model")}</th><td>{experiment.provider} · {experiment.model}</td></tr>
      <tr><th scope="row">{t("拓撲", "Topology")}</th><td>{label(locale, topologyNames[topology.type])}{topology.type === "tree" && ` · ${t("深度", "depth")} ${topology.treeDepth} · ${t("分支", "branches")} ${topology.branchFactor}`}</td></tr>
      <tr><th scope="row">{t("生成設定", "Generation")}</th><td>{t("溫度", "Temperature")} {generation.temperature} · {t("輸出上限", "Token cap")} {generation.maxOutputTokens} · {t("並行", "Concurrency")} {generation.concurrency}</td></tr>
      <tr><th scope="row">{t("角色", "Roles")}</th><td>{roleSummary(locale, experiment)}</td></tr>
      <tr><th scope="row">{t("事實基準", "Fact basis")}</th><td>{basisLabel ?? t("尚無已驗證基準", "No validated basis")}</td></tr>
      <tr><th scope="row">{t("事實擷取模型", "Fact extraction model")}</th><td>{factBasis
        ? experiment.prerecorded ? t("預錄校訂（無獨立擷取模型）", "Pre-recorded review (no separate extraction model)") : `${factBasis.provider} · ${factBasis.model}`
        : "N/A"}</td></tr>
      <tr><th scope="row">{t("保留率分母", "Retention denominator")}</th><td>{factBasis ? facts.length : "N/A"}</td></tr>
    </tbody></table>
    <h3>{t("原始訊息", "Original message")}</h3>
    <p className="detail-block message-text">{experiment.source}</p>
    {facts.length > 0 && <details className="detail-block">
      <summary>{t("查看原始事實清單", "View source facts")}</summary>
      <ol>{facts.map((fact) => <li key={fact.id} className="message-text">{fact.text}</li>)}</ol>
    </details>}
    <Results experiment={experiment} compact />
  </Card>;
}

function topologySignature(experiment: Experiment) {
  return JSON.stringify([experiment.topology.type, experiment.nodes.map(({ id, parentIds }) => [id, parentIds])]);
}

function roleSignature(experiment: Experiment) {
  return JSON.stringify(experiment.nodes.filter(({ id }) => id !== "source")
    .map(({ role }) => [role.id, role.behavior, role.customName, role.customBehavior]));
}

export default function ComparePage() {
  const { locale, experiments } = useApp();
  const t = (zh: string, en: string) => label(locale, [zh, en]);
  const [leftId, setLeftId] = useState<string>();
  const [rightId, setRightId] = useState<string>();
  const left = experiments.find((item) => item.id === leftId) ?? experiments[0];
  const right = experiments.find((item) => item.id === rightId && item.id !== left?.id)
    ?? experiments.find((item) => item.id !== left?.id);
  const sameBasis = left?.factBasis && right?.factBasis && left.factBasis.id === right.factBasis.id;
  const differentBases = left?.factBasis && right?.factBasis && !sameBasis;
  const differences = left && right ? [
    left.source !== right.source && t("原始訊息", "Original message"),
    (left.provider !== right.provider || left.model !== right.model) && t("供應商／模型", "Provider / model"),
    topologySignature(left) !== topologySignature(right) && t("拓撲或角色數", "Topology or agent count"),
    roleSignature(left) !== roleSignature(right) && t("角色配置", "Role assignments"),
    (Object.keys(left.generation) as (keyof Experiment["generation"])[]).some((key) => left.generation[key] !== right.generation[key]) && t("生成設定", "Generation settings"),
    left.prerecorded !== right.prerecorded && t("執行模式", "Run mode"),
  ].filter(Boolean) : [];
  return <main className="page">
    <h1 className="section-title">{t("實驗比較", "Experiment comparison")}</h1>
    <p className="muted">{t("Live 結果只保留在目前分頁。保留率依顯示的事實清單計算。單次實驗僅供觀察。", "Live results stay in this tab. Retention uses the displayed fact lists. Each run is an example.")}</p>
    {left && right ? <>
      <Card className="compare-controls">
        <label className="form-row">{t("實驗 A", "Experiment A")}<Select value={left.id} onChange={(e) => {
          setLeftId(e.target.value);
          setRightId(e.target.value === right.id ? left.id : right.id);
        }}>{experiments.map((item) => <option value={item.id} key={item.id}>{experimentLabel(locale, item)}</option>)}</Select></label>
        <label className="form-row">{t("實驗 B", "Experiment B")}<Select value={right.id} onChange={(e) => setRightId(e.target.value)}>{experiments.map((item) => <option disabled={item.id === left.id} value={item.id} key={item.id}>{experimentLabel(locale, item)}</option>)}</Select></label>
      </Card>
      {!!differences.length && <div className="warning" role="status">{t("兩組實驗的差異", "Conditions that differ")} · {differences.join(t("、", ", "))}</div>}
      {!sameBasis && <p className="warning" role="status">{differentBases
        ? t("兩組實驗的事實基準不同，保留率的差距不能直接歸因於角色、模型或拓撲。",
          "The fact bases differ. A retention-rate gap cannot be attributed directly to role, model, or topology.")
        : t("至少一組實驗尚無已驗證事實基準，無法直接比較保留率。",
          "At least one experiment lacks a validated fact basis, so retention rates cannot be compared directly.")}</p>}
      <div className="compare-grid"><ExperimentColumn experiment={left} locale={locale} /><ExperimentColumn experiment={right} locale={locale} /></div>
    </> : <Card className="warning"><p>{t("至少需要兩組實驗。", "At least two experiments are required.")}</p><Link className="brutal-button" href="/simulator">{t("前往模擬", "Open simulator")}</Link></Card>}
  </main>;
}
