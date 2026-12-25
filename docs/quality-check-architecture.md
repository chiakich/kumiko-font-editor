# 自動品質建議標準

這套品質建議不是「字好不好看」的評分器，而是一套幫設計師維持整套中文字體一致性的量尺。它把設計中常靠經驗判斷的事情拆成可觀察的幾何特徵：字面邊界、字面比例、墨量、重心與對稱性。當某個字偏離這套字已經建立出的規則時，系統會把偏離處翻成可操作的建議。

核心目標有三個：

- 在設計前期建立可討論的字面規則，而不是只靠一個模糊的「平均字面框」。
- 在編輯單字時，用凍結的尺量正在改動的筆，避免設計師邊改邊失去整套字的參照。
- 在審稿時把注意力集中到最可能破壞一致性的字，而不是讓設計師逐字肉眼掃描。

## 設計依據

3type「中文字体解密组」報告指出，漢字真正的字面不是固定的平均框，而是由最外側的邊界筆畫定義。邊界筆畫又可分成兩類：

- **框架筆畫**：以線定義字面框，例如口框、左右直邊、上下橫邊。
- **樹枝筆畫**：以點或端部定義字面框，例如撇、捺、點、外伸端點。

因此，我們不把所有字丟進同一個框裡比較，而是先問：

- 這個字目前的真實外框在哪裡？
- 每一邊是框架筆畫，還是樹枝筆畫？
- 這種邊界在這套字裡通常會落在哪個範圍？
- 這個字的寬、高、墨量、重心，是否符合它的複雜度與結構？

這些問題讓品質建議更接近字體設計工作本身：它不是要求所有字一樣大，而是檢查不同外型的字是否遵守同一套設計邏輯。

## 它怎麼幫助設計

設計師可以把這套標準用在三個階段：

- **建立規則**：用固定尺字組和全字體統計觀察四邊常見範圍，決定這套字的框架筆畫、樹枝筆畫要靠近或遠離字身框多少。
- **即時校正**：編輯頁會把目前字的邊界與基準範圍畫在畫布上，並在「這個字 → 檢查」顯示「左側留白過多」「字面偏窄」「重心偏右」這類可操作建議。
- **批次審查**：品質檢查 modal 依離群程度排序可疑字，讓設計師優先檢查最可能破壞一致性的字。

這套系統特別適合找出「整體看起來不太對，但一時說不出哪裡不對」的問題，例如：

- 同樣是口框字，有的字框比其他字明顯外張或內縮。
- 複雜字應該比簡單字更飽滿，但某個字反而太小。
- 左右框架字看似對稱，實際 lsb 和 rsb 不平衡。
- 單字灰度比其他字黑或淡，排在文字裡會跳出來。

## 四把尺

品質建議體系有四把尺，另有只比同一個部件的「相同部件比較」（見下文）。前兩把只做**視覺參照**（畫布 guide），後兩把才進**離群評分**。這個分工是用優質商業字體校正後定下的（見「用優質字體校正」一節）。

### 固定尺字組（僅供畫布 guide，不進評分）

固定尺字組是我們從報告案例中人工挑出的參照字。它們用來描述「這套字自己如何處理典型外框」，畫在畫布上供設計師目視對照。

目前的字組定義在 `structureRuler.ts`：

- `enclosure`：四面框架字，如 `口 日 目 田 回 因 固 国 國 圖 圆 圓 圍 園 圜`。
- `horizontal-frame`：左右框架字，如 `日 目 自 白 由 甲 申 冒 昌 晶 胄 胃 吕`。
- `vertical-frame`：上下框架字，如 `一 二 三 正 王 旦 且 亘 亞 量 墨 置`。
- `branching-range`：樹枝外伸字，如 `永 木 米 人 大 天 井 并 兴 羊 美 義`。

建立固定尺時只做精確字元匹配：目前字體裡有這個 Unicode 字，就取它的幾何 sample；沒有就記為 missing。同一字元只取第一個 sample。匹配到的固定尺字少於 6 個時，不建立固定尺，系統退回全字體基準。

固定尺有兩種輸出：

- `ruler.baseline`：把匹配到的固定尺字丟進一般 baseline 流程，得到四邊 framing / branching 的常見範圍。編輯頁畫布分布帶會優先使用它。
- `ruler.groups[].box`：每組字各自取 `xMin/xMax/yMin/yMax` 的 median，得到該組代表外框。這可以支援後續更明確的分層 guide，例如顯示「四面框架字外框」或「上下框架字外框」。

**固定尺不再作為 radar 評分的統計基準。** 校正發現這是最大誤報源：字組只有十幾個高度同質的字，分布極窄（MAD 極小），拿去量任意「幾何上剛好有框架邊」的字時，正常設計差異會被放大成 z 值 10–20 的極端建議；連字組內的字（一、日、胄）也會被組內異質性誤殺，例如「一」的長寬比在 vertical-frame 組內天生就是極端值。優質字體上超過三分之一的字因此被列為可疑。

### 全字體基準

全字體基準回答「這套字目前整體長什麼樣」。它用所有漢字 sample 建立四邊分布：

- 每一邊分開看：left / right / top / bottom。
- 每一邊再依幾何分類分成 framing / branching。
- 對每組 bearing 計算 `count`、`mode`、`p10`、`p90`、`min`、`max`。
- 對左右兩邊都被判定為 framing 的字，另外計算 `lsb - rsb` 的 median，作為左右置中基準。

