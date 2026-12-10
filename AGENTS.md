# Codex 開發規範

先閱讀 SPEC.md、IMPLEMENTATION_PLAN.md、AI_USAGE.md 與 README.md。SPEC.md 是唯一需求依據；如有矛盾，以其範圍為準，不自行擴張。

## Scope freeze

-   只實作 SPEC.md 列出的功能。先完成核心，再完成低成本輔助功能；輔助功能不得阻礙交付。
-   不新增頁面、功能、供應商、框架、資料庫、帳號、持久化、監控或非必要 CI/CD。不做無關重構、預防性抽象或額外優化。
-   自主決定必要的技術細節（相容版本、模型 ID、批次大小、並行限制等），記錄實際選擇；不逐項請示。
-   只在缺少必要憑證、授權、無法安全繼續或需求真正衝突時詢問。可獨立完成的工作先做；不得要求使用者逐階段批准。
-   不使用或要求公開任何金鑰；不將金鑰寫入檔案、日誌、截圖或持久儲存。不要擅自建立付費資源或公開私人 repository。
-   真實模型測試與 Demo 必須有實際輸出；無憑證時可用明確標示的 mock 測試程式，但不可冒充真實 Demo。不得虛構測試、部署或 AI 使用紀錄。
-   正常開發時更新 AI_USAGE.md，保留具代表性的實際 Prompt 與輸出、修改理由；不為紀錄製造額外迭代或功能。使用者自行保留關鍵對話截圖。

## 停止條件

完成 IMPLEMENTATION_PLAN.md 的一次整合驗收，修復實際阻礙核心功能、安全或作業交付的問題。達標後停止，不再提出下一輪優化。若外部授權或真實模型測試未完成，明列阻礙及最少必要操作，不宣稱全部完成。

最後一次回報：已完成範圍、測試實際結果、部署網址（若成功）、真實 Demo 與紀錄位置、未完成事項及阻礙。不要另列非必要改善建議。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
