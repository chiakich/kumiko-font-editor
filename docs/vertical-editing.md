# 直排編輯（2026-12）

用文字工具時，工具列上方可以切換「橫排／直排」；屬性面板的 METRICS 卡片也有同一個開關。切換只影響畫布怎麼排，選擇依專案記在這個瀏覽器（`src/lib/preferences/writingDirection.ts`），不寫進專案，預設是橫排。

## 排列

- `buildPositionedGlyphs` 的 `isInColumn` 把同一串字往下排。每個字仍有自己的 `x`、`y`，所有工具本來就在字的座標裡工作，所以點、鋼筆、筆畫、剪刀、描圖底稿和意見都不必認識直排。
- 直排的字多一個 `PositionedGlyph.vertical`（字框的上緣、高度、上方的字距）。橫排沒有這個欄位，圖層與工具用它判斷，不另外傳方向。
- 欄的中線在半個全形寬。字依 advance 的一半置中，和 HarfBuzz 的直排原點相同；`test/vertical/column.test.ts` 拿匯出的字型給 HarfBuzz 排，位置要一模一樣。
- 直排不套連字；英文字母直立，不轉 90 度。
- 被編輯的字在畫面上不動，其他字繞著它移動（`useColumnViewport`）。切換方向時若它不在畫面裡，就把它移進來。打字時會跟著游標捲動，因為直排很快就超出畫面。

## 直排度量

- 存在圖層的 `verticalMetrics`（`height`、`origin`），每個主板各自一份，不會一起改其他主板。沒有設定時，高度是全形，原點依 `getVerticalPlace` 的順序：UFO 的 `public.verticalOrigin`、字型的行高。
- **上邊距、下邊距**是字框邊緣到外形的距離。外形不會動，改的是字框的位置（`origin`），所以改一邊，另一邊會反向改變；中文字都用同一個字高，這樣才不會不小心改到高度。真的要改高度時改「字高」，上緣不動。
- 外形的範圍取曲線真正的極值，含組件（`src/font/inkExtent.ts`）。
- 檔案：UFO 是 `<advance height>` 與 `public.verticalOrigin`；Glyphs 是 `vertWidth` 與 `vertOrigin`，後者從該主板的 `typoAscender` 往下算，沒有這個參數才用 ascender，和 glyphsLib 相同（`glyphsVerticalMetrics.ts`）。原點沒改過就保留檔案原本的數字。
- 以前匯入的專案只留著這兩個值、沒有讀進來，載入字形時補讀（`storedVerticalMetrics.ts`）。
- 主板之間的高度與原點會內插，畫布預覽和匯出的靜態字型都是；主板自己沒設定時以預設值參與計算。所有主板都沒設定就不寫。

## 直排字形（`vert`）

- 其他字顯示直排字形；正在編輯的字一律顯示打開的那一個，否則改的和看到的會不同。這時畫布下方會說明直排用的是哪個字形，按「改直排的字形」換過去。點直排裡的標點，打開的就是看到的直排字形。
- 文字內容不變，只換 `editorGlyphIds`；切回橫排時還原成原本打的字。
- 對應取自啟用中的 `vert` 特性，多個 lookup 依序套用（`verticalAlternates.ts`）。完全沒有 `vert` 特性時找 `<字形名稱>.vert`，因為直排字形常常先畫好才加特性；有特性就只看規則，停用的也不用名稱猜。
- 特性原文裡只要有一句 Kumiko 讀不懂（例如 `aalt` 的 `feature vert;`、`calt` 的前後文規則），整份就不會變成規則。這時只從原文讀 `vert` 區塊和它用到的 lookup 與 class（`rawVerticalRules.ts`），其他特性寫什麼都不影響。
- 讀不出結果的字不換，也不影響其他字：規則要看前後文、碰到 `ignore` 或連字、有 lookup flag，或各語言的結果不同。這行字裡有這種字時，畫布下方會說明，匯出的字型可能不同。
- 直排字距屬於字型實際排出來的字形。畫布和字距面板都用直排字形查字距，正在編輯原字時也一樣；面板會說明記在哪個字形上。

## 還沒做

- 英文與數字轉 90 度、直排內橫排。