畫布上的 P10-P90 分布帶就是從這個基準轉出來的。它的優點是適用於任意字；缺點是如果整套字已經系統性偏掉，這把尺也會跟著偏。因此編輯頁會優先使用固定尺 baseline，固定尺不足時才使用全字體 baseline。它同樣只用於視覺參照，不進評分。

### 複雜度同儕尺

不是所有字都應該一樣寬、一樣高或一樣黑。簡單字和複雜字本來就有不同的字面尺度。因此 radar 不拿單字和全體直接比較，而是拿它跟複雜度相近的字比較。

複雜度定義為：

```ts
glyphComplexity = inkArea / strokeWidth / unitsPerEm
```

也就是**筆畫總長**。早期用墨水面積開根號，但畫太粗的字墨多，會被當成「更複雜的字」去跟更黑的字比；畫太細則相反。粗細錯誤因此被自己抵消，整字粗細差 20% 幾乎抓不到。筆畫總長不隨粗細改變，字會留在正確的同儕裡。

Noto residual 資料仍是用舊定義分窗建置的。residual 是相對值，改用新定義重建另一份參考資料實測，誤報與召回的差異都在 1 個百分點內，所以暫不重建。

`RadarStrata.windows` 會依複雜度排序後建立重疊滑動視窗：

- 視窗大小 `K = clamp(ceil(N / 3), 40, 150)`。
- 步長 `K / 3`，相鄰視窗約三分之二重疊。
- 每個字評分時找複雜度最近的視窗。
- 字位於排序端點、缺乏真正同儕時，會用 peer-mismatch 折扣收縮 z-score。

這把尺解決的是延伸性問題：例如「冒」可以比「二」更高，但如果同樣複雜度的字都在某個高度範圍內，單一字太高或太低仍值得檢查。

### 參考結構 residual 尺

參考字體尺回答的是「這個 Unicode 字本身，在成熟字體裡通常會相對同儕偏多少」。它不是把 Noto 或任何參考字體當成絕對形狀，也不是要求目前字體長得像參考字體。它只取一個相對值：

```ts
referenceResidual = referenceGlyphFeature - referencePeerMedian
expectedFeature =
  currentPeerMedian +
  [referenceResidual * referenceStyleScale .. referenceResidual]
```

期待值是一段**區間**，不是一個點：從「目前字體學到的幅度」到「參考字體的完整幅度」之間都算自然，超出任一端才算偏離。早期版本把 `confidence`（0.75）和 `referenceStyleScale`（方體約 0.7–0.8）連乘，等於打了兩次折，天生就窄的字（月、肖、胃）只補償到一半多一點，成為優質字體上最常見的誤報來源。現在 `confidence` 只當擬合權重，以及共同字不足、學不到 style scale 時的替代值。

也就是說，參考字體只提供「這個字相對同儕的自然偏移」。目前字體自己的整體風格仍由 `currentPeerMedian` 決定；`referenceStyleScale` 則從目前字體數千個共同字 robust fit，描述這套字沿用參考字逐字差異的幅度。一般方體可能接近 1，窄體或高度風格化字體可以自動收縮到接近 0，不用靠辨識字體名稱或預設「窄體模式」。

風格縮放只套用形狀類 residual。每個 feature 至少要有 100 個有效共同字，使用三輪 Huber IRLS 擬合通過原點的 slope，降低少量畫壞字與參考特例的影響；樣本不足時改用 `confidence`。系統也保存映射後 residual 的 robust error，作為 reference z-score 的額外尺度下限。這表示即使平均縮放可以對齊，只要兩套字在逐字決策上仍常不一致，reference 尺就會自動降低自信。

例如「人」如果在參考資料中比同複雜度字的視覺重心自然低 4% UPM，而目前這套字的同儕重心本來就整體偏低 5% UPM，系統會把「人」的期待重心放在約 -9% UPM。若設計師正在做一套重心偏低的字體，這個設計方向會被同儕尺吸收；「人」不會只因為低於幾何中央就全部被警告。只有當「人」比「目前字體風格 + 參考結構偏移」還要更低時，才會顯示重心偏低的建議。

資料介面是 `RadarReferenceData`。它支援逐字、逐 feature 的 residual，並可用 `confidence` 降低參考字體風格對目前設計的影響。目前支援的 feature：

- 形狀類：`face:widthRatio`、`face:heightRatio`、`ink:toFace`、`gap:x`、`gap:y`
- 放置類：`balance:centroidX`、`balance:centroidY`、`bearing:left/right/top/bottom`

邊距 residual 有兩個特殊約定：

- **不分筆畫類型**：radar 的 bearing feature 帶幾何分型後綴（`bearing:left:framing`），但分型會隨畫壞的輪廓共變，參考資料以「邊」為鍵（`bearing:left`），評分時自動對應。
- **以 UPM 正規化儲存**：參考字體與目前字體的 UPM 可能不同，載入評分時乘回目前字體的 `unitsPerEm`。

建置 residual 時，若某字所在複雜度視窗的 cohort 統計樣本不足（少於 20），會退回同視窗不分 cohort 的統計。這很重要：極端字（弓、㓁、部件字形）常落在稀有 cohort，卻正是最需要 residual 的字。

**形狀與放置適用不同的信任規則**（見「Radar 怎麼產生建議」）。形狀 residual 經目前字體的 style scale 與映射誤差校正後，可直接平移期待值；放置決策（部件靠邊還是置中、留白分配）仍帶有各家排印慣例，單一參考字體不足以定罪——例如 Noto 的「片」右邊距留到 230/1000，兩套優質 TC 字體都只留 56–93。

若某個字或 feature 沒有 reference residual，系統退回複雜度同儕尺。

