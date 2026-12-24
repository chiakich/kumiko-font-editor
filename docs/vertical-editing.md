# 直排編輯（2026-12）

用文字工具時，工具列上方可以切換「橫排／直排」；屬性面板的 METRICS 卡片也有同一個開關。切換只影響畫布怎麼排，選擇依專案記在這個瀏覽器（`src/lib/preferences/writingDirection.ts`），不寫進專案，預設是橫排。

## 排列

- `buildPositionedGlyphs` 的 `isInColumn` 把同一串字往下排。每個字仍有自己的 `x`、`y`，所有工具本來就在字的座標裡工作，所以點、鋼筆、筆畫、剪刀、描圖底稿和意見都不必認識直排。
- 直排的字多一個 `PositionedGlyph.vertical`（字框的上緣、高度、上方的字距）。橫排沒有這個欄位，圖層與工具用它判斷，不另外傳方向。
- 欄的中線在半個全形寬。字依 advance 的一半置中，和 HarfBuzz 的直排原點相同；`test/vertical/column.test.ts` 拿匯出的字型給 HarfBuzz 排，位置要一模一樣。
- 直排不套連字；英文字母直立，不轉 90 度。
- 被編輯的字在畫面上不動，其他字繞著它移動（`useColumnViewport`）。打字時會跟著游標捲動，因為直排很快就超出畫面。

## 直排度量

- 存在圖層的 `verticalMetrics`（`height`、`origin`），每個主板各自一份，不會一起改其他主板。沒有設定時，高度是全形，原點依 `getVerticalPlace` 的順序：UFO 的 `public.verticalOrigin`、字型的行高。
- **上邊距、下邊距**是字框邊緣到外形的距離。外形不會動，改的是字框的位置（`origin`），所以改一邊，另一邊會反向改變；中文字都用同一個字高，這樣才不會不小心改到高度。真的要改高度時改「字高」，上緣不動。
- 外形的範圍取曲線真正的極值，含組件（`src/font/inkExtent.ts`）。
- 檔案：UFO 是 `<advance height>` 與 `public.verticalOrigin`；Glyphs 是 `vertWidth` 與 `vertOrigin`，後者從該主板的 ascender 往下算（`glyphsVerticalMetrics.ts`）。以前匯入、沒有讀進這兩個值的專案，原檔的值照樣寫回，直到有人在編輯器裡改它。

## 直排字形（`vert`）

- 其他字顯示直排字形；正在編輯的字一律顯示打開的那一個，否則改的和看到的會不同。這時畫布下方會說明直排用的是哪個字形，按「改直排的字形」換過去。點直排裡的標點，打開的就是看到的直排字形。
- 文字內容不變，只換 `editorGlyphIds`；切回橫排時還原成原本打的字。
- 對應取自啟用中的 `vert` 特性。沒有 `vert` 特性時找 `<字形名稱>.vert`，因為直排字形常常先畫好才加特性。特性存在但全部停用，就不換。

## 還沒做

- 英文與數字轉 90 度、直排內橫排。
- 直排度量不內插：變體之間的預覽用基準主板的值，欄位也不能改。
