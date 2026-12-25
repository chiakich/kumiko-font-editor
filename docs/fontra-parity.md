# 與 fontra 的相容與跟進策略

Kumiko 的字體編輯設計參考了 [fontra](https://github.com/googlefonts/fontra)。兩者技術棧差異顯著——Kumiko 為純前端架構（React + Vite + Zustand），fontra 為前後端分離架構（Web Components + Webpack 前端、Python WebSocket 後端）——因此無法以 fork 或 merge 的方式直接共用程式碼。

本文件說明 Kumiko 採用的相容方式，以及在 fontra 發布新版本時跟進的流程。相容性依耦合程度分為三個層級。

## 一、檔案層互通（UFO / designspace）

fontra 以 UFO 與 `.designspace` 為主要儲存格式，Kumiko 亦支援 UFO / designspace 的讀寫，因此 outline、component、anchor、metrics 等標準欄位可在兩者間交換，無需任何程式碼層的關聯。

Kerning 也應走同一條 UFO 互通路線，但目前尚未把 `groups.plist` / `kerning.plist` parser 與 serializer 接到 import/export。Kumiko 已有 canonical `FontData.kerningGroups / kerningPairs` 與 feature suggestion 接縫；完整 UFO kerning round-trip 依 [Kerning Roadmap](kerning.md) 的 K1 補上。

為確保 round-trip 不遺失資料，Kumiko 在讀取 UFO 時保留 fontra 寫入的非標準 `lib` key（例如 `fontra.sourceStatusFieldDefinitions`），並於寫出時原樣帶回，即使這些欄位 Kumiko 本身並未使用。相關邏輯位於 `src/lib/fontFormats/`。

fontra 的原生 `.fontra` 格式目前不支援。是否實作取決於目標使用者是否需要交換原生 `.fontra` 專案；在確認需求前不納入範圍。

## 二、演算法層移植

與 UI 框架無關的數學模組以逐檔方式移植至 `src/font/fontra-ported/`，檔名與 fontra 對應，並於檔首標註 `// ported from fontra <sha>`。詳細規範見該目錄的 [README](../src/font/fontra-ported/README.md)。

移植範圍限於 fontra 較完整、而 Kumiko 尚未具備、且與框架無關的部分。Kumiko 已自行實作且成熟的功能（節點連動、boolean 運算、視覺化圖層）不在移植範圍內，以避免與既有實作衝突。

幾何運算方面，凡 fontra 倚賴 `bezier-js` 之處，Kumiko 亦直接採用同一套函式庫，而非自行以取樣近似：

- hit-test 的曲線最近點改用 `Bezier.project()`（`SceneController.nearestPointOnSegment`）。
- 切刀的線↔曲線交點改用 `Bezier.lineIntersects()`（`KnifeTool.findSegmentIntersection`），取代將曲線取樣為折線後逐段求交。
- 鋼筆在曲線上插點的參數 t 改用 `Bezier.project().t`（`PenTool.estimateSegmentT`），取代固定取樣。

曲線整理（`src/lib/curves/`）不用移植的 `fit-cubic`。它的來源是既有曲線而非手繪點，兩端切線方向已知，因此 `fitSpan.ts` 只求兩個把手的長度，並量測取整後與原曲線的最大距離。清理節點用最小平方法，一次處理數千個字仍在數秒內；刪除節點一次只處理少數曲線，改為搜尋所有長度（`searchSpan.ts`），結果不會比一條直線差。取整時選擇最能維持切線方向的整數座標：

- **加極值點**：在曲線凸出兩端至少 1 單位、離兩端至少 4 單位的極值處切開；TrueType 二次曲線的隱含節點視需要改為實際節點。若取整會讓平滑處轉折超過 2.5 度則不加。
- **清理節點**：移除重複點、直線上的把手與中間點，以及合併後與原曲線相差不超過 1 單位的節點（短曲線更嚴格）；兩端方向改變，或讓平滑處轉折超過 2.5 度的合併不做；起點、轉角、極值點與有名稱的點一律保留。
- **減少節點**（`src/lib/curves/simplify/`）：給匯入、描圖或轉檔後節點太多的輪廓。與清理節點不同，它不看原本的節點是不是多餘，而是重新畫一次：先找出不能動的地方（轉角、極值點、水平或垂直的平滑點、有名稱的點、直線），再用動態規劃找出中間最少需要幾段曲線。每段都以最小平方法擬合（Schneider 的作法加上 Newton 重新投影），兩端方向固定，把手取整後再量一次誤差。
  - 要省得越多，容許的誤差才越大；只能少一兩個節點時，必須幾乎完全相同，所以乾淨的輪廓幾乎不會被動到（毛筆風格的字體本來節點就多，會少半成到一成多）。「精確」到「簡潔」是每 1000 單位 0.25 到 6 單位，一開始是 1。
  - 折線的轉角與曲線切成的小段用轉折角與弦高分辨；點與點只差一兩單位的輪廓視為描圖，先去掉階梯再處理（`stairs.ts`）。
  - 靠近其他輪廓的地方只能動間距的四成，貼齊的地方不能動（`room.ts`）。
  - 節點結構相容的主板一起算：每個主板都符合才會合併，結果的節點結構一定相同。筆畫、元件與鎖定的輪廓不處理。
  - 編輯器裡先預覽，按「套用」才修改；擬合結果與容許誤差無關而會留著，所以拖拉滑桿時不必重算。字體總覽直接用一開始的值處理選取的字。
- **刪除節點**：Delete／Backspace 以一段三次曲線重新擬合，按住 Alt 則直接刪除、不補形狀。二次曲線以至少兩個把手重新擬合，把手之間為隱含節點（`src/domain/impliedPoints.ts`，匯出、預覽與工具都會讀取），把手不會往回走；結果超過四個把手的長串會分段，並在段與段之間補上實際節點。若沿原切線方向的結果相差超過 10 單位（例如刪除撇的尾端），改用不限方向的曲線，但須扣除新轉角的代價後仍接近一倍以上；原本平滑的節點若因此變成轉角，會改標為轉角。
- **平衡把手**：讓兩個把手佔各自到交點距離的比例相同，並保持曲線下的面積。把手超過交點太多，或結果偏離原曲線超過弦長 5% 時不處理。把手只需移動 2 單位以內時視為已平衡，因此執行一次後再執行不會有變動。

加極值點與清理節點會同時修改所有節點結構相容的 master 與中間圖層；清理時，每個圖層都不需要的點才會移除，有選取時只移除選到的點。刪除節點只改目前圖層，但結果的節點結構只取決於原本的結構，在各 master 刪除同一個點後仍然相容。

圓角（`src/lib/corners/`）同樣不重新擬合：直線與曲線在與圓弧相切處切開，中間接上圓弧，圓心由兩側的等距曲線求交得出。

- **半徑**：第一次帶入這套字體常用的半徑，之後帶入上次用過的。`fontCorners.ts` 在「圓角」第一次打開時平均抽 60 個畫好的字，逐一主板量測並快取；多數外角是直角時，改為 em 的 1%，並說明字體本身是直角。其他主板依各自量到的半徑等比換算，量不到就用相同的值。
- **放不下時**：相鄰的圓角共用一段邊，各自縮到剛好相接，筆畫末端因此成為半圓。只有某個主板相接時，會保留 3 單位左右的短線，讓各主板的節點結構一致。
- **外角、凹角與交接處**：由墨色（nonzero winding）判斷。凹角預設維持原樣，只有凹角明顯多半是圓的字體（交叉處也是圓的，如報隸）才預設一起做；多數圓體只有轉折內側是圓的，但轉折與交叉無法可靠分辨，做錯會把筆畫間的空隙填滿，因此不自動處理。兩個輪廓重疊或貼齊的角不處理，除非只選了那些角。
- **筆畫末端**：`findCaps.ts` 把總轉角約 180 度的幾段弧線視為一個末端，兩個角一起還原或都不還原；認不出來的維持原樣。重新做圓角時兩角半徑相同。
- **角旁邊的點**：離角 16 單位以內的平滑點會併入相鄰線段，否則圓弧會被它限制得過小；所有主板都能併才處理。
- **同一輪廓的相似圓角**：認出一個圓角後，形狀相近的（轉角差 8 度、邊長差 35% 以內）也一併視為圓角，方框的四個角才會一起還原。
- **安全限制**：還原的角離圓弧不超過 em 的 8%（常用半徑很大時放寬到直角所需）；會與相鄰點重合，或讓輪廓新產生自我交叉的角不處理。做圓角時，圓弧端點若與相鄰點落在同一處則合併成一點。
- **還原成直角**：兩端切線的交點取代圓弧。沒有選取時，半徑超過 em 的 6%（或常用、上次半徑的 1.3 倍，取較大者）的弧線視為筆畫的轉彎，不還原；選取後則不限。
- **連續調整**：在選取與輪廓都沒有變動時，下一個半徑由最初的輪廓重算，不會越改越偏。

筆畫等距（`src/lib/spacing/`）量的是筆畫之間的空白，不是中心或外框的距離：

- **量法**（`facingGaps.ts`）：畫許多條與排列方向平行的線，記下每兩筆直接相對的地方，空白取所有相對處的中位數；點和筆畫之間取較近的一端。斜的筆畫外框會重疊，明體橫畫末端有三角，這樣量都不太受影響。
- **一起解**（`evenSpacing.ts`）：每個能動的筆畫都放在上下鄰居的正中間，全部同時解，所以並排的兩點（平、立、羊）會一起到位。只有不到三成的長度相對時不算鄰居，例如月的鉤、立上面的點；兩個以上並排、夾在中間的點則算一排。
- **連在一起的不拆開**（`strokeJoins.ts`）：碰到或重疊的筆畫算同一塊，不看粗細。例外是筆畫可以沿著滑動的豎或外框：豎從頭到尾貫穿橫畫（王、書），或外框的邊比裡面的橫畫長（目、月）。豎的一端停在橫畫上，或只多出一小截腳（日的底橫），仍算連在一起。
- **誰會動**：碰到選取範圍邊緣的、外框、被貫穿的豎都不動；幾筆連成的一塊如果伸進鄰居之間（示的豎、春的㇏）也不動。點可以放在長筆畫之間，但不會推動長筆畫，所以音的第二橫留在原位；短橫不是點，仍算一般的筆畫。整個字可以全選再按：能動的筆畫會等距，不能動的留在原位；這時空白不一定全部相同，面板會說明，只有真的全部相同才說「已經一樣大」。
- **不動的情況**：看不出順序（氵的第三筆方向相反）、空白不夠分、移動後會碰到別的筆畫或失去原本的連接，都不移動並說明原因。
- **取整**：移動量取整數，相鄰的空白最多差 1 單位；同一高度的筆畫如果只差 2 單位以內，就移動一樣多，左右不會高低不齊。`contourBlocks.ts` 會用取整後的結果再算一次，直到不再變動，所以重按不會慢慢偏移；對齊也一樣。
- **拖曳時的吸附**（`gapSnap.ts`）：只在拖曳整個輪廓時作用，比對兩側的空白，以及同一排再過去一格的空白；引用的部件也算筆畫。和節點、參考線的吸附比較，取離指標最近的；按住 Ctrl 一樣會暫停。標示畫在離指標較遠的一端，免得被手指蓋住。
- 等距在視覺上不一定剛好，所以只由使用者下指令，不會自動調整，也只改目前的主板。

品質檢查不提示「缺少極值點」。以 18 套系統字體（約 50,000 字）實測，即使只算凸出 10/1000 em 以上者，圓體與行楷仍有 40% 與 37% 的字會被提示，屬於設計或轉檔方式的差異而非錯誤。

## 三、UI 與後端：追蹤但不跟進

編輯器 UI（Web Components）、WebSocket 通訊協定、Python 後端與 workflow engine 不嘗試同步；所需功能由 Kumiko 自行實作。fontra 的動向以其 `CHANGELOG.md` 為追蹤來源。

視覺化圖層為一個例外管道。Kumiko 的 `VisualizationLayerDefinition`（`selectionFunc`、`draw`、`screenParameters`、`colors` / `colorsDarkMode`）與 fontra 的 `visualization-layer-definitions.js` 結構相近，fontra 新增的圖層可移植其 `draw` 函式，並改用 Kumiko 的繪圖 context。

編輯工具同理：fontra 的工具以 `views-editor/src/edit-tools-*.js` 實作，Kumiko 為 `features/editor/tools/`。行為（拖拉語意、量測數學）可參照移植，但 UI 接線（toolbar、快捷鍵、圖層註冊）為 Kumiko 自有。已對照實作的工具如下表；量測 / 幾何數學抽為 `src/font/` 下的純函式，與 fontra 的 hit-tester 行為對齊但非逐行移植。

| fontra 來源                                  | Kumiko 對應                                                                  | 備註                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `views-editor/src/edit-tools-power-ruler.js` | `features/editor/measure/MeasureTool.ts` + `sceneView/layers/measurement.ts` | 改成指著就量粗細和間隔，見 [量粗細和間隔](measure-strokes.md)；只保留拖曳畫線的用法 |

## Baseline 版本

目前對齊的 fontra 版本：

| 項目   | 值                                         |
| ------ | ------------------------------------------ |
| commit | `eae93be5792e9cf3c1b8fbbc6218708f8f5974a6` |
| tag    | `2026.6.2`                                 |
| date   | 2026-06-11                                 |

更新 baseline 時，須同步更新本表與已移植檔案檔首的 SHA 註解。

## 已移植模組對應表

| fontra 來源                                   | Kumiko 檔案                                          | 備註                                        |
| --------------------------------------------- | ---------------------------------------------------- | ------------------------------------------- |
| `fontra-core/src/fit-cubic.js`                | `src/font/fontra-ported/fit-cubic.ts`                | 曲線擬合 + Newton-Raphson；依賴 `bezier-js` |
| `fontra-core/src/var-model.js`                | `src/font/fontra-ported/var-model.ts`                | VariationModel；省略未使用的 `sorted()`     |
| `fontra-core/src/discrete-variation-model.js` | `src/font/fontra-ported/discrete-variation-model.ts` | 省略未使用的 `getAllDiscreteLocations()`    |
| `fontra-core/src/var-funcs.js`                | `src/font/fontra-ported/var-funcs.ts`                | 相依                                        |
| `fontra-core/src/vector.js`                   | `src/font/fontra-ported/vector.ts`                   | 相依（全檔）                                |
| `fontra-core/src/set-ops.js`                  | `src/font/fontra-ported/set-ops.ts`                  | 相依（僅 `isSuperset`）                     |
| `fontra-core/src/errors.js`                   | `src/font/fontra-ported/errors.ts`                   | 相依（僅 `VariationError`）                 |
| `fontra-core/src/utils.ts`                    | `src/font/fontra-ported/utils.ts`                    | 相依（僅 iteration / math 子集）            |

## Re-sync 流程

fontra 發布新版本時，依下列步驟更新已移植的模組：

1. 於 fontra repo 執行 `git diff <baseline-sha> <new-sha> -- src-js/fontra-core/src/<file>.js`，逐檔檢視差異。
2. 將差異套用至對應的 `.ts` 檔，並維持 prettier 風格與本文件記錄的省略項。
3. 執行 `pnpm vitest run src/font/fontra-ported`，確認數值回歸測試通過。
4. 更新本文件的 baseline 表與各檔檔首的 SHA 註解。

## 資料模型演進的追蹤

fontra 的 `src-js/fontra-core/src/classes.json` 由其 Python `classes.py` 自動產生，為資料模型的 schema。比對此檔在新舊 SHA 間的差異，可快速判斷 variable font、kerning、axis 等資料模型是否新增欄位，作為評估跟進範圍的依據。