目前預設資料是 `public/quality-reference/noto-sans-cjk-tc-regular-radar-residuals.json`，由 Noto Sans CJK TC Regular 離線產生。資料檔收錄約三萬個 Noto 漢字 sample，輸出 30,289 個逐字 residual entry，`defaultConfidence` 設為 `0.75`，讓參考字體只提供結構偏移，不會完全覆蓋目前字體自己的風格。重建指令是：

```bash
pnpm data:quality-reference [font-path-or-url] [output-json]
```

不提供參數時，script 會從 Noto CJK upstream 下載 `NotoSansCJKtc-Regular.otf`，並寫回預設 JSON 路徑。Worker 透過 `getDefaultRadarReferenceData()` 載入這份靜態 JSON；載入失敗或資料缺某個字時，品質分析照常進行，只是不使用 reference residual 校正。這維持了文件原本的界線：編輯頁不即時計算整套參考字體，runtime 只讀一份預先算好的相對值。

## 幾何怎麼取樣

品質分析只攤平一次字形幾何，之後所有特徵都從同一份 sample 取得。

流程如下：

1. 主執行緒用 `resolveFontGlyphs(fontData)` 把 store glyph/layer 轉成純資料 `ResolvedFont`。這是唯一能碰 store 的步驟。
2. Worker 執行 `runPopulationAnalysis(resolvedFont)`。
3. `buildFontGeometrySamples` 走訪所有漢字 glyph，但略過 `艹`、`宀`、`扌`、`灬` 這類**部件字形**（`isPartFormCharacter`）。它們天生偏向一側、不會單獨出現在內文，早期版本的風險榜前十名常有一半以上是它們。
4. 每個 glyph 的 component 遞迴展開，closed path 轉成 polygon。
5. 同一份 polygon 產出：
   - `bounds`：真實外框。
   - `sides`：四邊 framing / branching 分類與 bearing。
   - `ink`：墨量、重心、平均筆畫粗細、投影空帶。

這樣可以避免結構分析、radar、墨量分析各自攤平一次，尤其大字體不會在主執行緒反覆卡住。

## 四邊怎麼分類

單字四邊的 framing / branching 是從幾何推導，不看字名，也不看固定字組。

`structureMetrics.buildSidesFromPolygons` 的步驟：

1. 取得 glyph 的真實外框 `bounds`。
2. 對每一邊取一條邊界帶，寬度為 `UPM * 0.018`。
3. 收集落在邊界帶內的 polygon 點。
4. 計算這些點沿該邊方向覆蓋了外框邊長的比例，稱為 `coverage`。
5. `coverage >= 0.55` 視為 **框架筆畫**，否則視為 **樹枝筆畫**。

bearing 的座標定義：

- left = `bounds.xMin`
- right = `advance - bounds.xMax`
- top = `bodyBox.top - bounds.yMax`
- bottom = `bounds.yMin - bodyBox.bottom`

這個分類回答的是「這個字的某一邊目前看起來像框架還是樹枝」，不是「這個字語意上屬於哪種結構」。

## 怎麼知道字是哪種外型

目前有三種判斷來源，它們的角色不同：

- **固定尺字組的外型**：人工策展。`enclosure` / `horizontal-frame` / `vertical-frame` / `branching-range` 是根據報告案例選出的參照集合，程式不自動判斷它們應屬於哪一組。
- **單字四邊的筆畫類型**：幾何推導。每個 sample 的 left/right/top/bottom 都會用 edge-band coverage 判定 framing 或 branching。
- **包圍結構語意分類**：radar 會讀 GlyphWiki 組成資料建立 `enclosureCharacters`。若某字語意上是包圍結構，`collectGlyphFeatures` 會把它四側視為 framing 來做 cohort，避免輪廓畫壞時分組也跟著漂移。這只影響 radar 分組，不改寫 `sample.sides` 的幾何結果。

也就是說，固定尺是「已知參照字」（畫布 guide 用），而品質建議是「複雜度同儕統計 + 目前字幾何側邊分類 + 語意結構輔助分組 + 參考結構 residual」。未來若要讓更多字自動進入 ruler group，應該新增一層結構分類器，例如 GlyphWiki/IDS 結構、radical/包圍件、幾何驗證，而不是在 `qualityRadar` 裡硬塞字名規則。

## Radar 怎麼產生建議

`qualityRadar.collectGlyphFeatures` 會把每個 sample 轉成四類特徵：

- **boundary**：四邊 bearing，key 形如 `bearing:left:framing`。同時用對側類型做 cohort，避免左框右枝和左右皆框的字混在一起。
- **proportion**：`face:widthRatio`、`face:heightRatio`。依左右／上下框架數分 cohort。
- **ink**：`ink:toFace`、`ink:toEm`、`ink:stroke`、`part-stroke:x` / `part-stroke:y`。
- **balance**：`bearing:symmetryH`、`balance:centroidX`、`balance:centroidY`。

早期的 `face:aspect`（字面長寬比）已移除：寬與高各自有尺，它只是重複；而「一」的長寬比高達 9:1，筆畫粗細差一點就變成極端值。參考資料檔仍保留這個欄位，評分時忽略。

proportion 另含**投影間隙** `gap:x` / `gap:y`：把輪廓線段投影到軸向 bin，取字面內最寬「無墨空帶」相對字面的比例（封閉輪廓在某列有墨，邊界必穿過該列，故無線段跨越＝真空帶）。左右／上下部件被拉開時，外框、邊距、重心可能都不動，只有這個特徵會動——它是整字聚合特徵抓不到的失效模式。州、三這類天生大間隙的字由 style-adapted reference residual 吸收。

