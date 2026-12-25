# 開發者筆記

記錄專案的設計決策、架構與容易踩的坑——程式碼或 git history 看不出「為什麼這樣做」的部分。

- [架構總覽](architecture.md)（英文）— 技術選型、狀態管理策略與專案結構；這裡的深入筆記都從這份總覽導航
- [編輯畫面的配置](editor-layout.md) — 哪些東西放在哪個視窗、為什麼開關視窗不會動到畫布，以及新功能該放哪裡
- [產品定位與開發路線](product-direction.md) — Kumiko 是協作補字平台而非通用編輯器，已議定的同步／kerning／IDS 路線
- [CJK 組字策略與資料管線](cjk-component-strategy.md) — 為何複製輪廓而非 component 引用，BabelStone／GlyphWiki 管線與座標約定
- [直接搬動筆畫和部件](moving-shapes.md) — 哪裡算「裡面」、哪些輪廓會一起動，以及為何沒選取的輪廓拖不動
- [曲線整理、圓角與筆畫等距](curve-editing.md) — 加極值點、清理與刪除節點、做圓角和還原直角、讓筆畫等距的算法與限制
- [鎖定輪廓](contour-locks.md) — 為何以「只編輯這裡」為主、鎖定存在哪裡、哪些工具會略過鎖定的輪廓
- [量粗細和間隔](measure-strokes.md) — 指著筆畫或空白就看到數字，常見粗細怎麼取，何時才說偏粗或偏細
- [可調粗細的筆畫](live-strokes.md) — 中心線如何綁在一般輪廓上、存在哪裡、什麼時候不算數，以及預設粗細
- [部件粗細](part-weight.md) — 換粗細而不改外框大小的算法、什麼時候不套用、「配合字型」怎麼決定粗細，以及和專業字體比對的誤差
- [會隨筆壓變粗細的筆刷](pressure-brush.md) — 怎麼判斷筆有沒有壓感、筆和手指的分工、模擬筆壓，以及節點少的外框怎麼來
- [直排編輯](vertical-editing.md) — 直排的排列、直排度量放在哪裡、`vert` 字形怎麼選，以及哪些事只在直排時發生
- [試排](live-proof.md) — 編輯時把字放進內文看，旁邊的字怎麼挑，以及為何不放進 store
- [品質檢查模組架構](quality-check-architecture.md) — qualityCheck 分層、ResolvedGlyph 解耦、worker 邊界、編輯頁 insight
- [Glyph 命名與名稱對應](glyph-naming.md) — Glyphs nice name vs production name、GlyphData.xml 管線、為何 AGL 不夠用
- [Glyphs 檔原樣保留](glyphs-files.md) — 沒改的地方怎麼一字不變地存回去、角怎麼跟著節點、畫不出來的東西怎麼認，以及套件檔名
- [Variable Font 支援：設計與實作計畫](variable-fonts.md) — 插值資料流、現況盤點、分階段計畫
- [OpenType feature 工作流](opentype-feature-workflow.md) — `.fea`、反組譯 GDEF/GPOS/GSUB、`openTypeFeatures` 單一資料模型與後續 UI/解析路線
- [OpenType feature：現況盤點與目標架構](opentype-feature-roadmap.md) — 2026-07 全面盤點、缺口清單、feature workspace 目標架構與施工順序
- [Kerning Roadmap](kerning.md) — UFO kerning/group model、開源 UI 參考與 Kumiko 導入順序
- [匯出時合併重疊的筆畫](export-overlaps.md) — 哪些格式會合併、怎麼切開和接回曲線、什麼時候保留原樣，以及為何不用 paper.js
- [Kumiko project persistence](kumiko-project-persistence.md) — 格式無關的 project/glyph IndexedDB records 與不重複保存向量資料的規則
- [編輯手感效能量測](editor-performance.md) — production build 實測、選取提交約 70ms 的卡頓，以及已被實測排除的假設
- [AI 助理連線（MCP）](ai-assistant.md) — 為何用本機小程式接開著的分頁、連線與安全規則、助理如何新增字形、新增工具時要注意的事
- [Git 同步架構](git-sync-architecture.md) — 為何走 OPFS 工作樹 + isomorphic-git、entity ownership 的 `FormatAdapter` 模型與 entity 層三方合併，讓 UFO／`.glyphspackage`／`.glyphs` 共用同步路徑
