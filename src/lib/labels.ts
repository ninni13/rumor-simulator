import { providerReasonMessages, quotaExhaustedMessage } from "./generation-diagnostics";
import type { Experiment, Locale, RoleConfig, RoleId } from "./types";

export const BRAND = "Rumor Simulator｜以訛傳訛";
export const topologyNames = {
  chain: ["鏈式", "Chain"], broadcast: ["廣播式", "Broadcast"],
  tree: ["樹狀", "Tree"], network: ["網狀", "Network"],
};
const roleNames = {
  neutral: ["中立", "Neutral"], cautious: ["謹慎", "Cautious"], exaggerating: ["誇大", "Exaggerating"],
  anxious: ["焦慮", "Anxious"], optimistic: ["樂觀", "Optimistic"], skeptical: ["懷疑", "Skeptical"],
  simplifying: ["簡化", "Simplifying"], custom: ["自訂", "Custom"],
};
export const statusNames = {
  idle: ["待命", "Idle"], queued: ["排隊中", "Queued"], running: ["執行中", "Running"],
  complete: ["完成", "Complete"], failed: ["失敗", "Failed"], blocked: ["受阻", "Blocked"], stopped: ["已停止", "Stopped"],
  pending: ["待分析", "Pending"], unavailable: ["部分不可用", "Partially unavailable"],
  retained: ["保留", "Retained"], omitted: ["省略", "Omitted"], altered: ["改變", "Altered"],
};
export const distortionNames = {
  omission: ["省略", "Omission"], addition: ["新增", "Addition"],
  exaggeration: ["誇大", "Exaggeration"], alteration: ["改變", "Alteration"],
};

export const label = (locale: Locale, pair: readonly string[]) => pair[locale === "zh-TW" ? 0 : 1];
export const roleTypeLabel = (locale: Locale, id: RoleId) => label(locale, roleNames[id]);
export const roleLabel = (locale: Locale, role: RoleConfig) =>
  role.id === "custom" && role.customName ? role.customName : roleTypeLabel(locale, role.id);
export const nodeLabel = (locale: Locale, id: string) =>
  id === "source" ? label(locale, ["來源", "Source"]) : `${label(locale, ["角色", "Agent"])} ${id.replace(/^agent-/, "")}`;
export const cosineLabel = (value: number | null | undefined) => value?.toFixed(3) ?? "N/A";
export const retentionLabel = (locale: Locale, value: number | null | undefined) =>
  value == null ? "N/A" : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(value);

const analysisStates: Record<Experiment["analysisStatus"], [string, string]> = {
  pending: ["等待分析", "Awaiting analysis"],
  running: ["分析中", "Analyzing"],
  complete: ["分析完成", "Analysis complete"],
  failed: ["分析失敗", "Analysis failed"],
  stopped: ["分析已停止", "Analysis stopped"],
};
export const analysisStatusLabel = (locale: Locale, status: Experiment["analysisStatus"]) => label(locale, analysisStates[status]);

export function propagationLabel(locale: Locale, experiment: Experiment) {
  const agents = experiment.nodes.filter((node) => node.id !== "source");
  const completed = agents.filter((node) => node.status === "complete").length;
  if (experiment.propagationStatus === "paused") return label(locale, ["傳播暫停", "Propagation paused"]);
  if (experiment.propagationStatus === "running") return label(locale, ["傳播中", "Propagating"]);
  if (completed === agents.length && completed > 0) return label(locale, ["傳播完成", "Propagation complete"]);
  if (completed > 0) return label(locale, ["部分完成", "Partially complete"]);
  if (experiment.propagationStatus === "stopped") return label(locale, ["傳播已停止", "Propagation stopped"]);
  if (experiment.propagationStatus === "settled") return label(locale, ["傳播失敗", "Propagation failed"]);
  return label(locale, ["等待傳播", "Awaiting propagation"]);
}

const demoNames: Record<string, string[]> = {
  "demo-cautious-chain": ["謹慎角色・逐人傳遞", "Cautious chain"],
  "demo-exaggerating-chain": ["誇大角色・逐人傳遞", "Exaggerating chain"],
  "demo-network": ["混合角色・網狀合流", "Mixed-role network"],
};
export const demoLabel = (locale: Locale, experiment: Experiment) => label(locale, demoNames[experiment.id] ?? [experiment.name, experiment.name]);

export function roleSummary(locale: Locale, experiment: Experiment) {
  const counts = new Map<string, number>();
  for (const node of experiment.nodes.filter((node) => node.id !== "source")) {
    const name = roleLabel(locale, node.role);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => `${name} × ${count}`).join(", ");
}