大多數字的投影間隙剛好是 0（優質字體約 80–99%），一般的 MAD 會變成 0，任何有間隙的字都會被判成極端。因此過半同儕同值時，尺度改由**真的有間隙的那些字**估計；而間隙為 0 只表示投影有重疊，看不出擠不擠，所以間隙特徵只提示「太開」，不提示「太擠」。

ink 裡直接量粗細的有兩個：

- `ink:stroke` 是**平均筆畫粗細**。把每個實心輪廓看成一條兩端收筆的長條、每個挖空看成把長條接回成環，用面積與周長就能解出筆寬，不需要辨識筆畫。
- `part-stroke:x` / `part-stroke:y` 是左右或上下兩個部件的**粗細比**，用來找「複製來的部件沒有跟著調粗細」。它先跟相同左部件／上部件的字比，樣本不足再退回同軸結構。

這兩個特徵沒有參考字體 residual，而字形天生就有差異（點多的字偏粗、框多的字偏細），所以 `|z|` 會先扣 0.5 再計分。

早期的 `ink:spreadX` / `ink:spreadY`（墨水分布寬度）已移除：它沒有參考資料可以校正，也給不出設計師能動手做的建議，在優質字體上幾乎只產生誤報。

proportion 也含**語意部件介面間距** `part-gap:x` / `part-gap:y`。`partSpacingMetrics.ts` 從 GlyphWiki 直接組成資料辨識兩部件的左右／上下配置，以語意分界將攤平輪廓分到兩側，再沿兩部件共同覆蓋的 64 條 scanline 計算相向邊緣距離，取中位數正規化到字面。它跟全域投影空帶的差別是：少量橫筆跨過部件介面時，其他 scanline 仍可量到真正間距。

第一版只處理兩個直接部件，且只對可信的正向空隙提示「太開」。攤平商業字體沒有 component lineage，contour-centroid 分件對互相穿插的部件仍可能把跨界筆畫分錯側；負間距／擁擠提示要等 raster mask 分件後才啟用。

部件介面間距使用兩層基準：

- **批次檢查**：優先和相同左部件／上部件的字比較，樣本不足退回同軸結構。因單一參考字體沒有這項 residual，peer z 另做保守收縮，避免成熟字體的天然部件差異變成誤報。
- **編輯即時檢查**：母體快照保留同一 glyph 的 `partSpacing`，目前字和編輯前快照直接比較。這條 `basis: 'baseline'` 的尺不必猜「語」天生應留多少空間，能對小幅部件移動保持敏感。整體調粗細時相向邊緣也會移動，所以比較前會先扣掉兩側筆寬的變化，避免把「調細」說成「部件拉開」。

### 相同部件比較

`samePart.ts` 把每個兩部件字拆開，拿「清」的氵去和「河」「湖」「海」的氵比三件事：**筆畫粗細**、**外側邊界**（左邊部件的左緣、右邊部件的右緣，上下亦同）、**位置**（左右結構看高低，上下結構看左右）。理由的 `basis` 是 `same-part`，key 形如 `same-part:stroke:horizontal:0`，參照字就是同部件裡最接近中位數的幾個字。

直接比會有兩種誤報，所以：

- 部件會隨另一半的繁簡變細、變窄，比較前先扣掉這個趨勢（斜率取最簡三分之一與最繁三分之一的中位數差）。沒扣時，誤報集中在灤、瀛、嶺這類字。
- 部件大小明顯不同時（`|z| ≥ 2.5`），不是刻意換了寫法，就是分件分錯，這個部件整個不比。部件大小本身也因此不拿來提示。
- 一個部件從旁邊包住另一個時（启、唇、起），兩者在排列方向上會重疊過半，被包住的部件本來就不在平常的位置，所以不比**位置**。
- 最繁的一成字裡部件會比趨勢更細，最簡的一成則更粗，所以那兩端不提示這個方向的**粗細**。沒排除時，戇、憲、勵會排在清單最前面。

另外，少於 12 個字使用、或在這套字裡本來就畫得很不一致的部件不比。`|z|` 先扣 0.5 再計分。以 11 套字型量測，成品字型的可疑字多 0.1–0.6 個百分點；單一部件粗細差 20% 時，抓到的比例從 14–79% 升到 51–94%（Akifont 原本就有九成）。

挖空輪廓一律跟著它所屬的實心輪廓分到同一側，否則「貝」裡的空格會被分到上方部件，間距與粗細都會算錯。

### Raster mask 分件原型

`rasterPartSpacingMetrics.ts` 提供 128×128 occupancy mask 原型。它把封閉 contour 填入 mask，以 GlyphWiki 語意分界切成兩側，逐列／逐欄量最近墨點，同時計算兩側墨群質心分離度。跨界筆畫在局部只會成為 gap 0，不會像整條 contour 分錯部件時產生巨大負間距。

校正 harness 可用以下環境變數切換或同時比較：

```bash
QUALITY_PART_SPACING_METHOD=raster QUALITY_CALIBRATION=1 pnpm vitest run test/qualityCheck/radarCalibration.test.ts
QUALITY_COMPARE_PART_SPACING=1 QUALITY_CALIBRATION=1 pnpm vitest run test/qualityCheck/radarCalibration.test.ts
```

目前比較結果：

