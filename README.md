# Rumor Simulator｜以訛傳訛

AI-Powered Information Propagation and Distortion Simulator。以生成式 AI 模擬同一則資訊在不同性格角色與 DAG 傳播結構中的變化，服務媒體識讀與教育體驗。它不是事實查核工具，也不是經驗證的人類行為模型；單次實驗不可當作因果證明。

## 已實作範圍

- 三頁：首頁、模擬工作區、實驗比較；繁中預設／英文切換，桌面優先響應式淺色介面。
- Live BYOK：Groq、Gemini、OpenAI、Anthropic；模型 allowlist、記憶體金鑰、驗證視窗、開始／停止／整次重跑、進度與去敏感錯誤。
- Chain、Broadcast、Tree、固定 Network DAG；最多 12 個 Agent，合流等待全部直接父節點，受限並行且只傳直接上游訊息。
- 七種角色與自訂角色；隨機／統一角色；Demo 設定可複製到 Live。
- React Flow 拖曳、縮放與執行狀態；節點顯示收到的訊息、轉述、各直接父節點 cosine、原始事實保留及失真證據。
- `Xenova/multilingual-e5-small` q8 在瀏覽器為來源及所有節點使用一致的 `query: ` 前綴、mean pooling 與 L2 normalization，計算對稱 cosine。LLM 分析由 Zod runtime schema 驗證並有限重試。
- Recharts 深度趨勢、有效樣本數、非互斥失真節點數；比較頁保留非鏈式的所有末端。
- 三組免金鑰預錄 Demo。資料為 2026-12-09 本次 Codex 開發工作階段實際生成、再以 schema 測試驗證的模型輸出；不是 BYOK API 驗證。cosine 是實際由上述 embedding 模型計算。

## 本機執行

實際驗證環境：Node.js `24.11.1`、npm `11.6.2`、Next.js `16.5.1`、React `19.3.1`、TypeScript `6.0.3`。

```bash
npm install
npm run dev
```

不需要 `.env` 或開發者共用金鑰。使用者金鑰只會保存在目前分頁的 React 記憶體，必要請求才透過 `/api/generate` 傳給所選供應商；不寫入 DB、localStorage、sessionStorage、Cookie、URL、日誌或 repository，重新整理即清除。

