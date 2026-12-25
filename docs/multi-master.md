# 多 Master 支援：Roadmap Spec

本文件規畫 Kumiko 的多 master（多 source）支援，作為 [Variable Font 支援](variable-fonts.md) 的前置工程。產品脈絡見 [產品定位與開發路線](product-direction.md)。

variable-fonts.md 預設了 `FontData.sources` 已填妥多個 master；本文件補上「這些 master 從哪個檔案格式來、如何進入資料模型、如何在 UI 切換」這一段。

## 範圍

讓同一個字體擁有多個 master，於 overview 與 editor 切換檢視/編輯任一 master，並讓各來源格式（`.glyphs` / `.glyphspackage` / `.designspace` + 多 `.ufo` / 單一 `.ufo`）的多 master 資料能正確進出。

不在本文件範圍：插值與設計空間任意位置預覽（屬 variable-fonts.md）。本文件只負責「離散的 master 集合」與其切換。

## 核心概念：master 是字體層級，layer 是字形層級

這條界線決定整個狀態設計：

- **master / source**：字體層級（font-wide）。存於 `FontData.sources[id]`，帶 `location`（設計空間座標）與 `name`。
- **layer**：字形層級（per-glyph）。`GlyphData.layers[layerId]`，每個 master layer 以 `associatedMasterId` 指回某個 source；`type: 'backup'` 的 layer 與 master 無關，是單字內的快照。

在某個字內，「目前要編輯/檢視的 master layer」＝該字中 `associatedMasterId === activeMasterId` 的 layer。Glyphs 與 fontra 皆採此模型。

### 資料模型：layers 即唯一真相（對齊 fontra）

歷史上 Kumiko 把作用中 layer 的內容存成 `GlyphData` 的 top-level（`paths` / `metrics` …），`glyph.layers` 只放 backup 快照，兩者靠 `syncGlyphTopLevelFromLayer` / `overlayHotFontData` 對帳——同一份資料存兩處，是 desync 來源。

fontra（`classes.py`）的 `VariableGlyph` 無 top-level 內容，`layers: dict[name → Layer]` 即唯一真相，`sources` 是 `location → layerName` 的對應；Glyphs 同構。M1 將 Kumiko 對齊此模型：

- `GlyphData` 移除 top-level 內容欄位；內容只存 `glyph.layers[layerId]`（每個 layer 即 fontra 的 `StaticGlyph`）。
- `glyph.activeLayerId` 指向目前編輯/檢視的 layer；存取一律經 accessor（`getGlyphLayer` / active-layer helper），編輯直接 mutate 該 layer 物件，**不再有拷貝**，desync 結構上不可能。
- master layer 與 backup layer 並存於同一 map，以 `type` 區分；master 另帶 `associatedMasterId` 指回 source。

### sparse master

補字情境下，某字可能尚無某 master 的 layer（sparse）。資料模型上即「該 glyph 的 layers 沒有對應 `activeMasterId` 的項目」。UI 需明確標示並提供「建立此 master 的 layer」（空白或自預設 master 複製）。

## 現況盤點

### 已就緒

- 資料模型支援多 master：`FontData.axes`、`FontData.sources`（各帶 `location`）、`GlyphLayerData.type: 'master' | 'backup'` 與 `associatedMasterId`（`src/store/types.ts`）。
- 插值演算法已移植（見 variable-fonts.md），與多 master 解耦。
- 既有 layer 取值：`getGlyphLayer(glyph, layerId)`（`src/store/glyphLayer.ts`）；M0 已加 `activeMasterId` / `editLocation` / `getActiveLayer` 接縫。
- UFO / designspace 匯入與匯出會建立 `axes` / `sources`，多 `.ufo` 可合併為同一份 `FontData` 的多 master layers（`src/lib/fontFormats/designspace.ts`、`src/lib/fontFormats/ufoFormat.ts`、`src/lib/github/sync/kumikoUfoSync.ts`）。
- `.glyphs` / `.glyphspackage` 已有匯入路徑，會將 `fontMaster` 與 glyph layers 轉成 `FontData.sources` + `GlyphLayerData.associatedMasterId`（`src/lib/fontFormats/glyphsImport.ts`、`src/features/home/utils/projectImport.ts`）。
- 既有 backup / master layer 切換 UI：`LayerListCard`（`src/features/editor/rightPanel/components/LayerListCard.tsx`），overview 也有 `MasterSwitcher`。

### 缺口

- **`.glyphs` / `.glyphspackage` importer 仍需 hardening**：已能解析常見 master / layer / path / component / anchor / guide / background / hint，但 Glyphs 特有 corner/cap component、smart component、更多 custom parameter round-trip 仍需實測補齊。
- **`.designspace` parser 仍是最小範圍**：已支援 axes / sources / rules 與匯出；`<instance>`、離散軸 `values`、avar2 / cross-axis mapping 尚未完整。
- **任意 location 插值預覽尚未做**：目前 UI 與 canvas 仍以離散 master layer 為主；非 master 位置的唯讀插值渲染屬 variable-fonts.md。
- **組件與錨點不會自動對齊**：各主板的組件或錨點不同時，只在「內插檢查」說明差異，不提供修正。

