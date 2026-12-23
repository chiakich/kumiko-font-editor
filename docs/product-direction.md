# 產品定位與開發路線

Kumiko 先專注在「字體的協作補字平台」的開發方向。

優先序是「貢獻者工作流 > 編輯器完整度」。評估新功能時，以「補字貢獻者的一日工作流」為準。

## 已議定路線（2026-06）

1. **GitHub 同步狀態機**（已完成，commit `a4977c5`）：`remoteBlobSha`（git blob SHA）為 GitHub 基準線，與本地匯出用的 FNV `sourceHash` 分離；`lastSync` 記 tracking branch；衝突 per-glyph 解（keepLocal / takeRemote），pull 用 archive zip 一次下載。
2. **待補字清單**（已完成，`be5cb02`）、**IDS component 插入最小版**（已完成，`dd560be`）。
3. **Kerning**（已完成）：UFO 模型（`groups.plist` / `kerning.plist`）上的 pair / class kerning，含直排；詳見 [Kerning Roadmap](kerning.md)。匯出時生 FEA 餵現有 Pyodide fontTools pipeline。
4. **OpenType feature 編輯**：原本擱置，2026-07 盤點後改為開發特性工作區（已上線）；詳見 [OpenType feature：現況盤點與目標架構](opentype-feature-roadmap.md)。
5. **AI 助理**（2026-12 議定）：AI 只下指令，主要靠 Kumiko 用使用者自己字型裡的部件拼字。讀取、拼字與修補筆畫已上線，見 [AI 助理連線](ai-assistant.md)；下一步評估能產生輪廓的向量模型。