## 驗證命令

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm start
```

`npm run build` 固定使用 Next.js 官方 Webpack builder；目前執行環境禁止 Turbopack CSS 子程序綁定內部埠。發布版的檢查結果見下方發布狀態及 `AI_USAGE.md`。

以下命令用實際 q8 模型重算並核對三組 Demo 的每條連線及來源分數，並測試相同文字、同義改寫、語意不同與對稱性。首次需要下載模型。

```bash
COMPUTE_DEMO_EMBEDDINGS=1 npx vitest run src/lib/demo-embeddings.manual.test.ts --disableConsoleIntercept
```

### Bug Fix & UI Polish 回歸

加權單位依指標區分。深度圖的 cosine 平均每條直接上游連線計一次，按接收端深度分組。保留率每個節點計一次。Network 深度 2 的完整資料為 3/3 條連線與 2/2 個節點，深度 3 為 4/4 條連線與 2/2 個節點。來源 cosine 另列於節點與末端詳情。保留率採語意等價判定，由程式依事實判定計算。詳見 `AI_USAGE.md` 的 Demo 重新核對紀錄。

```bash
npx playwright install chromium
npm run test:e2e
```

若已有同一工作區的 Next.js 開發伺服器，可設定 `PLAYWRIGHT_BASE_URL` 指向它。也可用 `PLAYWRIGHT_CHANNEL=chrome` 使用本機 Chrome。E2E 使用免金鑰 Demo 及測試專用 mock Live。

## 支援模型與固定設定

2026-12-09 依官方模型清單選擇的 allowlist：

- Groq：`openai/gpt-oss-20b`（預設）、`openai/gpt-oss-120b`、`qwen/qwen3.8-27b`
- Gemini：`gemini-3.5-flash-lite`（預設）、`gemini-3.8-flash`
- OpenAI：`gpt-6-luna`（預設）、`gpt-6.1-terra`
- Anthropic：`claude-haiku-4-5-20251001`（預設）、`claude-sonnet-4-6`

同一實驗所有 Agent 與分析共用同一模型，預設 `temperature 0.4`、轉述上限 500 output tokens、DAG 每次選出最多 3 個可執行節點，依供應商排程逐一送出請求。OpenAI 推理模型使用供應商預設取樣設定。分析逐節點依序送出，模型填寫動態 Schema 中的事實判定與證據，伺服器綁定節點及事實 ID。輸出或證據無效時，每個請求最多修正一次。四家供應商都使用原生 Structured Outputs，並套用本地 Schema、ID 與證據驗證。Groq GPT-OSS 採 `reasoning_effort: low`。官方參考：[Groq structured outputs](https://console.groq.com/docs/structured-outputs)、[Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output)、[OpenAI structured outputs](https://platform.openai.com/docs/guides/structured-outputs)、[Anthropic structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)。

#### 速率限制與恢復

驗證金鑰、傳播與分析共用分頁內的供應商冷卻。暫時性 429 最多自動重送兩次，冷卻等待上限 75 秒。長等待、額度耗盡或重試用完會暫停。倒數歸零後可用「繼續傳播」或「重試分析」補完原實驗。已完成的轉述、事實與分析保留。供應商未提供額度重設時間時，60 秒只是下一次手動檢查的最短間隔。停止會取消等待與已送出的可取消請求，供應商可能仍計費。

Groq 解析每日請求及每分鐘 token 的耗盡和重設標頭。OpenAI 解析請求、token、專案 token 重設與帳務錯誤碼。Anthropic 解析 RFC 3339 重設標頭與支出上限錯誤。Gemini 解析可用的 Retry-After 和結構化 RetryInfo、QuotaFailure。供應商缺少明確額度訊號時，429 以有限退避處理。當同一模型有可用的餘額和重設資訊時，下一個請求會先以輸入估算和現有輸出上限檢查餘額，必要時在瀏覽器等候。工作區的「API 請求診斷」可複製最近事件，並分列估算與供應商回報的用量、限流資訊、重試、暫停及重用。診斷只留在分頁記憶體，不含金鑰或訊息內容。

Groq 上游 HTTP 400 `json_validate_failed` 會使用同一份嚴格 Schema，加上符合失敗階段的欄位與引用指令再試一次。若仍失敗，保留可用分析並在既有錯誤區顯示最後的診斷。結構化格式設定遭拒、金鑰拒絕或其他上游 400 不會觸發這項修正。

若結果顯示 `missing_id`、`duplicate_id` 或 `unknown_id`，表示事實欄位的集合不符；`schema_mismatch` 表示本地結構驗證失敗，`provider_schema_rejected` 表示供應商拒絕結構化格式或輸出，`invalid_evidence` 表示證據未通過。失真標籤與同一事實的判定矛盾也會回報 `invalid_evidence`，沿用一次修復。重試分析只處理未驗證節點。同一實驗內逐字相同的轉述可重用已驗證分析，重新綁定節點並驗證事實涵蓋與證據。

#### 分析失敗複驗

1. 以自己的 BYOK 金鑰選 Groq `openai/gpt-oss-20b`、情境 1、Chain 與 4 個簡化角色。確認四個轉述與 cosine，再檢查事實保留率與失真。
2. 若分析失敗，只記下結果區的供應商、`stage/code`、上游 HTTP 狀態、錯誤碼及 Request ID（若顯示）。`facts` 是事實擷取，`analyze` 是節點分析。也可在 Chrome Network 檢查失敗的 `/api/generate` 的 **Response**，只分享 `diagnostic` 欄位。請勿分享請求內容、金鑰或 HAR。
3. 如仍顯示分析失敗，按「重試分析」，核對原實驗編號、轉述、cosine 與已通過的節點結果。若再次失敗，只記下最新的 `diagnostic` 欄位。

#### 真實 BYOK 診斷及誇大角色複驗

1. 使用自己的 Groq BYOK 金鑰，選 `openai/gpt-oss-20b`、情境 1、Chain、4 個誇大角色，記下各節點轉述。用相同設定跑中立對照。逐句觀察是否加強了上游已表達的程度、可能性或影響，以及分析是否引用對應證據。允許某輪照錄，不設定分數門檻。
2. 展開「API 請求診斷」並按「複製診斷摘要」。核對 `providerReported.usage`、`limits`、`retryAfterInMs`（若供應商有回報）及各階段事件。若遇到 429 或估算等待，核對暫停原因、倒數及恢復後的實驗編號和已完成結果。避免為了觸發 429 反覆送出請求。
3. 若數個節點逐字相同，核對只有第一個已驗證分析有請求，後續出現 `reused`，且各節點仍可查看自己的分析。Gemini、OpenAI、Anthropic 用各自的 BYOK 與可選模型重跑，檢查原生 Schema 與用量欄位。缺少的供應商欄位應保持空白。

### Live 分析複驗

每次按開始或重新執行，會立即登記本分頁的 Live 編號與設定快照。切換模式、拓撲、角色或站內頁面時，已登記結果仍可在比較頁選擇。分析重試沿用原編號。離開執行中的工作區會停止後續工作，已收到的轉述和已完成的分析仍保留。重新整理會清空 Live 歷史。

同一分頁內，Live 使用逐字相同原文的第一份已驗證事實清單，即使更換模型、角色或拓撲亦然。比較頁可查看清單、擷取模型和保留率分母。預錄 Demo 有自己的共用基準，與 Live 並排時會顯示比較限制。保留率仍為保留事實數除以該清單的事實數。

若樹狀拓撲只完成部分轉述，結果會列出失敗或受阻的角色和原因。上游速率限制以 HTTP 429 回傳，在工作區保留已完成的分支。等供應商限制解除後可繼續原實驗，無須重送已完成的轉述。

轉述達到輸出上限、未正常結束或只回傳不完整片段時，該節點標記失敗，依賴它的節點標記受阻。要複驗 Groq 的簡化轉述，使用情境 1、Chain 和 4 個簡化角色，確認短句仍傳達可理解的核心訊息，並在各節點核對省略是否以同一份原始事實清單判定。若轉述失敗，可在 Chrome Network 的 `/api/generate` **Response** 查看 `diagnostic`，其中可能包含 `finishReason`、`maxOutputTokens`、`outputTokens`、`reasoningTokens` 和 Request ID。只分享診斷欄位即可。

在工作區選 Groq `openai/gpt-oss-20b`、鏈式 4 個中立角色。成功驗證 BYOK 金鑰後視窗自動關閉並出現成功提示。執行後分別查看轉述完成數、事實與失真分析狀態，以及語意相似度。若分析失敗，工作區會顯示失敗階段和原因。`重試分析` 使用同一次實驗的轉述及已成功抽取的事實，保留可用 cosine。

#### OpenAI 與 Anthropic 驗證複驗

1. 用自己的 OpenAI 金鑰重試先前失敗的模型。驗證成功時，視窗會關閉並顯示金鑰已存於記憶體。「API 請求診斷」中的 `validate` 項目應顯示 `estimate.outputAllowance: 16`。用一則短訊息與 1 個 Agent 跑完轉述、事實擷取和節點分析。
2. 用自己的 Anthropic 金鑰重試先前失敗的模型。如果顯示要求工作區，先在 Claude Console 核對金鑰範圍，再以既有的單一工作區範圍金鑰複驗。成功後同樣用一則尚未擷取的短訊息與 1 個 Agent 跑完分析。若仍失敗，記錄模型、HTTP 狀態、`providerReason`（若有）及 Request ID。只分享去敏感化摘要。

#### 發布前最小 BYOK 複驗

1. 同一分頁以 Groq `openai/gpt-oss-20b`、情境 1、Chain、4 個謹慎角色跑一次，再以相同原文改為 4 個誇大角色。比較頁應顯示共同事實基準、第一組擷取模型及相同分母。第二輪診斷應跳過 `facts`，並使用既有清單分析各節點。若出現確定性或程度的放大，核對同一主張是改變且可同時標為誇大。
2. Gemini、OpenAI、Anthropic 各用自己的金鑰及一個可用模型，在同分頁換用尚未擷取的短訊息跑一輪。核對各家的擷取和節點分析都能通過。若遇 429 或分析失敗，依畫面及去敏感診斷核對續跑沿用原實驗。三輪可分別選廣播、樹狀和網狀，補足其餘拓撲的真實驗收。
3. 用一組 Live 和一組 Demo 確認基準不同的提醒。取得 GitHub 與 Vercel 授權後，在正式網址驗證首頁、免金鑰 Demo、比較頁及一次授權 Live。

#### 七種角色 BYOK 複驗

1. 固定 Groq `openai/gpt-oss-20b`、同一則來源與生成設定。用廣播拓撲配置七種角色，逐一查看各節點收到的相同來源與轉述。
2. 以情境 1 的改期與條件作基準。另一則測試輸入可用「校方公告，場地只需小幅整修，明天比賽目前照常。雨天路面容易打滑，若上午七點仍下雨，可能延後，請以校網為準。原報名有效，已報名者不用重新報名。」比較事件是否維持可辨識、角色如何選材，以及程度、風險、來源或確定性的實際用詞。
3. 使用此前相同來源各跑一輪四節點中立鏈及誇大鏈，檢查同一變化如何傳到下一節點。若分析指出失真，核對原文和轉述引用。只有語氣差異或沒有變化也可通過，不以 cosine、保留率或失真次數作目標。若保留舊版實際轉述，可用相同條件將它與新版逐節點對照。測試與紀錄須省略金鑰。

若 Chrome 顯示 DevTools issue，先展開確認差異是否指向 `<body data-feedly-mini="yes">`。在同一設定檔關閉相關擴充套件並硬重新整理，或用停用擴充套件的乾淨設定檔比對。既有日誌記錄了該屬性的 hydration 差異，Chrome 自動化用相同 DOM 注入重現了警告。

## 發布狀態

### 真實 BYOK

| 供應商 | 使用者驗收結果 |
| --- | --- |
| Groq | 通過 |
| Gemini | 通過 |
| OpenAI | `gpt-6-luna` 通過，14 次請求均為 HTTP 200，無重試或限流。 |
| Anthropic | 上游 HTTP 400，`providerReason: billing`。保留供應商選項，真實驗收待帳務恢復。此限制不阻擋本次發布。 |

真實驗收由使用者執行。發布作業使用 mock、免金鑰 Demo 與不會送往供應商的路由檢查。

### 原始碼與部署

- 原始碼位於私人 [GitHub repository](https://github.com/ninni13/rumor-simulator)，`main` 已連結 Vercel。
- 發布前本機驗收通過 117 項 Vitest、10 項 Chrome E2E、2 項實際 q8 embedding 測試、Lint、TypeScript 與 Production Build。
- 正式網址為 [Rumor Simulator](https://rumor-simulator.vercel.app)。未登入可開啟首頁、Demo 與比較頁。
- Production 使用 Vercel Hobby，首頁 GitHub 連結透過 `NEXT_PUBLIC_GITHUB_URL` 設定。供應商金鑰由使用者在瀏覽器提供。
- 正式站 Chrome 驗收通過三組免金鑰 Demo、重播、兩欄比較與雙語切換。實際下載 q8 embedding 權重並得到 1.000。BYOK 四個前端階段使用 mock，正式路由以不支援的模型驗證拒絕、去敏感及 `no-store`。未在正式站送出付費 API 呼叫。
- 預錄 Demo 資料位於 `src/lib/demo-data.ts`，Prompt 與驗收紀錄見 `AI_USAGE.md`。

## 文件

- `SPEC.md`：唯一產品與技術需求依據
- `AGENTS.md`：開發限制與停止條件
- `IMPLEMENTATION_PLAN.md`：實作與一次性驗收
- `AI_USAGE.md`：真實 AI 使用及 Prompt 調整紀錄
