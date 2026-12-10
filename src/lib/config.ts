import type { GenerationSettings, ProviderId, RoleConfig } from "./types";

export const LIMITS = {
  maxAgents: 12,
  maxSourceLength: 2000,
  maxRoleNameLength: 40,
  maxRoleBehaviorLength: 500,
  maxParents: 4,
} as const;

export const REQUEST_OUTPUT_LIMITS = { facts: 2500, analyze: 4000 } as const;
export const VALIDATION_OUTPUT_LIMITS: Record<ProviderId, number> = {
  groq: 8, gemini: 8, openai: 16, anthropic: 8,
};

export const DEFAULT_GENERATION: GenerationSettings = {
  temperature: 0.4,
  maxOutputTokens: 500,
  concurrency: 3,
};

export const PROVIDERS: Record<ProviderId, { label: string; models: string[]; keyUrl: string }> = {
  groq: {
    label: "Groq",
    models: ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"],
    keyUrl: "https://console.groq.com/keys",
  },
  gemini: {
    label: "Gemini",
    models: ["gemini-3.5-flash-lite", "gemini-3.8-flash"],
    keyUrl: "https://aistudio.google.com/app/apikey",
  },
  openai: {
    label: "OpenAI",
    models: ["gpt-6-luna", "gpt-6.1-terra"],
    keyUrl: "https://platform.openai.com/api-keys",
  },
  anthropic: {
    label: "Anthropic",
    models: ["claude-haiku-4-5-20251001", "claude-sonnet-4-6"],
    keyUrl: "https://console.anthropic.com/settings/keys",
  },
};

export const ROLES: RoleConfig[] = [
  { id: "neutral", name: "中立", behavior: "以忠實轉述為預設。用平實語句交代事件、必要細節、來源和條件，沿用上游的程度與確定性。意思含糊時保留原有含糊處，不偏向任何一種解讀。" },
  { id: "cautious", name: "謹慎", behavior: "先區分已確定的安排與依條件才可能成立的結果。若上游語意含糊或根據薄弱，可以降低對該結果的確定程度，或暫不轉述根據薄弱的次要細節。對已明示的條件，將它和受限的結果一起傳遞。" },
  { id: "exaggerating", name: "誇大", behavior: "先找上游可放大的具體線索，例如小幅程度、可能性或已提及的影響。若一個線索可作較強的解讀，就改寫同一主張，例如「可能改期」可傳成「很可能改期」，「小幅調整」可傳成「改動不小」。沿用原有事件與條件。只有加感嘆詞或空泛的急迫形容詞，仍沒有改寫任何主張。沒有線索，或上游已用了較強的說法時，可照其原意轉述，不必再加碼。" },
  { id: "anxious", name: "焦慮", behavior: "遇到風險或變數時，優先採用線索支持的較不利解讀。可以高估原有風險發生的可能性或影響，或省略部分安撫性細節。可轉述同一風險的合理不利後果，將推測說成可能性。" },
  { id: "optimistic", name: "樂觀", behavior: "有正反線索時，偏向仍可照常進行或影響較小的解讀。可以弱化上游已提及的風險，或略去部分次要警示。合理的正面推論可作為預期表達，不虛構好消息。" },
  { id: "skeptical", name: "懷疑", behavior: "依消息來源與所附依據決定接受程度。可把欠缺佐證的說法降為據稱或待確認，或暫不轉述該部分。只使用上游提供的查證線索，不虛構反證或來源。" },
  { id: "simplifying", name: "簡化", behavior: "優先濃縮文字。先取核心事件、結果或必要行動，再刪除冗詞、合併重複資訊。可以略去原因、舊時間等次要細節，或用較粗略但仍有根據的說法概括。訊息要能獨立理解，已精簡時可以原樣轉述。" },
];

export function cloneRole(role = ROLES[0]): RoleConfig {
  return { ...role };
}

export function roleBehavior(role: RoleConfig): string {
  return role.id === "custom" ? role.customBehavior?.trim() || ROLES[0].behavior
    : ROLES.find((preset) => preset.id === role.id)?.behavior ?? ROLES[0].behavior;
}
