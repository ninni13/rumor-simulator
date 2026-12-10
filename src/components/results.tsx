"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { analysisStatusLabel, cosineLabel, distortionNames, nodeLabel, propagationLabel, retentionLabel, errorLabel, label, statusNames } from "@/lib/labels";
import { getStatistics } from "@/lib/stats";
import type { DistortionType, Experiment } from "@/lib/types";
import { useApp } from "./providers";
import { Button } from "./ui";

export function Results({ experiment, compact = false, onRetry, retryDisabled = false }: { experiment: Experiment; compact?: boolean; onRetry?: () => void; retryDisabled?: boolean }) {
  const { locale } = useApp();
  const t = (zh: string, en: string) => label(locale, [zh, en]);
  const stats = getStatistics(experiment);
  const diagnostic = experiment.analysisDiagnostic;
  const depth = (value: number) => t(`深度 ${value}`, `Depth ${value}`);
  const cosine = t("連線相似度（cosine）", "Edge cosine similarity");
  const retention = t("節點事實保留率", "Node fact retention");
  const distortionData = (Object.keys(distortionNames) as DistortionType[]).map((type) => ({
    name: label(locale, distortionNames[type]), count: stats.distortionCounts[type],
  }));
  return <section className={compact ? "" : "results brutal-card"}>
    {!compact && <h2 className="section-title">{t("傳播分析", "Propagation analysis")}</h2>}
    <div className="stats-grid">
      <div className="stat"><span>{t("角色", "Agents")}</span><b>{stats.agents}</b></div>
      <div className="stat"><span>{t("轉述完成", "Retellings complete")}</span><b>{stats.complete}/{stats.agents}</b>{experiment.mode === "live" && <small>{propagationLabel(locale, experiment)}</small>}</div>
      <div className="stat"><span>{t("末端", "Terminals")}</span><b>{stats.terminals.length}</b></div>
      <div className="stat"><span>{t("事實與失真", "Facts and distortion")}</span><b aria-live="polite">{analysisStatusLabel(locale, experiment.analysisStatus)}</b></div>
    </div>
    {stats.failed > 0 && <div className="warning">
      <strong>{t("失敗或受阻的角色", "Failed or blocked agents")}</strong>
      <ul>{experiment.nodes.filter((node) => node.status === "failed" || node.status === "blocked").map((node) =>
        <li key={node.id}>{nodeLabel(locale, node.id)} · {label(locale, statusNames[node.status])}{node.error && ` · ${errorLabel(locale, node.error)}`}</li>
      )}</ul>
    </div>}
    {experiment.analysisError && <div className="warning" role="alert">
      <p>{experiment.analysisErrorStage === "facts" ? t("事實擷取失敗。", "Fact extraction failed.") : t("節點分析失敗。", "Node analysis failed.")} {errorLabel(locale, experiment.analysisError)}</p>
      {diagnostic && <p className="message-text">
        {diagnostic.provider} · <code>{diagnostic.stage}/{diagnostic.code}</code>
        {diagnostic.providerStatus && ` · HTTP ${diagnostic.providerStatus}`}
        {diagnostic.providerCode && ` · ${diagnostic.providerCode}`}
        {diagnostic.requestId && ` · Request ID ${diagnostic.requestId}`}
        {diagnostic.attempt && ` · ${t("嘗試", "Attempt")} ${diagnostic.attempt}`}
      </p>}
      <p>{t("已保留完成的轉述、可用的語意相似度與已驗證的分析。", "Completed retellings, available similarities, and validated analyses were preserved.")}</p>
    </div>}
    {onRetry && <Button className="secondary" disabled={retryDisabled} onClick={onRetry}>{t("重試分析", "Retry analysis")}</Button>}
    {experiment.embeddingFailed && <div className="warning">{errorLabel(locale, "The semantic similarity model is unavailable.")}</div>}
    <div className={compact ? "" : "result-grid"}>
      <div>
        <h3>{t("各深度趨勢", "Trends by depth")}</h3>
        <p className="help">{t("Cosine 範圍為 −1 至 1。每條直接上游連線計一次，依接收節點深度分組。保留率每個節點計一次。", "Cosine ranges from −1 to 1. Each incoming edge counts once at its receiving depth. Retention counts each node once.")}</p>
        {stats.byDepth.some((row) => row.similarity !== null || row.retention !== null) && <div className="chart-wrap">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 300, height: 270 }}>
            <BarChart data={stats.byDepth} margin={{ top: 10, right: 10, bottom: 0, left: -15 }}>
              <CartesianGrid stroke="#292923" strokeDasharray="3 3" />
              <XAxis dataKey="depth" /><YAxis domain={[-1, 1]} />
              <Tooltip labelFormatter={(value) => depth(Number(value))} formatter={(v, _name, item) => item.dataKey === "retention" ? retentionLabel(locale, Number(v)) : cosineLabel(Number(v))} />
              <Legend />
              <Bar dataKey="similarity" name={cosine} fill="#8DB5A5" stroke="#292923" />
              <Bar dataKey="retention" name={retention} fill="#E77965" stroke="#292923" />
            </BarChart>
          </ResponsiveContainer>
        </div>}
        <table className="depth-table">
          <thead><tr><th scope="col">{t("深度", "Depth")}</th><th scope="col">{cosine}</th><th scope="col">{retention}</th></tr></thead>
          <tbody>{stats.byDepth.map((row) => <tr key={row.depth}>
            <th scope="row">D{row.depth}</th>
            <td>{cosineLabel(row.similarity)} <small>({row.similarityEdgeSamples}/{row.incomingEdges} {t("條連線", "edges")})</small></td>
            <td>{row.retention === null && experiment.analysisStatus !== "complete" ? analysisStatusLabel(locale, experiment.analysisStatus) : retentionLabel(locale, row.retention)} <small>({row.retentionNodeSamples}/{row.nodes} {t("個節點", "nodes")})</small></td>
          </tr>)}</tbody>
        </table>
      </div>
      <div>
        <h3>{t("失真節點數（可重疊）", "Distortion counts by node (non-exclusive)")}</h3>
        {stats.analyzedNodes > 0 && stats.analyzedNodes < stats.complete && <p className="help">
          {t(`僅統計已驗證的節點（${stats.analyzedNodes}/${stats.complete}）。`, `Validated nodes only (${stats.analyzedNodes}/${stats.complete}).`)}
        </p>}
        {!stats.analyzedNodes ? <p className="muted">{t("目前沒有失真分析資料。", "Distortion analysis is unavailable.")}</p>
          : distortionData.every((item) => item.count === 0)
            ? stats.analyzedNodes < stats.complete
              ? <p className="muted">{t("已驗證節點未偵測到失真，其餘分析尚未完成。", "No distortions detected in validated nodes. Remaining analysis is incomplete.")}</p>
              : <>
              <p className="muted">{t(`已分析的 ${stats.analyzedNodes} 個節點未偵測到失真。`, `No distortions detected in ${stats.analyzedNodes} analyzed nodes.`)}</p>
              <dl className="distortion-zero-counts" aria-label={t("各類失真節點數", "Distortion counts by type")}>
                {distortionData.map(({ name, count }) => <div key={name}><dt>{name}</dt><dd>{count}</dd></div>)}
              </dl>
            </>
            : <div className="chart-wrap">
              <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 300, height: 270 }}>
                <BarChart data={distortionData} layout="vertical" margin={{ left: 12 }}>
                  <CartesianGrid stroke="#292923" strokeDasharray="3 3" />
                  <XAxis type="number" allowDecimals={false} /><YAxis type="category" dataKey="name" width={94} />
                  <Tooltip /><Bar dataKey="count" name={t("節點數", "Nodes")} fill="#F2CB72" stroke="#292923" />
                </BarChart>
              </ResponsiveContainer>
            </div>}
      </div>
    </div>
    <h3>{t("末端訊息", "Terminal messages")} ({stats.terminals.length})</h3>
    {stats.terminals.map((node) => <div className="terminal" key={node.id}>
      <b>{nodeLabel(locale, node.id)}</b><p className="message-text">{node.output || "N/A"}</p>
      <small>{t("與來源的相似度", "Source cosine")} {cosineLabel(node.sourceSimilarity)} · {retention} {node.analysis ? retentionLabel(locale, node.analysis.retentionRate) : analysisStatusLabel(locale, experiment.analysisStatus)}</small>
      {!!node.similarities?.length && <div className="help">{cosine} {node.similarities.map(({parentId, value}) => `${nodeLabel(locale, parentId)} ${cosineLabel(value)}`).join(" · ")}</div>}
    </div>)}
  </section>;
}
