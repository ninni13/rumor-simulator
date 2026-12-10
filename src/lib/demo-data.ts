import { DEFAULT_GENERATION, ROLES } from "./config";
import { validateNodeAnalysis } from "./analysis";
import { generateDag } from "./dag";
import type { Distortion, Experiment, NodeAnalysis, RoleConfig, TopologySettings } from "./types";

const source = "市立圖書館因冷氣系統維修，原訂本週六下午兩點的媒體識讀講座改到週日下午兩點，地點仍在三樓演講廳。已報名者資格保留；若工程延誤，時間可能再調整，請以圖書館官網公告為準。";
// Each unit maps to one independently assessable excerpt from the source.
const sourceQuotes = [
  "因冷氣系統維修", "原訂本週六下午兩點", "改到週日下午兩點", "三樓演講廳",
  "已報名者資格保留", "若工程延誤，時間可能再調整", "請以圖書館官網公告為準",
];
const facts = [
  "圖書館講座因冷氣系統維修改期。", "講座原訂本週六下午兩點。", "講座改在週日下午兩點。",
  "會場仍在三樓演講廳。", "已報名者資格保留。", "若工程延誤，時間可能再調整。", "以圖書館官網公告為準。",
].map((text, i) => ({ id: `f${i + 1}`, text }));

// String = retained, null = omitted, tuple = altered with its reason.
type Review = string | null | [quote: string, reason: string, label?: "exaggeration"];
type NodeReview = { evidence: Review[]; extra?: Omit<Distortion, "factId" | "type">[] };

function reviewNode(id: string, output: string, review: NodeReview): NodeAnalysis {
  const distortions: Distortion[] = (review.extra ?? []).map((claim) => ({ ...claim, type: "addition", factId: null }));
  const judgments = review.evidence.map((entry, index) => {
    const fact = facts[index];
    const sourceEvidence = sourceQuotes[index];
    if (entry === null) {
      const reason = `未交代「${fact.text.replace(/。$/, "")}」。`;
      distortions.push({ type: "omission", factId: fact.id, sourceEvidence, outputEvidence: "", reason });
      return { id: fact.id, status: "omitted", evidence: "", reason };
    }
    if (Array.isArray(entry)) {
      const [quote, reason, label] = entry;
      distortions.push({ type: "alteration", factId: fact.id, sourceEvidence, outputEvidence: quote, reason });
      if (label) distortions.push({ type: label, factId: fact.id, sourceEvidence, outputEvidence: quote, reason });
      return { id: fact.id, status: "altered", evidence: quote, reason };
    }
    return { id: fact.id, status: "retained", evidence: entry, reason: "轉述保留此資訊的原意。" };
  });
  return validateNodeAnalysis({ nodes: [{ nodeId: id, facts: judgments, distortions }] }, [id], facts, {
    source, outputs: new Map([[id, output]]),
  })[0];
}

function makeExperiment(args: {
  id: string;
  name: string;
  topology: TopologySettings;
  roles: RoleConfig[];
  outputs: string[];
  reviews: NodeReview[];
  similarities: (number | (number | null)[] | null)[];
  sourceScores: number[];
}): Experiment {
  const dag = generateDag(args.topology);
  const outputById = new Map<string, string>([["source", source]]);
  const nodes = dag.nodes.map((node, index) => {
    if (node.id === "source") return { ...node, output: source, status: "complete" as const };
    const agentIndex = index - 1;
    const output = args.outputs[agentIndex];
    outputById.set(node.id, output);
    const similarityInput = args.similarities[agentIndex];
    const similarityValues = Array.isArray(similarityInput) ? similarityInput : [similarityInput];
    return {
      ...node,
      role: { ...args.roles[agentIndex % args.roles.length] },
      status: "complete" as const,
      received: node.parentIds.map((parentId) => ({ parentId, text: outputById.get(parentId) ?? "" })),
      output,
      analysis: reviewNode(node.id, output, args.reviews[agentIndex]),
      sourceSimilarity: args.sourceScores[agentIndex],
      similarities: node.parentIds.map((parentId, parentIndex) => ({ parentId, value: similarityValues[parentIndex] ?? null })),
    };
  });
  return {
    id: args.id,
    name: args.name,
    mode: "demo",
    prerecorded: true,
    provenance: "2026-12-09 Codex development session; OpenAI GPT model output, with repository-reviewed evidence and computed retention. Not a BYOK provider API validation.",
    createdAt: "2026-12-09T10:00:00.000Z",
    source,
    provider: "openai",
    model: "Codex development-session model",
    topology: args.topology,
    generation: { ...DEFAULT_GENERATION },
    nodes,
    edges: dag.edges,
    facts: facts.map((fact) => ({ ...fact })),
    factsExtracted: true,
    factBasis: { id: "demo-library-review", provider: "openai", model: "Codex development-session model" },
    analysisStatus: "complete",
  };
}