| 字體      | contour suspect | raster suspect | contour 負間距 |  raster 接觸字 |
| --------- | --------------: | -------------: | -------------: | -------------: |
| LINE Seed |           1.66% |          1.65% |   365 / 10,540 | 4,691 / 10,540 |
| 金萱      |           2.40% |          2.33% |   864 / 10,963 | 4,087 / 10,963 |
| Road Font |           3.21% |          3.43% |    567 / 6,758 |  3,679 / 6,758 |
| 中明體    |           3.82% |          3.88% |   413 / 14,404 | 4,444 / 14,404 |

raster 對所有有語意配置的字都能產生量測，也完全消除負 gap；但 31–54% 的字有跨界筆畫，純 gap 中位數常為 0。加入墨群分離度後，±1% UPM 位移在五個校正 face 都達到既定 80% suspect／正確理由門檻，中明體較弱的一個 face 為 166/200 suspect、178/200 正確理由，仍低於 contour 的 200/200。

因此 production 目前仍使用 contour gap；raster 保留為第二訊號原型。下一步較合理的方向不是直接替換，而是：即時編輯時按需用 separation 捕捉互相拉遠、用 touching ratio 的增量捕捉互相擠近；批次檢查則要先做帶完整部件框 seed 的 watershed／distance assignment，再校正天然跨界筆畫。

`bearing:symmetryH`（lsb−rsb 置中檢查）只對語意包圍字或四邊皆框架的字收集。阝部、匚框這類「單側框架、設計上本來就不對稱」的字不適用置中規則，早期版本因此大量誤殺（陋、賾、除）。

每個 feature 的比較基準是**複雜度同儕視窗**（每個 feature/cohort 至少 20 個樣本才成立），若該字有 reference residual，再依特徵類別套用不同的信任規則：

- **形狀類**（`face:*`、`ink:toFace`）：以 `[residual × style scale, residual]` 的區間取代同儕中位（`basis: 'reference'`），並以映射誤差擴張不確定範圍；落在區間內不算異常，超出時取偏離較小的一端。這讓「冑本來就窄」仍能得到結構校正，但 Road Font／中明體不必完整沿用 Noto 的逐字寬度振幅。
- **邊距**（四邊 bearing）：**兩把尺同向才算異常**——同儕 z 與 reference z 同號時取 |z| 較小者，異號時歸零。單一參考字體的排印慣例（部件置中方式、特定字的留白分配）不足以定罪，天生放置特殊的字也不因偏離同儕被誤殺。
- **重心**（`balance:centroid*`）：先把每個字的 reference residual 扣掉，再和**同樣扣過**的同儕比。直接比會有兩個問題：同儕天生的重心高低差混進尺度，尺變得太鬆，「一」上移 8% 也常看不出來；反過來，天生偏高偏低的字又容易被誤報。沒有 residual 的字退回一般同儕比較。

**天生越特別的字，尺越鬆。** 「一」「月」「民」這類字離同儕很遠，參考字體說得出方向，說不準幅度。因此使用 residual 時，尺度會再併入 `0.35 × |residual|`（平方和開根號）。residual 小的字幾乎不受影響，「下」平移 6% 照樣抓得到。

cohort 湊不滿 20 個樣本時，邊距、間隙與字面墨量會退回同視窗**不分框架型**的統計，並把 z 乘 0.8。比較對象混了不同外型，結論要打折，但對剛起步的字庫來說，粗一點的尺比完全不量好。

統計使用 robust median / MAD，並針對偏態分布使用 double-MAD：高於 median 與低於 median 各自有尺度。這是因為邊距分布常常不是對稱鐘形分布，單一尺度會高估長尾側、低估短尾側。

尺度取 MAD 與 P10／P90 推得的值中較大者。MAD 只看中間一半的字，遇到「多數字很整齊、一成多的字自然不同」的分布會嚴重低估；加上這條後，落在同儕中間八成的字通常不會被提示。放大以 MAD 的兩倍為限：一批字同時畫壞時，它們自己會把 P10／P90 撐開，不設上限就會互相掩護（15% 的字一起右移 10%，黑體只抓得到約一成；有上限時約九成）。

尺度另有**感知下限**（scale floor）：母體高度一致時 MAD 會縮到肉眼無法分辨的量級，把毫無視覺意義的差異放大成極端 z 值。邊距下限 1% UPM、置中與重心偏移 1.5% UPM、比例類 1%、筆畫粗細 0.1% UPM、部件粗細比 0.03。低於這些量級的偏差在字身框尺度下難以目視分辨，不產生建議。

peer-mismatch 折扣（字的複雜度離視窗中心越遠，z 越收縮）只適用尺寸類特徵（boundary/proportion/ink）：延伸性讓字面大小、邊距、墨量本來就隨複雜度變動，複雜度不匹配才會讓比較失真。balance 維度不折扣——置中與重心不隨複雜度共變，簡單字也該放對位置，而且畫壞的字複雜度本身常是偏的，折扣會遮蔽它的置中錯誤。

評分規則：

- `|z| > 2` 才列為 reason。
- `|z| >= 2.5` 才計入維度離群。
- 單一 feature 的 `|z|` 封頂為 8，避免極端字以天文數字霸佔排序。
- 總分 `score >= RADAR_SUSPECT_SCORE`（1）才算可疑字。modal 排名、範圍檢查的離群數，以及編輯頁卡片的橘色標籤都用同一條線；未達門檻的輕微差異在卡片上仍會列出，但標示為可以不處理。
- 同一維度多個 feature 只取最大偏離計分，避免「字面偏小」同時疊加邊距、比例、密度造成重複懲罰。
- `RadarReason.basis` 會標記建議來自 `peers`、`reference` 或 `baseline`，UI 文案會顯示「複雜度相近的字」、「參考結構校正值」或「編輯前的字形」。