## 讓主板結構保持相同

- **一起改結構**：加點、刪點、直線轉曲線、反轉、改起點、接合、切開、布林運算、再製（包括按住 Alt 拖曳）與用畫布上的把手[旋轉](moving-shapes.md#旋轉)，會在其他主板的同一個位置照做一次（`src/store/masterEdits.ts`），整組只佔一步復原。移動節點、平滑與折線、畫新輪廓、剪下與貼上只改目前的主板。可調粗細的筆畫改的是[中心線的點](live-strokes.md#中心線的點)，也一起改。
- **放進整個字**：在「放部件」視窗放進整個字時，其他空白的主板也用相同的來源拼好（見 [cjk-component-strategy.md](cjk-component-strategy.md)）。
- **哪些圖層會跟著改**：離散軸位置相同、改之前結構相同，而且相應的點沒有錯開的主板與 brace 圖層（`src/font/fittingLayers.ts`）。備份從不更動。
- **做法**：編輯寫成不修改輸入的函式。`followEdit`（`src/lib/masters/followEdit.ts`）先借用目前主板的 id 重做一次，再換回自己的 id。結果仍和目前主板相同才會採用；布林運算與重新連接的結果取決於形狀，還要先對過順序。
- **有疑慮就不跟**：是否對應由 `doPathsMatch` 判斷，門檻比「對好主板」寬，寧可不跟也不改錯輪廓或節點。因此不能再內插的主板會在通知裡點名；本來就不同的只在「內插檢查」裡說明，免得每個字都跳通知。
- **關掉**：「圖層」卡片的開關，記在瀏覽器。只想改一次時，按通知上的「只改這裡」，會收回通知出現以來其他主板的所有修改，之後結構不同，就不會再跟著改。換到別的主板或字符時，通知就會消失。
- **對好主板**：「內插檢查」卡片以預設主板為準，修正輪廓順序、起點與方向，並互補缺少的節點，形狀不變（`src/lib/masters/repairMasters.ts`）。對應不明確時不猜，只說明差在哪裡；外框與字腔不會互相對應，填滿的範圍也不會改變（`filledShape.ts`）。某個主板少了輪廓時可以先複製過去：[筆畫](live-strokes.md)的粗細和「放進其他主板」一樣換算，一般輪廓再自己調整。

## 各來源格式的多 master 對應

| 來源                         | 多 master 載體                   | 目前                                   | 目標                                                |
| ---------------------------- | -------------------------------- | -------------------------------------- | --------------------------------------------------- |
| `.designspace` + 多 `.ufo`   | designspace XML + N 個 ufo       | 已支援匯入 / 匯出 axes、sources、rules | 補 `<instance>`、離散軸、avar2 / cross-axis mapping |
| 單一 `.ufo`                  | 一個檔＝一個 master              | 正常（單一 source）                    | 維持                                                |
| `.glyphs` / `.glyphspackage` | 內建 `fontMaster` + 每字多 layer | 已支援匯入到 canonical `FontData`      | 補 Glyphs 特有資料與 round-trip 邊界                |

> UFO 格式本身一個 `.ufo` 即一個 master；UFO3 的 layer 是 background/替代字形用途，**不可**作為插值 master。多 master UFO 一律走 `.designspace` + 多 `.ufo`。

## 架構設計

### 狀態模型

新增字體層級的 active master，與既有 per-glyph backup 選擇分離：

- store 新增 `activeMasterId: string | null`（＝ `FontSource.id`）與 `setActiveMasterId(id)`。
- 新增解析輔助：`getActiveLayer(glyph, activeMasterId)` → 回傳該字中 `associatedMasterId === activeMasterId` 的 master layer；無則回 `null`（sparse）。
- `selectedLayerId` 收斂為「單字內是否改看某 backup layer」的覆寫；未覆寫時 editor 編輯目標＝active master layer。

#### 為 VF 預留：editLocation 從一開始就存在

關鍵接縫：多 master 的選擇是**離散的**（只能落在某個既有 master），但 variable font（variable-fonts.md Phase 1）需要的是**連續的設計空間 location**。為避免 VF 階段回頭重做狀態層，本期就把「目前位置」設計成 location：

- store 同時持有 `editLocation: Record<string, number>`（設計空間座標）。
- `setActiveMasterId(id)` 內部除了設 `activeMasterId`，也把 `editLocation = sources[id].location`（master 切換＝吸附到該 source location，是 location 的特例）。
- `activeMasterId` 由 `editLocation` 反查：恰好等於某 source location 時即該 master，否則為 `null`（位於 master 之間）。

如此 VF 階段只需：(1) 解除「location 必須等於某 master」限制、加軸 slider；(2) 渲染分支多一條——落在 master 上 → `getActiveLayer` 走編輯路徑，落在 master 之間 → 插值器產 read-only instance。`getActiveLayer` 與插值器並存而非互斥。

### 匯入

統一目標：所有來源都填出 `FontData.axes` + `FontData.sources` + 每字的 master layers，並設定初始 `activeMasterId`（default master）。

- **`.glyphs` / `.glyphspackage`**：解析 `Axes` → `axes`；`fontMaster[]` → `sources`（`id`=master id、`name`=`customName`/`name`、`location`=各軸值）；每字各 `layer`（其 `layerId` 對應 master）→ `GlyphLayerData{ type:'master', associatedMasterId }`。`projectMetadata.fontMasters` 仍保留供 round-trip。
- **`.designspace` + 多 `.ufo`**：解析 designspace XML → `axes` / `sources` / `rules`；逐 `<source>` 載入對應 `.ufo` 字形到該 master layer；ufoPersistence 的 `ufoIds[]` 真正對映成 sources。`instances` 待補到 `exportInstances`。
- **單一 `.ufo`**：維持現狀。

### 匯出

- `.glyphs`：沿用既有 round-trip。
- UFO 多 master：匯出 `.designspace` + N 個 `.ufo`（新）。

### 渲染

GlyphCard 與 Canvas 改以 `getActiveLayer(glyph, activeMasterId)` 取得輪廓，而非 `glyph.paths`：

- GlyphCard：傳入 `activeMasterId`，以對應 layer 的 `paths` / `componentRefs` 餵 `buildGlyphPreviewData`。
- Canvas：`activeLayerId` 解析順序為 `selectedLayerId(backup 覆寫)` → active master layer → `null`。

## UI 設計

overview 與 editor 共用同一個 master 切換器元件，差別只在擺放位置：

- **少量 master（≤4~5）**：segmented pills，逐顆顯示 master `name`，選中態以 `info` 底色，hover 顯示 `location`。
- **數量多或名稱長**：退化為「目前 master + dropdown」。建議規則：master 數 ≤4 用 pills，>4 用 dropdown。
- **sparse**：此字無該 master layer 時，pill / 列以虛線框 + `+` 表示「點此建立 layer」。

擺放位置：

- **Overview**：放在字符總覽標題列右邊（`OverviewContent.tsx` 的 title + Add Glyph `HStack` 內，title 右側）。
- **Editor**：後來不另設切換器，直接用右側「這個字 → 圖層」（見 M3）。

### Master 名稱是自訂的

master 名稱無固定字串（Glyphs 的 `customName`、designspace 的 source name 皆任意），不可假設為 Regular/Bold，數量也不固定。元件須：

- 名稱任意長度 → `max-width` + 截斷 + tooltip。
- 名稱為空 → fallback 以 `location` 組標籤（如 `wght 700`）。
- hover 顯示完整 `location`。

### 參考線

- 只屬於一個字的存在 `layer.guidelines`；整套字體共用的存在 `FontSource.guidelines`，每個 master 各有一份，備份圖層看它所屬 master 的。
- 共用的對應 UFO `fontinfo.plist` 的 `guidelines` 與 Glyphs master 的 `guides`（G2 `guideLines`）。`undefined` 表示沒動過，匯出照抄原檔；`[]` 表示使用者刪光了，匯出會移除。沒改過的參考線一律寫回原本的內容；讀不懂的項目不顯示，但會原樣留在檔案裡。
- 舊版存下的專案沒有這些參考線，由 `loadKumikoProjectRecord` 補上，編輯、匯出與同步都走這裡。
- 單獨開啟多 master 專案的其中一個 UFO 時，`FontSource.openedUfoId` 記下它屬於哪個 master（不寫進檔案）。沒有 UFO 的 master 若有參考線，改存在 `lib.plist` 的 master 清單裡。
- UFO 沒有鎖定欄位，沿用 glyphsLib 的慣例：名稱加上 ` [locked]`。
- 各 master 的參考線數量可以不同，不影響插值；數量不同時預覽直接用 base 的。
- 吸附寫在 `PointerTool/guideSnap.ts`，拖曳寫在 `guideDrag.ts`。畫布上節點、控制點、線段都優先於參考線；隱藏的參考線不會吸附。輪廓內部要先點選參考線才能拖曳，否則是框選。

## 分階段實作

### M0 — 狀態拆分與渲染解耦（已完成）

- store 新增 `activeMasterId` / `editLocation` / `setActiveMasterId`（master 切換連帶設 `editLocation = source.location`，VF 的連續 location 是其推廣）。
- 新增 `getActiveLayer(glyph, activeMasterId)`；overview GlyphCard 改走之。
- 單 master 行為不變。

### M1 — glyph 模型遷移到 layers-as-truth（基礎重構，已完成）

對齊 fontra，消除 hot/layers desync。單 master、使用者無感的純內部重構，以單一原子 commit 一刀切。

- `GlyphData` 移除 top-level 內容欄位；內容只存 `glyph.layers[activeLayerId]`。
- accessor：`activeLayer` / `ensureActiveLayer` / `getGlyphLayer` / `withActiveLayer` / `setGlyphActiveLayer` / `normalizeGlyphToLayers`。
- 刪除 hot↔layers 對帳；persistence 改讀/寫 active layer；舊資料於 `ingestProjectData` 自動遷移。

### M2 — `.designspace` + 多 `.ufo` 匯入（多 master 資料來源，已完成）

- `designspace.ts` 解析 `.designspace` → `FontAxes` + sources（filename / location / name）；`buildMultiMasterFontData` 逐 source 合併成「一個 `GlyphData`、每 source 一個 master layer」。
- 匯入 UI 接受 `.designspace`；designspace 以 `UFO_DESIGNSPACE_KEY` 持久化，reload 經 `loadUfoProjectIntoFontData` 重建多 master。
- 存檔 source-aware：`syncHotFontDataToUfoRecords` 經 `resolveSourceRefs` 把作用中 source 寫回該 ufo 的 `public.default`。

### M2.5 — `.glyphs` / `.glyphspackage` 匯入（已完成第一版）

- `importGlyphsFile` / `importGlyphsPackage` 接上 home import；`.glyphspackage` 會組回 Glyphs document 後進 canonical importer。
- `glyphsImport.ts` 將 `fontMaster` / `Axes` / glyph layers / brace / bracket layer 轉成 `FontData.axes`、`FontData.sources` 與 master layers。
- 目前目標是「進得來、可編輯、可落到 canonical project」；Glyphs 原生格式的完整 round-trip 與所有 custom data 邊界另列 hardening。

### M3 — Master 切換 UI（已完成）

- Overview：標題右側單一截斷式下拉（`MasterSwitcher`，名稱 + location）。
- Editor：不另設按鈕；「這個字 → 圖層」的 master 列即切換（`selectLayer` 路由：source → `setActiveMasterId`，backup → `setSelectedLayerId`）。
- `setActiveMasterId` 收斂 `selectedLayerId` + 同步 glyph activeLayerId + 設 editLocation；載入時初始化 activeMasterId。

### M4 — 匯出與 Master / sparse layer 管理（已完成）

- 匯出走 canonical project records：`buildKumikoUfoExportManifest` 依 source 產生 `.ufo`，並用 `serializeDesignspace` 產生 `.designspace`，zip worker 分批寫出 GLIF。
- sparse layer 建立：「圖層」列出缺漏的 master，`createGlyphMasterLayer` 自已畫好的 master layer 複製建立（作用中的優先）；位置在其他 master 之間時，從內插的形狀建立。軸停在缺漏的 master 時，畫布只能看；「這個字」、「選取」和「放部件」都有按鈕建立這個 layer。
- master 新增 / 刪除 / 改名：沿用 `FontSourcesTab`；`updateFontSettings` 在 source 刪除/改名時同步清理/更新每字 layer 與 active 參照。

### 之後

- `.glyphs` / `.glyphspackage` importer hardening：補 Glyphs 特有 component、custom parameter 與 round-trip 測試矩陣。
- 接 variable-fonts.md 的插值預覽 Phase 1→4（在離散 master 之間於任意 location 插值）。

## 待決策

- **離散軸**：italic 等離散軸於 `FontAxis` 是否加 `values`（與 variable-fonts.md 共用此決策）。
- **designspace 解析範圍**：`<instance>`、discrete axis（`values`）、avar2 / cross-axis mapping 初期支援到哪。
- **`.glyphs` importer hardening**：無 `Axes` 區塊的舊檔，自 master 的 `weightValue` / `widthValue` / `customParameters` 推回 axes 的規則需固定。
- **editLocation 的表示**：用原始設計空間座標或正規化座標儲存；以及 `activeMasterId` 反查 master 時 location 比對的容差（floating point 相等）。

## fontra 對應檔案（參考來源）

| 主題                         | fontra 檔案                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------- |
| glyph 多 layer / master 控制 | `src-js/fontra-core/src/glyph-controller.js`（`VariableGlyphController`）     |
| 設計空間 / source 導覽 UI    | `src-js/views-editor/src/panel-designspace-navigation.js`                     |
| 多 source 同步編輯           | `src-js/views-editor/src/scene-controller.js`（`editLayersAndRecordChanges`） |
| 資料模型定義                 | `src-js/fontra-core/src/classes.json`                                         |