export function experimentLabel(locale: Locale, experiment: Experiment) {
  if (experiment.mode === "demo") return demoLabel(locale, experiment);
  const time = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "medium" }).format(new Date(experiment.createdAt));
  const number = experiment.sequence ?? experiment.id;
  const topology = label(locale, topologyNames[experiment.topology.type]);
  return `Live #${number} · ${time} · ${topology} · ${experiment.nodes.length - 1} ${label(locale, ["個角色", "agents"])} · ${roleSummary(locale, experiment)} · ${propagationLabel(locale, experiment)} · ${analysisStatusLabel(locale, experiment.analysisStatus)}`;
}

const errors: Record<string, string> = {
  "The provider blocked the analysis response.": "供應商阻擋了分析回應。",
  "The model returned an empty retelling.": "模型回傳空白轉述。",
  "The model returned an incomplete retelling fragment.": "模型只回傳不完整的轉述片段。",
  "The retelling reached the output limit.": "轉述達到輸出上限，內容可能不完整。",
  "The provider blocked the retelling.": "供應商阻擋了轉述回應。",
  "The provider did not finish the retelling.": "供應商未正常完成轉述。",
  "The analysis response reached the output limit.": "分析回應達到輸出上限。",
  "The model returned invalid analysis JSON or missing IDs.": "模型回傳的分析 JSON 無效或缺少必要 ID。",
  "The model returned analysis evidence that did not match the text.": "模型回傳的分析證據無法在原文中核對。",
  "The provider rejected the structured analysis response.": "供應商拒絕結構化分析請求。",
  "The server returned an unreadable response.": "伺服器回傳無法讀取的資料。",
  "API key was rejected by the provider.": "供應商拒絕了 API 金鑰。",
  "Provider rate limit reached. Resume when the cooldown ends.": "已達供應商速率限制，冷卻結束後可繼續。",
  [quotaExhaustedMessage]: "供應商額度耗盡。請檢查 API 點數或支出上限。",
  [providerReasonMessages.output_limit]: "供應商拒絕了請求的輸出 token 上限。",
  [providerReasonMessages.workspace_header]: "Anthropic 要求此 API 金鑰指定工作區。請改用限定單一工作區的金鑰。",
  [providerReasonMessages.model_access]: "此 API 金鑰無法使用選取的模型或端點。請檢查模型存取及專案或工作區權限。",
  [providerReasonMessages.billing]: "供應商回報帳務問題。請檢查 API 點數與帳務設定。",
  "Provider rate limit reached. Wait and run the experiment again.": "已達供應商速率限制，請稍後重新執行。",
  "Provider is temporarily unavailable.": "供應商暫時無法使用。",
  "Invalid request data.": "請求資料無效。",
  "Unsupported provider or model": "不支援此供應商或模型。",
  "The model request failed. Check the selected model, key, and provider quota.": "模型請求失敗，請檢查模型、金鑰及供應商額度。",
  "A direct upstream node did not complete.": "直接上游節點未完成。",
  "Stopped by user": "使用者已停止。",
  "No schedulable nodes remain.": "沒有可排程的節點。",
  "Source required.": "請輸入原始訊息。",
  "The semantic similarity model is unavailable.": "語意相似度模型無法使用。",
};
export function errorLabel(locale: Locale, error: string) {
  if (Object.hasOwn(errors, error)) return locale === "zh-TW" ? errors[error] : error;
  return label(locale, ["請求失敗，請稍後重試。", "The request failed. Try again."]);
}

const progressTranslations: Record<string, string> = {
  "No retellings completed.": "沒有成功完成的轉述。",
  "Partially complete and saved for this session.": "部分完成，已加入本次工作階段比較。",
  "Propagation paused. Retellings preserved.": "傳播暫停，已保留轉述。",
  "Analysis failed. Retellings preserved.": "分析失敗，已保留轉述。",
  "Ready": "準備就緒",
  "Pre-recorded data loaded": "預錄資料已載入",
  "Demo settings copied; choose a provider and key.": "已複製預錄設定，請選擇供應商與金鑰。",
  "Replay complete": "預錄重播完成",
  "Complete and saved for this session": "實驗完成，已加入本次工作階段比較",
  "Stopped; in-flight requests may still be billed. Late results are ignored.": "已停止。已送出的請求可能仍會計費，過期結果已忽略。",
  "Extracting source fact units…": "正在擷取原始事實…",
  "Classifying retention and distortion…": "正在判定事實保留與失真…",
  "Loading multilingual-e5-small in this browser…": "瀏覽器正在載入 multilingual-e5-small…",
};
export function progressLabel(locale: Locale, message: string) {
  return locale === "en" ? message : progressTranslations[message] ??
    message.replace(/^Analyzing (\d+\/\d+) validated…$/, "分析中，已驗證 $1…").replace(/^Generating /, "正在生成 ").replace(/^Replaying /, "正在重播 ").replace(/Agent /g, "角色 ");
}