`radarAdvice.ts` 再把工程向 reason 翻成設計師可讀的語句，例如：

- 左側留白比複雜度相近的字多：將左側筆畫往左延伸或整體左移。
- 以參考結構校正後來看，字面偏窄：將字面寬度拉寬。
- 左右皆框架筆畫的字未視覺置中：依 `lsb - rsb` 差值建議整體平移。
- 左右部件相向邊緣的間距比編輯前偏開：將左右部件互相靠攏。

## 用優質字體校正

演算法的門檻與信任規則不是拍腦袋定的，而是用已知高品質的商業字體回歸出來的。校正 harness 在 `test/qualityCheck/radarCalibration.test.ts`，預設優先讀 `test_glyphs/good_quality_font/`，不存在時退回 `test_glyphs/`；也可用 `QUALITY_CALIBRATION_FONT_DIR` 指定目錄。OTF/TTF 由 opentype.js 直接讀取；TTC 則由 `calibrationFontFaces.ts` 使用專案 Pyodide 內附的 fontTools wheel 離線拆出每個 face，再走同一條取樣管線。所有 face 都會轉成與編輯器相同的 `GlyphGeometrySample`，走真正的 `computeRadarFromSamples`：

```bash
QUALITY_CALIBRATION=1 pnpm vitest run test/qualityCheck/radarCalibration.test.ts
```

報告輸出 suspect 比例、各 feature/basis 的誤報分布與 top suspects，可另設 `QUALITY_CALIBRATION_REPORT_DIR` 寫檔。字體檔不進版控，CI 自動跳過。

兩個量測目標：

- **誤報率**：優質字體被列為可疑的比例要低。
- **召回率**：把正常字做歪（移動、縮放、調粗細、拉開部件），重算幾何後應該被抓到。

harness 會檢查整體右移 6% UPM、字面縮小 15%、gap 拉到字面 30%、粗細 ±25%，以及依語意分界把兩側輪廓各外移 1% UPM，五項都要求 80% 以上。

最近一次調整以四套字體調參數（翔鶴黑體、金萱、宋體 TC、冬青黑體），另外四套只用來驗收（蘋方 TC、ヒラギノ明朝、ヒラギノ丸ゴ、圓體 TC）：

| 量測                                        | 調參字體，前 → 後   | 驗收字體，前 → 後   |
| ------------------------------------------- | ------------------- | ------------------- |
| 誤報：modal 可疑字                          | 1.5–3.2% → 0.6–1.3% | 1.8–2.8% → 0.5–1.1% |
| 誤報：編輯卡片橘色標籤（未編輯的字）        | 12–20% → 0.6–1.3%   | 11–16% → 0.5–1.1%   |
| 誤報：1–3 畫的字被列為可疑                  | 10.7% → 0.4%        | 10.8% → 1.6%        |
| 誤報：4–5 畫的字被列為可疑                  | 9.3% → 1.0%         | 10.8% → 0.8%        |
| 召回：整字細 20%                            | 4% → 77%            | 4% → 81%            |
| 召回：整字粗 20%                            | 7% → 81%            | 8% → 86%            |
| 召回：單一部件粗 30%                        | 15% → 72%           | 16% → 79%           |
| 召回：簡單字上下移 8% UPM                   | 87% → 98%           | 87% → 99%           |
| 召回：整體左右移 4% UPM                     | 81% → 74%           | 87% → 78%           |
| 召回：字面縮小 6%                           | 81% → 65%           | 79% → 74%           |
| 召回：部件拉開 3% UPM（批次，無編輯前基準） | 43% → 33%           | 46% → 36%           |

最後三列是代價：誤報變少的同時，小幅改動也比較不容易進榜。左右移 6%、縮小 10% 平均仍有九成以上會進榜。編輯時有編輯前基準，部件拉開 1% UPM 仍有約 95% 會提示。

已知限制：

- 筆畫粗細對比強的字體，粗細 ±20% 的召回較低（明朝約四成、宋體約五成、金萱約七成）。
- 單一筆畫移位幾乎抓不到（移 4% UPM 只有約一成），因為所有特徵都是整字或部件層級的聚合值。
- 字數未滿 300（`RADAR_RELIABLE_SAMPLES`）時許多 cohort 還湊不滿；60–100 字的召回約五到六成，30 字約三成。UI 會提示「沒有提示不代表沒有問題」。
- 重疊而未合併的筆畫，墨量會重複計算。
- 「民」「月」這類字的左側留白各家習慣差很多，仍會在少數優質字體被列為可疑。

修改評分邏輯時應重跑校正，確認兩個數字沒有回退；也要看一次風險榜前幾名的圖，比例正常不代表排在最前面的字合理。

## 輪廓問題：標在畫布上的規則檢查

和上面的尺不同，這裡只說「一定是錯的」。`outlineFaults.ts` 找出問題，畫布、「這個字 → 檢查」與品質檢查 modal 用同一份結果；`fixOutline.ts` 負責修正。

