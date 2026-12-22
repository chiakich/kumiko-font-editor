# CJK 組字策略與資料管線

## 核心決策（2026-06）

漢字組字插入部件用「**複製輪廓 + 自動對位**」，**不用 component 引用**。引用保留給拉丁 diacritics；`addComponentRef` action 留在 store 但 CJK UI 不用。

### 為什麼

1. 漢字偏旁在不同字裡有微妙差異，引用會強迫共用形狀。
2. component 引用打破 per-glyph 檔案隔離，會讓 GitHub per-glyph 同步與 PR review 失準（改一個部件默默影響所有引用字）。
3. 工具鏈對巢狀引用支援不一。

## 資料管線

兩支 script 皆可重跑更新（見 [README 的資料管線腳本](../README.md)）：

- `scripts/build-ids-data.mjs` → `public/ids/ids_babelstone.txt`：BabelStone IDS（無版權主張），台標優先；worker 內做 depth-2 遞迴展開補召回率。
- `scripts/build-glyphwiki-data.mjs` → `public/glyphwiki/composition.txt`：解析 GlyphWiki dump 的 KAGE 99 行，遞迴算筆畫 bbox 經擺放框映射，輸出「字 → 部件 + 實際佔位框（200×200 畫布）」。GlyphWiki 授權完全自由。

### 約定

- **座標映射**：GlyphWiki 200×200 ↔ 字體 em box（top = ascender，y 軸翻轉），見 `src/lib/componentAssembly.ts`。
- **異體映射**：Hanseeker（GPL／非商業授權）已於 2026-06 完全移除；部件異體映射（⺣↔灬 等）改由 GlyphWiki dump 的 related 欄位衍生（`public/glyphwiki/variants.txt`），worker 與 UI 比對都走 `canonicalizeComponent`。PUAExt 字型保留（政府資料開放授權，非 GPL）。
- **不縮放變形**：插入部件靠 `computeCenterPlacement` 純平移置中，靠排序挑比例合適的來源。

## 部件形式（2026-12，issue #7）

左欄選了部件後，「部件形式」列出同一部首的其他寫法（亻／人／𠆢），並標出這個位置建議的那一個。點來源字會先在畫布預覽（紅色移除、藍色加入），確認後一次取代，可一步復原。

- **建議來源**：GlyphWiki 在該字用的形式。寫法家族手寫在 `src/lib/components/radicalForms.ts`，因為 GlyphWiki 的 `variants.txt` 只收同形字碼，不含人↔亻。
- **切出部件**：`src/lib/components/partReplacement.ts` 依佔位框把輪廓分組，偏離超過 0.12 em 就不採用（筆畫相連的字切不開）。佔位框差太多的來源不列；輪廓數和多數來源不同的也不列，那通常是多切或少切了一筆。
- **輪廓怎麼分給部件**：看哪個佔位框蓋住最多；包圍結構（囗、疒、辶）的外框也蓋住內容，改比外形最接近哪個框。挖空的輪廓跟著它所屬的外輪廓走。
- **編輯中的字也要分得開**：輪廓若同時蓋住別的部件（筆畫相連）、有輪廓分不出屬於誰，或字裡有元件引用，就不提供取代，避免誤刪或留下殘筆。內插預覽時也不提供。
- **剛換進來的部件**用輪廓 id 記住，再換一次時不必重新猜；重新整理後就回到用佔位框判斷。
- **em 框**：很多字型的 ascender／descender 含額外行高（Songti 1060／-340），`getFontVerticalBox` 會先平均扣掉。
- **套用到其他字**：把目前這個字的部件複製到用同一形式的其他字，套用前逐字預覽，整批算一步復原。
  - 缺部件的字放在建議位置，並預先勾選；已經有的字對齊原本部件的中心，保留設計師調過的位置，預設不勾。
  - 切出的輪廓數和多數字不同、大小差超過 0.12 em、佔位框差很多，或字還沒畫完的，另列「請先確認」（實測抓到 傌、伈 多切了一筆）。
  - 來源部件的輪廓數和多數字不同時，一律不預先勾選，並顯示提醒。
- 一樣只平移、不縮放，也不建立引用。
- **限制**：GlyphWiki 沒有佔位資料的字不會出現這一區。Big5 常用字 5,401 個裡缺 992 個，其中 965 個可拆（如 林、想）。

## 後續

部件相關新功能優先考慮 GlyphWiki 衍生資料（已含佈局資訊）；未來可評估用 KAGE 引擎渲染初稿輪廓（已提過，未排程）。