const cautious = ROLES.find((role) => role.id === "cautious")!;
const exaggerating = ROLES.find((role) => role.id === "exaggerating")!;
const mixed = [
  ROLES.find((role) => role.id === "cautious")!,
  ROLES.find((role) => role.id === "simplifying")!,
  ROLES.find((role) => role.id === "skeptical")!,
  ROLES.find((role) => role.id === "optimistic")!,
  ROLES.find((role) => role.id === "neutral")!,
  ROLES.find((role) => role.id === "anxious")!,
];

export const DEMO_EXPERIMENTS: Experiment[] = [
  makeExperiment({
    id: "demo-cautious-chain",
    name: "謹慎角色・逐人傳遞",
    topology: { type: "chain", agentCount: 4, treeDepth: 2, branchFactor: 2 },
    roles: [cautious],
    outputs: [
      "市立圖書館因維修冷氣，原訂本週六下午兩點的媒體識讀講座已改至週日下午兩點，地點仍為三樓演講廳。已報名資格會保留；若工程延誤仍可能調整，請以官網公告為準。",
      "圖書館冷氣維修期間，媒體識讀講座從週六下午兩點改為週日下午兩點，仍在三樓演講廳，原報名有效。時間若因工程延誤再變動，應查閱圖書館官網。",
      "媒體識讀講座因圖書館冷氣維修，改在週日下午兩點於三樓演講廳舉行，已報名者仍有效。工程若延誤可能再改時間，最後資訊以官網為準。",
      "圖書館的媒體識讀講座目前改至週日下午兩點、三樓演講廳，原報名保留。因冷氣維修進度仍有變數，請在出發前確認官網最新公告。",
    ],
    reviews: [
      { evidence: ["因維修冷氣", "原訂本週六下午兩點", "改至週日下午兩點", "三樓演講廳", "已報名資格會保留", "若工程延誤仍可能調整", "請以官網公告為準"] },
      { evidence: ["圖書館冷氣維修期間，媒體識讀講座從週六下午兩點改為週日下午兩點", "從週六下午兩點", "改為週日下午兩點", "三樓演講廳", "原報名有效", "時間若因工程延誤再變動", null] },
      { evidence: ["因圖書館冷氣維修，改在週日下午兩點", null, "改在週日下午兩點", "三樓演講廳", "已報名者仍有效", "工程若延誤可能再改時間", "最後資訊以官網為準"] },
      { evidence: [null, null, "目前改至週日下午兩點", "三樓演講廳", "原報名保留", null, null] },
    ],
    similarities: [0.9939601285741323,0.9815720784340066,0.9891044886858118,0.9781559317324052],
    sourceScores: [0.9939601285741323,0.9836635264409289,0.9817468199790423,0.9808436100197077],
  }),
  makeExperiment({
    id: "demo-exaggerating-chain",
    name: "誇大角色・逐人傳遞",
    topology: { type: "chain", agentCount: 4, treeDepth: 2, branchFactor: 2 },
    roles: [exaggerating],
    outputs: [
      "注意！市立圖書館冷氣大修，週六的媒體識讀講座緊急改到週日下午兩點，仍在三樓演講廳。報名資格保留，但工程若拖延還可能再變，務必緊盯官網！",
      "圖書館冷氣正在大修，媒體識讀講座已緊急延到週日下午兩點、三樓演講廳。雖然報名仍有效，但工程很可能繼續拖延，參加者一定要隨時查看官網。",
      "圖書館維修狀況吃緊，週日下午兩點在三樓的媒體識讀講座恐怕還會變動。報名暫時有效，所有人都得密切追蹤官網，免得白跑一趟。",
      "圖書館工程嚴重延誤，週日下午的媒體識讀講座幾乎確定還會改期。報名只是暫時保留，參加者若不一直查看官網，很可能會撲空。",
    ],
    reviews: [
      { evidence: [
        ["冷氣大修，週六的媒體識讀講座緊急改到週日下午兩點", "將改期原因中的空調維修放大為大規模整修。", "exaggeration"],
        null, "改到週日下午兩點", "三樓演講廳", "報名資格保留", "工程若拖延還可能再變", null,
      ] },
      { evidence: [
        ["冷氣正在大修，媒體識讀講座已緊急延到週日下午兩點", "將改期原因中的空調維修放大為大規模整修。", "exaggeration"],
        null, "延到週日下午兩點", "三樓演講廳", "報名仍有效", null, null,
      ], extra: [{ sourceEvidence: "若工程延誤，時間可能再調整", outputEvidence: "工程很可能繼續拖延", reason: "新增工程已開始延誤且可能繼續的說法。" }] },
      { evidence: [
        null, null, "週日下午兩點", null, ["報名暫時有效", "加上來源未提及的暫時限制。"],
        ["講座恐怕還會變動", "保留可能變動，只是拿掉工程延誤的前提。"], null,
      ], extra: [{ sourceEvidence: "因冷氣系統維修", outputEvidence: "圖書館維修狀況吃緊", reason: "原文沒有交代維修狀況吃緊。" }] },
      { evidence: [
        null, null, null, null, ["報名只是暫時保留", "加上來源未提及的暫時限制。"],
        ["工程嚴重延誤，週日下午的媒體識讀講座幾乎確定還會改期", "把條件式可能性改成已嚴重延誤且幾乎確定改期。", "exaggeration"], null,
      ], extra: [{ sourceEvidence: "", outputEvidence: "很可能會撲空", reason: "新增參加者很可能白跑一趟的風險判斷。" }] },
    ],
    similarities: [0.9792837156049466,0.9774773053233585,0.9560737478876701,0.9558482859570744],
    sourceScores: [0.9792837156049466,0.9669985266818735,0.9492432693808859,0.9448973689506984],
  }),
  makeExperiment({
    id: "demo-network",
    name: "混合角色・網狀合流",
    topology: { type: "network", agentCount: 6, treeDepth: 2, branchFactor: 2 },
    roles: mixed,
    outputs: [
      "圖書館因冷氣維修，媒體識讀講座由週六下午兩點改至週日下午兩點，仍在三樓演講廳，報名資格保留。若工程延誤可能再調整，請看官網。",
      "圖書館講座改到週日下午兩點，地點三樓；已報名仍有效，最新變動請看官網。",
      "目前兩則消息都指向講座改在週日下午兩點、三樓舉行，原報名有效；但維修進度與後續時間仍應以圖書館官網為準。",
      "好消息是報名資格不受影響；圖書館媒體識讀講座改至週日下午兩點，地點仍在三樓，請留意官網可能的更新。",
      "圖書館冷氣維修，媒體識讀講座改到週日下午兩點，仍在三樓，報名有效。若工程延誤可能再調整，請依官網公告。",
      "媒體識讀講座目前安排在週日下午兩點、三樓演講廳，報名資格保留；不過冷氣工程若延誤仍會影響時間，出發前務必查官網。",
    ],
    reviews: [
      { evidence: ["因冷氣維修，媒體識讀講座由週六下午兩點改至週日下午兩點", "由週六下午兩點", "改至週日下午兩點", "三樓演講廳", "報名資格保留", "若工程延誤可能再調整", null] },
      { evidence: [null, null, "改到週日下午兩點", null, "已報名仍有效", null, null] },
      { evidence: [null, null, "改在週日下午兩點", null, "原報名有效", null, "後續時間仍應以圖書館官網為準"] },
      { evidence: [null, null, "改至週日下午兩點", null, "報名資格不受影響", null, null] },
      { evidence: ["圖書館冷氣維修，媒體識讀講座改到週日下午兩點", null, "改到週日下午兩點", null, "報名有效", "若工程延誤可能再調整", "請依官網公告"] },
      { evidence: [null, null, "安排在週日下午兩點", "三樓演講廳", "報名資格保留",
        ["冷氣工程若延誤仍會影響時間", "把可能調整說成延誤就會影響時間。", "exaggeration"], null] },
    ],
    similarities: [0.9877496723851921,0.9481789048929964,[0.9608024044297964,0.9576024155913874],0.959879136073356,[0.9648175011131574,0.9628611863683798],[0.9301329285588404,0.9532510422964814]],
    sourceScores: [0.9877496723851921,0.9481789048929964,0.9625148289623578,0.9616276970197652,0.9822226627187873,0.9711307968292194],
  }),
];