| 規則               | 條件                                                                                       | 修正               |
| ------------------ | ------------------------------------------------------------------------------------------ | ------------------ |
| 輪廓沒有接起來     | contour 沒有封閉；擋住送出，不能忽略                                                       | 缺口 50/1000 em 內 |
| 多出來的碎片       | 長寬都不到 4/1000 em，或不足以圍出面積                                                     | 刪除（有名稱不刪） |
| 兩個點疊在一起     | 相鄰兩個 on-curve 點在同一位置，中間沒有曲線                                               | 留一個             |
| 線條折返出一根刺   | 兩條直線原路折返（6° 內），寬度不到 1 單位                                                 | 刪除刺尖           |
| 差一點就水平或垂直 | 長 200/1000 em 以上的直邊差 1 單位以內，兩端的鄰邊都完全垂直於它，且附近有一條完全平直的邊 | 拉平               |
| 輪廓沒有挖空       | 整條邊沿途都在同方向的墨裡，被一個較大的輪廓包住，而且裡面沒有別的輪廓                     | 反轉方向           |
| 同一個輪廓疊了兩份 | 形狀、位置都相同（容許 1 單位）                                                            | 拿掉一份           |

幾個容易踩的坑：

- **OTF 匯入會在接縫重複第一個點**，每個輪廓都有，不能當成疊點。
- 判斷包含時要用真正的 winding，不能比 bounding box。只取角點也不夠：一筆橫跨兩筆時，角點都在墨裡，中段卻露在外面。
- 主板結構相同時，點在其中一個主板重疊是正常的（例如細體的襯線縮成一點），所以除了「沒接起來」和「差一點就平」以外，每個主板都有才算。例外是只在一個主板方向相反的內框：它在別的主板是洞，在這裡不可能是墨，所以會提示。開著其他主板時也會提示是哪個主板有問題，並可以直接過去（`findTurnedElsewhere`）。
- 兩份相同的洞會把洞填回去（winding 變成 -1），和「看起來像只有一份」不同，歸在互相影響的一類。
- 忽略記錄的 key 是形狀加上它在字框裡的位置，而不是 node id：移動整個字或重新載入後仍然有效，同一字裡別處的相同問題則各自提示。會改變墨跡的重複輪廓另外記，不會因為忽略過無害的那種而被藏起來。

### 修正怎麼保證安全

`planOutlineFix` 一次算出所有會一起改的主板，再決定要不要給「修正」按鈕：

- 用 index 而不是 id 對應各主板，連中心線筆畫也在內，並且只做一個決定（例如刺的兩側要不要合成一點，要每個主板都重合才合）。逐一主板各自判斷，曾讓細體剩 4 點、粗體剩 6 點。
- 改完後把結果重新讀回來比對：疊點與接合不能動到任何曲線，拉平最多移動 1 單位，刺只能少掉那兩條線，挖空後那一塊必須真的是空的。
- 主板原本相容，改完也要相容。
- 任何一個主板裡鎖定的輪廓都不能動到。標示照樣出現，但說明要先解鎖。

任何一項不成立就不給按鈕，只說明怎麼手動處理。

### 誤報校正

以本機 32 套主流中日文字體各 1000 個漢字量測，每 1000 字的命中數：

| 規則               | 命中 0 的字體 | 其餘字體                                   |
| ------------------ | ------------- | ------------------------------------------ |
| 輪廓沒有接起來     | 32            | —                                          |
| 多出來的碎片       | 31            | BIZ UD 明朝 1                              |
| 兩個點疊在一起     | 29            | ヒラギノ明朝 7、魏碑 2、蘭亭黑 1           |
| 線條折返出一根刺   | 30            | 蘭亭黑 17（256 UPM，真的有折返）、圓體 2   |
| 差一點就水平或垂直 | 27            | ヒラギノ角ゴ 3、明朝 2，冬青、黑體、圓體 1 |
| 輪廓沒有挖空       | 32            | —                                          |
| 同一個輪廓疊了兩份 | 32            | —                                          |

試過而放棄的規則：只比 bounding box 的方向檢查（每套字體 228–498）、接近平滑但不平滑的接點（最高 1000）、相距 1.5 單位內的點（最高 506）、不看鄰邊的近似水平（最高 760）、含曲線的刺（最高 160）。放寬任何門檻前請重新量測。

這張表不代表所有字體都是 0。數完本機 357 個字體面的所有字（含拉丁、韓文、符號，每個最多 2 萬字，共約 160 萬字形）後，有 16 個字體面整套都是某種做法，每 1000 字的命中數：

- 差一點就水平或垂直：AppleGothic 53（只算漢字 189）、BM Hanna 系列 33–42。
- 兩個點疊在一起：New York 與 DIN Alternate 264、SF 系列數套 48–73、儷宋 48。
- 多出來的碎片：Chalkduster 290。
- 線條折返出一根刺：Bradley Hand 33。

12 套 variable font 和其他主板一起比對後，沒有一套達到門檻。

所以另有一條整套字體的門檻（`faultHabits.ts`）。某種問題很多字都有，就當成這套字的做法，不再標示：

- 只適用於碎片、疊點、刺、差一點就平這四種。擋住送出的問題永遠會標。
- 至少 200 個有輪廓的字形、30 個字有這種問題，而且超過 3%，才算是做法。之後要降到 2% 以下（或不到 20 個字、150 個字形）才恢復標示。只用一條線時，字數一增加標示就忽有忽無。
- 全部的字都數，不抽樣；和其他主板比對的方式與單字檢查相同（New York 只看一個主板時每 1000 字 264，一起比對後只有 15）。
- 在本機改過、還沒送出的字不算，否則一個人同一批的失誤會讓規則自己安靜下來。
- 數完之前不標這四種，也不說「良好」，以免標示出現一下又消失。字形太少的專案不必數，立刻就標。
- 卡片與品質檢查會寫出「300 個字裡有 45 個」，並可以選「還是要標出來」。這個選擇和上次數的結果存在瀏覽器的專案 UI 狀態（`faultHabits`），不屬於字體。

