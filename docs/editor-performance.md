# 編輯手感效能量測

2026-08-20 在 Chrome 實測編輯器主迴圈的量測紀錄。方法是 `PerformanceObserver` 監看 long task（>50ms，一幀預算是 16.7ms），並把 long task 的起始時間對回 pointer 事件，藉此判斷成本落在哪個階段。

**務必用 production build 量測。** dev build 的數字會誤導：同一個節點拖曳在 `pnpm dev` 下每個 `pointermove` 都是 60–70ms，在 `pnpm build && pnpm preview` 下則完全沒有 long task。開發時覺得卡不代表使用者會卡。

## 2026-12：大字型的捲動與編輯

用無頭 Chrome 跑 production build，專案是匯入的 14,562 字 OTF。數字是 long task。

| 動作               | 之前            | 之後  |
| ------------------ | --------------- | ----- |
| 捲動字符總覽       | 每次載入約 93ms | 無    |
| 搜尋一個字         | 105ms           | 53ms  |
| 進入編輯器（最長） | 347ms           | 117ms |
| 框選放開           | 315ms           | 76ms  |
| 方向鍵移動節點     | 53ms            | 無    |
| 平移畫布           | 297ms           | 無    |
| 從編輯器回總覽     | 61ms            | 82ms  |

平移與框選本身不慢，那約 300ms 是進入編輯器後品質分析剛好在這時把整套字型複製給 worker。原因與約定：

- **載入輪廓不重算清單。** 總覽、畫布與「放部件」視窗補載入幾何時傳 `geometryOnly`，`hydrateGlyphGeometry` 就不重建 `filteredGlyphList`。例外是使用者的篩選條件會讀輪廓（如路徑數）時。外部變更（其他分頁、同步）不可傳。
- **回到總覽時重建清單。** 編輯器裡的編輯與復原不會更新清單，所以 `setWorkspaceView('overview')` 補做一次；上表多出的時間就是這個。
- **補載入幾何時，記憶體裡的欄位優先。** 資料庫裡的字可能比未存檔的修改舊（例如剛換的顏色）。
- **`filteredGlyphList` 裡的字可能沒有最新輪廓。** 需要輪廓時要用 id 查 `fontData.glyphs`。
- **不要透過 immer draft 走訪所有字。** 每個字都會建立一個 proxy；改讀 `current`／`original`。
- **品質分析 worker 會記住字型。** 主執行緒只傳有變動的字（`wholeFont.ts`），第一次分批送。分析必須排隊，因為 worker 一次只握有一套字型。
- **只有匯出視窗才需要的檢查，開啟時才算。**

第一次框選仍有約 60–80ms，第二次就沒有；下方舊紀錄的「選取提交約 70ms」在這輪沒有重現成每次都付的成本。

## 2026-12：大字型的記憶體

production build，自製字型，43,000 字，每字約 100 個節點，單一主板。數字是垃圾回收後的 heap（含 ArrayBuffer），單位 MB。

| 時機                 | 頁面之前 | 頁面之後 | 分析 worker 之前 | 分析 worker 之後 |
| -------------------- | -------- | -------- | ---------------- | ---------------- |
| 匯入後               | 36       | 36       | –                | –                |
| 總覽捲到底           | 136      | 83       | –                | –                |
| 進編輯器、換 20 個字 | 587      | 165      | 495              | 144              |
| 再換 220 個字        | 601      | 177      | 495              | 144              |

之前進編輯器後，頁面和分析 worker 各留一份整套字型的節點物件。約定：

- **頁面不留整套字型的輪廓。** 要看整套字型時，從 IndexedDB 分批讀、用完就放掉（`wholeFont.ts`、`inspectGlyphs.ts`）。要記得「看過哪個版本」時，用編輯時間和 `WeakRef`，不要握著字物件。
- **worker 裡的輪廓存成數字陣列**（`glyphTransfer.ts`），讀 `paths` 時才還原成節點。每次讀都重新還原，同一個函式裡要用多次時先存成變數。
- **總覽預覽的快取有上限**（`overviewPreviewCache.ts`）。輪廓放掉後，那個字的預覽也不會再被用到。
- **沒有人等的分析直接跳過。** 43,000 字分析一次約 5 秒，比逐字看的速度慢，全部排隊會越積越多。

匯入時整套字型仍會一次放進記憶體，43,000 字的高峰約 750–770 MB，這次沒有改。

## 2026-08 的結果（production build）

測試專案：新建專案，先 122 字符、再加到 6,771 字符（接近真實 CJK 規模），單一 4 節點矩形。

| 動作                                 | 成本            | 判讀               |
| ------------------------------------ | --------------- | ------------------ |
| 拖曳節點（pointerdown、pointermove） | 無 long task    | 拖曳過程順暢       |
| **放開滑鼠（pointerup）**            | **62–72ms**     | 唯一穩定出現的卡頓 |
| **點擊節點（完全不移動）**           | **72ms**        | 與位置提交無關     |
| **點擊空白處（取消選取）**           | **117ms**       | 同上               |
| Undo ×5                              | 無 long task    | 順暢               |
| Cmd+S                                | 無 long task    | 順暢               |
| 編輯後閒置 4 秒                      | 無 long task    | 沒有延遲的重運算   |
| 平移／縮放畫布                       | 無 long task    | 重繪不是瓶頸       |
| Hand 工具點擊                        | 無 long task    | 對照組             |
| 回到字符總覽（6,771 字）             | 196 + 68 + 68ms | 換頁時的可見停頓   |

## 唯一的問題：選取提交約 70ms

每次用 Pointer 工具點擊畫布，pointerup 都會產生約 70–120ms 的 long task。因為任何拖曳都以一次選取開始，這個成本在編輯迴圈裡每次都會付。

**不隨字數成長**：122 字符與 6,771 字符量到的都是 66ms。CJK 規模的專案不會惡化，這點很重要。

已排除的原因（都實測過）：

- **不是 canvas 重繪**：平移縮放會重繪，卻沒有 long task。
- **不是 store action**：`updateNodePosition` 與 `updateNodePositions` 同步耗時都是 0–1ms。
- **不是多次 store 寫入**：以 phase-tagged subscriber 量測，pointerup 只有 1 次寫入。
- **不是 undo 快照**：`partializeTemporalState` 會走訪全部字符，本來是主要嫌疑，但成本不隨字數成長，假設不成立。
- **不是事件派發本身**：Hand 工具點擊同一個位置沒有成本。
- **不是 hit test**：long task 的起點永遠對齊 pointerup，pointerdown 沒有 long task。

剩下的範圍是 `PointerTool.handleDragEnd` / `handleClick` 之後、由選取變更引發的 render。程式化更新節點位置（不改變選取）不會產生 long task，這與「成本來自選取變更的下游 render」一致，但尚未用 profiler 確認到函式層級。

**下一步**：用 Chrome DevTools Performance 錄一次 pointerup，看火焰圖落在哪個 component 的 render。在確認之前不要改動——這輪已經有三個看似合理的假設（undo 快照、多次 store 寫入、canvas 重繪）被實測推翻。