`useFaultHabits` 在真的有這類問題要判斷時才開始數，在主執行緒分段做，每段不超過 8 ms。還沒載入的字形由 `wholeFont.ts` 從 IndexedDB 補齊，與母體分析共用同一份快取。

同一批字體（每個取 800–1000 字）也拿來驗證修正：把 2966 個提供的修正全部套用，再用獨立的讀取與點陣比對，沒有任何一個改壞形狀（12 套 variable font 同時檢查各主板）；另有 4 個刺因為無法保證安全而不給按鈕。改動 `fixOutline.ts` 後請重做這項驗證。

## 編輯頁怎麼使用這把尺

編輯頁 insight 的設計是「凍結的尺量動的筆」：

- `GlyphInsightProvider` 對全字體基準做 2 秒 debounce，丟 worker 計算。這讓正在編輯的筆畫不會每動一下就改變基準。
- 單字 sample 則做 150ms debounce，在主執行緒即時計算。
- `evaluateSampleAgainstRadar` 用凍結的 `radar` 評估目前 sample。
- `radar.partSpacingBaselineByGlyphId` 保存母體快照中的同字部件間距；`GlyphInsightProvider` 在切入該字時凍結這個值，後續母體 refresh 不覆寫，直到切換字形才換尺。小幅移動因此不必等到偏離全字體同儕才提示。
- `CanvasWorkspace` 透過 `buildStructureGuideModel` 把 baseline 轉成 `SceneModel.structureGuide`，由 `src/sceneView/layers/structureGuide.ts` 畫 P10-P90 帶。
- 圖層顯示由 model 欄位存在與否控制，不走 `setLayerVisible`。

這讓設計師可以邊改字邊看到它和設計標準的距離，而不是只能在改完後回 modal 批次檢查。

## Lint 看完它說要看的字

「整套字體」和「本次變更」都會看範圍裡的每一個字，包括不在記憶體裡的。`inspectGlyphs.ts` 從 IndexedDB 每次讀 100 個字，檢查完就放掉，只留下結果；每個字的結果依編輯時間快取，再開一次只重看改過的字。讀不到或檢查時出錯的字會寫在清單上方，不會悄悄略過，其他字照樣檢查。阻擋的問題排在最前面，每組裡也是。混排、灰度面板仍只用已載入的字。

20,000 個字重新載入後第一次檢查約 8.5 秒，記憶體最多多用約 160 MB，最長的一次佔用約 54 ms。

送出視窗在檢查完之前不能送出，並顯示檢查到第幾個字；有字沒檢查到時會說明，但不擋。有阻擋問題時，送出按鈕改成打開品質檢查。

## 模組分層

品質檢查仍分成三種分析典範，各自獨立：

- **母體統計**：結構 baseline、固定尺、radar，共用一次幾何取樣。
- **文字排版**：proof，檢查字在排版情境中的灰度與節奏。
- **規則檢查**：lint，檢查硬性錯誤，例如空輪廓、advance 異常、bbox 超界。輪廓本身的錯誤由 `outlineFaults` 找出，`glyphFaults` 依主板與忽略記錄篩選，畫布與報告共用。

Worker import graph 不能碰 store：

- `resolvedGlyph.ts` 定義 `ResolvedGlyph` / `ResolvedFont`，並提供唯一使用 `getGlyphLayer` 的 store adapter：`resolveFontGlyphs`。它只在主執行緒使用。
- `populationAnalysis.ts` 只保留已解析字形的純分析；`populationAnalysisAdapter.ts` 才提供 `analyzeFontPopulation(fontData)` 這條主執行緒同步 adapter。Worker 不可 import adapter。
- 可進 worker 的純層包括 `polygonGeometry`、`glyphInk`、`partSpacingMetrics`、`samePart`、`rasterPartSpacingMetrics`、`radarFeatureCollection`、`radarStatistics`、`radarReferenceModel`、`referenceStyleModel`、`hanClassification`、`structureMetrics`、`structureRuler`、`glyphSampling`、`qualityRadar`、`populationAnalysis`，以及只用 `fetch` 載靜態資料的 `semanticStructure` / `radarReferenceData`。`openTypeSampling` 是給校正 harness、raster/contour A/B 與參考資料建置用的 opentype.js 轉接層，同樣是純函數。
- `src/workers/qualityAnalysisWorker.ts` import `runPopulationAnalysis`、GlyphWiki enclosure loader 與 Noto residual loader。若 store 洩漏進 worker，build 後 chunk 會從十幾 KB 膨脹到數百 KB，可當回歸檢測。
- `useQualityAnalysis.ts` 負責 worker hook；`isAnalyzing` 由「最後分析的 fontData 是否等於當前 fontData」衍生，不在 effect 裡同步 `setState`。
- 字形幾何是 lazy-load 的（總覽頁瀏覽到才進 store，且有 LRU 驅逐），品質分析不能只拿「剛好已載入」的字：`useQualityAnalysis` 在解析階段直接從 IndexedDB 補齊缺幾何的字形（`resolveFontGlyphsComplete`），存模組層快取、不進 store，以 `glyphEditTimes` 判斷失效；已編輯的字以 store 版本為準。UI 端的輪廓預覽同理由 `usePreviewGlyphMap` 補齊。

新增母體分析特徵時，應加在 `glyphSampling` 的 sample 或 `qualityRadar.collectGlyphFeatures`，不要另開一條 flatten 流程。任何要進 worker 的程式碼只能 `import type` 自 `resolvedGlyph`，不能 import `resolveFontGlyphs`。
