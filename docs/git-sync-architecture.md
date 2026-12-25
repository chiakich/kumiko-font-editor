# Git 同步架構

這份文件記錄 Kumiko 的 GitHub 同步從「REST API + 手寫狀態機」走向「OPFS 工作樹 + 真正的 git」的理由、分層與施工順序，並定義一個以 **entity ownership** 為核心的 format adapter 模型，讓 UFO、`.glyphspackage`、`.glyphs` 單檔與未來格式走同一條同步路徑。

定位前提見 [產品定位與開發路線](product-direction.md)：Kumiko 是協作補字平台，同步流程要服務的是「不同貢獻者補不同字」的工作流，不是通用的多人多 master 協作。

## 現況盤點

目前沒有任何真正的 git，是 GitHub REST API 加一套手寫的同步狀態機。

| 層     | 位置                                       | 做法                                                                                                                      |
| ------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| 傳輸   | `functions/api/github/*`                   | Cloudflare Pages Functions，OAuth token 存 httpOnly cookie、server 端注入。push 走 fork → branch → blob/tree/commit API。 |
| 狀態機 | `src/lib/github/sync/computeSyncReport.ts` | 以 per-glyph `remoteBlobSha` 為基準線，`resolveStatus` 手推 7 種狀態，衝突 per-glyph 解（`keepLocal` / `takeRemote`）。   |
| 序列化 | 三處各自實作                               | 見下。                                                                                                                    |

### 序列化有三份實作

同一件事（把 canonical Kumiko records 變成檔案）目前有三條互不相干的路徑：

1. **匯出**：`src/workers/ufoZipExportWorker.ts` 全量 materialize 到 OPFS（`__kumiko_zip_staging`）再串流打包成 zip，最後在 `finally` 裡刪掉暫存目錄。
2. **commit**：`prepareKumikoGitHubCommit`（`kumikoUfoSync.ts`）只序列化 sync dirty 的 glyph，直接送 REST blob。
3. **pull**：`applyKumikoRemoteSnapshot` 解 archive zip 後逐檔 parse。

三條路各自計算檔案路徑、各自算 hash。這是目前維護成本最高的地方，也是下面所有破口的共同來源。

### 三個實際破口

**破口 1：commit 的覆蓋面比匯出小。** commit 只推 `.glif`、`contents.plist`、`groups.plist`、`kerning.plist`。匯出 worker 會寫的 `fontinfo.plist`、`lib.plist`、`metainfo.plist`、`features.fea`、designspace 完全不進 commit。改 upm、axes、OpenType features 永遠同步不出去，而且 `computeGlyphSyncEntries` 只掃 glyph 目錄底下的 `.glif`，連「不一致」都偵測不到。這是 bug 級落差，且與 git 無關。

**破口 2：pull 一定是全量。** 沒有 commit-level base tree，要拿檔案內容只能靠 `fetchGitHubArchiveSnapshot` 下載整包 zip。一個字的改動也要抓整個 repo，在 CJK 尺度下這是 pull 的主要成本。

**破口 3：push 沒有 pull-then-push。** commit endpoint 永遠開 `kumiko/patch-${Date.now()}` 新 branch。遠端前進之後無法接續，只能再開一個 PR。

### 只支援 UFO

sync 層（`kumikoUfoSync.ts`、`getUfoSource`、寫死的 `.glif` 副檔名）綁死 UFO，GitHub import 的 `collectUfoEntriesFromZip` 找不到 UFO 就直接 throw。`.glyphspackage` 只有本地匯入（`readGlyphsPackageFromFiles`，folder picker）與匯出（`createGlyphsPackageDataFromGlyphBatches` → zip）；`.glyphs` 單檔同樣只有本地匯入匯出。

## git 解決什麼、不解決什麼

**會解決的**

- 基準線收斂成「一個 commit SHA」：merge base 取代散在數萬個 glyph record 裡的 `remoteBlobSha`。
- 增量傳輸：smart HTTP packfile 取代 archive zip 全量下載（破口 2）。
- log、本地連續 commit、branch 切換、revert，以及 fetch → merge → push（破口 3）。

**不會解決的**

- **內容合併。** isomorphic-git 的 merge 是行級文字合併，對 `.glif` / `.glyph` / OpenStep 這類結構化文字只會產生帶 conflict marker 的壞檔。合併必須發生在 entity 層（見下），git 給的是**基準線與傳輸**，不是合併語意。
- **CORS。** GitHub 的 git-http 端點不允許瀏覽器直連，必須自架 proxy。加一條 `/api/github/git/*` 到現有 Pages Functions，繼續在 server 端注入 token，維持 httpOnly 的安全性質。

## 分層

維護性的關鍵是**不讓 OPFS 變成第二個 source of truth**。

| 層             | 職責                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------- |
| IndexedDB      | canonical 編輯狀態與 dirty flag，不變（見 [Kumiko project persistence](kumiko-project-persistence.md)） |
| FormatAdapter  | entity ↔ path 對應與雙向序列化，匯出 / commit / pull / import 共用                                      |
| OPFS           | 工作樹 + `.git`，**derived cache，可丟棄、可重建**                                                      |
| isomorphic-git | 只負責 history、merge base、傳輸                                                                        |

硬性約束：**OPFS 裡的東西永遠可以從 IndexedDB + 一次 fetch 重建。** 有了這條，`kumiko-project-persistence.md` 的「不重複保存向量資料」原則沒有被破壞 —— OPFS 是衍生物，不是第二份 geometry。任何時候懷疑工作樹壞了，刪掉重建即可，不需要修復邏輯。

### OPFS 目錄佈局

```
/kumiko/projects/<projectId>/
  worktree/            # materialize 出來的來源樹，佈局與 repo 內完全一致
    MyFont.designspace
    MyFont-Regular.ufo/…
    #（或）MyFont.glyphspackage/…，或單一 MyFont.glyphs
  .git/                # isomorphic-git 的 gitdir，與 worktree 同層
```

`worktree/` 的內容與 repo 的相對路徑一對一，因此 git 的 path 就是 repo 的 path，不需要任何路徑轉換層。原本 `__kumiko_zip_staging` 那種「全域單一暫存目錄、用完刪除」的做法改為 per-project 常駐；匯出 zip 改成「materialize → 打包 worktree」，git commit 改成「materialize → `git.add` → `git.commit`」。

### 效能：不要用 statusMatrix 掃全樹

`statusMatrix` 會對工作樹裡每個檔案算 SHA-1。數萬字的專案不能這樣做。

用 IndexedDB 既有的 `byProjectSyncDirty` index（`listSyncDirtyKumikoGlyphIds`）決定要 materialize 哪些 entity、`git.add` 哪些路徑。**dirty flag 就是比 git 掃描便宜得多的變更偵測器**，這是 Kumiko 相對於一般 git client 的結構優勢，要主動用掉。

## FormatAdapter：以 entity ownership 為核心

### 為什麼不是「檔案樹形狀」

一個看似自然的抽象是「每字一檔 + font 層檔 + 順序檔」的來源樹介面。這個假設在未來格式面前會碎掉：

| 格式              | 檔案結構                                     | glyph ↔ 檔案                     | 序列化    |
| ----------------- | -------------------------------------------- | -------------------------------- | --------- |
| UFO + designspace | 多目錄（每 master 一個 `.ufo`）              | 1 glyph → N 檔（每 master 一個） | XML plist |
| `.glyphspackage`  | 單目錄                                       | 1 glyph → 1 檔（含所有 master）  | OpenStep  |
| `.glyphs` 單檔    | **單一檔案**                                 | **全部 glyph → 1 檔**            | OpenStep  |
| fontra `.fontra`  | 單目錄（`font-data.json` + `glyphs/*.json`） | 1 glyph → 1 檔                   | JSON      |
| ttf/otf 二進位    | 單檔二進位                                   | 不適用                           | —         |

`.glyphs` 單檔不是假想情境：本地匯入匯出現在就支援，`glyphsPatchExport` 就是為它做的。任何以「檔案」為衝突與 diff 單位的抽象，遇到全字體單檔就失效——整個字體變成一個檔案，per-file 衝突模型等於沒有模型。

所以抽象的核心不是檔案樹的形狀，而是 **entity 與 path 的所有權對應**。

### 介面

canonical model 裡的東西定義成一組 entity：

```ts
type EntityId =
  | { kind: 'font'; part: 'info' | 'features' | 'kerning' | 'order' }
  | { kind: 'glyph'; name: string }
```

format adapter 的本質責任只有一件事：宣告每個 repo path 被哪個 entity 擁有、每個 entity 擁有哪些 path，加上雙向序列化：

```ts
interface FormatAdapter {
  readonly id: 'ufo' | 'glyphspackage' | 'glyphs' | …

  // GitHub import 與本地匯入的格式偵測也走這裡
  detect(paths: string[]): DetectResult

  entityOwning(path: string): EntityId | null // null = ignored（UIState.plist…）
  pathsOwnedBy(entity: EntityId): string[]

  // prevFiles 讓保真格式（OpenStep）拿上一版全文做文字 patch；
  // AsyncIterable 讓數萬字能串流寫入 OPFS 而不爆記憶體
  serialize(
    entities: AsyncIterable<Entity>,
    prevFiles: FileReader
  ): AsyncIterable<{ path: string; text: string }>
  parse(files: FileReader, scope?: EntityId[]): AsyncIterable<Entity>

  mergePolicy(entity: EntityId): 'atomic' | 'setMerge'
}
```

git、zip 匯出、同步報告與（長期）import 只認這個介面。各格式的 ownership 對應：

- **UFO**：`glyph:一` → `[Regular.ufo/glyphs/uni4E00.glif, Bold.ufo/glyphs/uni4E00.glif]`。現在貫穿整條 sync API 的 `activeUfoId`（`buildProjectSyncReport({ projectId, activeUfoId })`、`getActiveUfoIdFromArchive()`）徹底從公開 API 消失——「一個 master 一棵樹」只是這個 adapter 的 `pathsOwnedBy` 回傳多個 path。
- **glyphspackage**：`glyph:一` → `[glyphs/uni4E00.glyph]`；`font:order` → `[order.plist]`。
- **`.glyphs` 單檔**：所有 entity → 同一個 path，serialize 用既有的文字 patch 重生該檔。
- **fontra**：佈局天生就是這個模型，幾乎免費。

`font` 拆成 info / features / kerning / order 四個 entity 是刻意的：**entity 切多細，假衝突就有多少**。改 kerning 的人不該跟改 upm 的人相撞；未來嫌粗還能再拆，adapter 介面不動。

## 衝突與合併在 entity 層

合併不發生在檔案層。pull 流程：

1. git fetch（packfile，增量）→ 找 merge base。
2. tree diff 列出變更的 path（便宜，不碰內容）→ `entityOwning` 映射成變更的 entity 集合。
3. 對每個 entity，用 `parse` 讀 base / theirs 兩版（`git.readBlob`），與本地 canonical 做 **entity 層的三方比較**：
   - 只有本地改 → keep local
   - 只有遠端改 → take remote，寫回 IndexedDB
   - 兩邊都改 → 依 `mergePolicy`：`atomic` 進逐字的衝突 UI（整個字選 `keepLocal` 或 `takeRemote`，見「審查後補上的規則」）；`setMerge` 自動合（集合聯集 + 確定性排序）
4. 合併後的 entity 重新 serialize 回工作樹，git commit。**永遠不做文字合併**，衝突檔案由合併後的 canonical 重生。

這帶來的直接後果：

- **兩人在同一個 `.glyphs` 單檔裡改不同的字：不衝突。** git 的文字 merge 做不到，entity merge 天生做到。單檔格式從「不可協作」變成「可協作」。
- **glyphspackage 改同字不同 master 也能正確處理**——parse 之後比較的是 canonical layer，粒度要多細有多細。衝突粒度是 entity 模型決定的，不是檔案佈局決定的。
- **`contents.plist` / `order.plist` 的經典假衝突消失。** 兩人各補一個新字都會動順序檔，`font:order` 宣告 `setMerge` 就自動合掉。
- **per-glyph `remoteBlobSha` 整個退役。** 基準線就是 merge-base commit，本地變更偵測就是既有的 `syncDirty` flag。散在數萬筆 record 裡的基準線欄位、`gitBlobShaFromText`、`fetchRemoteTree` 的逐檔比對全部收斂。

### 審字意見另外合併

意見存在 `.glif` 的 lib 裡，但不跟著字形一起選邊。兩邊都有改動時，`src/lib/git/glyphFileMerge.ts` 先把意見抽出來，依 id 逐欄合併（同一欄兩邊都改，取較新的；「已處理」和誰、何時處理算同一欄），再比較剩下的字形：

- 只有一邊改了字形 → 不算衝突，字形取有改的那邊，意見是合併後的。
- 兩邊都改了字形 → 仍是逐字衝突；不管選哪一邊，兩邊的意見都會留下。
- 有一邊刪掉的意見不會回來，另一邊刪掉之後才回覆也一樣：檔案裡沒有刪除時間，無從判斷先後。
- 使用者選了要保留哪一邊，就以選的為準。遠端的檔案已經放了別的字形時不合併意見，照一般衝突處理。
- 送出過、遠端也已經有的內容（例如 squash merge）算兩邊共有，之後在本機改掉或刪掉的部分不會因為下一次套用而回來。

合併用的是專案現在的內容，合併 commit 用的是已送出的內容，兩者可以不同。所以套用時先把可能不同的字標成未送出，HEAD 移動之後再逐字比對，和 HEAD 相同的取消標記。

### 代價與邊界

- **單檔格式的 parse 是 O(整檔)。** 改一個字要 parse 三版全文。可接受：單檔格式天生如此，CJK 規模的專案本來就該勸離 `.glyphs` 單檔改用 package；模型上它能正確運作，只是慢。
- **二進位格式明確出局。** adapter 契約是 text-first，ttf/otf 專案維持 import-only，不給 git sync。
- **rename 是 entity 層的 delete + add**，不做 git rename 偵測。

### 工作樹讓 Glyphs 的保真更乾淨

`.glyph` / `.glyphs` 是 OpenStep plist，對未知欄位與欄位順序敏感。目前靠 `exportGlyphsByPatchingText`（`glyphsPatchExport.ts`）做文字 patch 來保真，基準是原始匯入時的整份文字。

有了 OPFS 工作樹，`serialize` 的 `prevFiles` 直接讀工作樹裡的上一版檔案——git 工作樹天生就是「上一版全文」的載體。這比現況乾淨，也順帶讓 UFO 那邊 `sourceData.ufo.fontinfoExtra` / `libExtra` 這類「保留未知欄位」的欄位有機會簡化。

## 多 master 同步：曾經的缺陷與現行模型

2026-08 施工 Phase 0 時發現、並在 Phase 1 收尾時修掉的 bug，保留紀錄因為它解釋了現行的基準線形狀。

### 曾經的行為

`prepareKumikoGitHubCommit` 與 `buildKumikoProjectSyncReport` 都吃一個 `activeUfoId`，只處理那一個 `.ufo`。多 master 專案因此：編輯 Bold master 的某個字 → 標為 `syncDirty` → commit 時 `toUfoGlyphRecord` 用 `activeUfoId` 投影，寫出的是這個字的 **Light** layer → `markKumikoGitHubCommitSynced` 把 `syncDirty` 清成 0。Bold 的修改從未進到 `Bold.ufo`，dirty 標記已清，之後也不會再被推送——靜默的同步遺失。本地資料一直是完整的（zip 匯出走 manifest，涵蓋所有 UFO）。

### 現行模型

glyph 的同步基準線原本是單一純量 `sourceData.ufo.remoteBlobSha`，但一個 glyph 在多 master 下對應 N 個檔案（每 master 一個），各有自己的 remote blob SHA。這正是 `FormatAdapter` 的 `pathsOwnedBy` 回傳 N 個 path 的情況，儲存層現在跟上了：

- glyph 基準線改為 `sourceData.ufo.remoteBlobShaByUfoId`（`ufoId → blob SHA`）。舊的純量欄位保留為讀取相容，只在 primary master 上採用，並在下次 commit 時被寫成 map。
- commit、sync report、pull 三條路徑都迭代 `listProjectUfoSources(project)`，不再只看 active UFO。
- `activeUfoId` 已從公開 API 消失（`prepareKumikoGitHubCommit`、`buildKumikoProjectSyncReport`、`applyKumikoRemoteSnapshot`、`markKumikoGitHubCommitSynced`），只留在各 adapter 內部當作「選哪一個 UFO」的參數。
- pull 對同一個字在多個 master 都有遠端變更時，逐 master 合進同一筆 glyph record 的不同 layer，而不是後者覆蓋前者。
- `remoteDeleted` 只有在**每個** master 都不再持有該字時才刪除 canonical 記錄。

回歸測試在 `test/githubSync/kumikoUfoSync.test.ts`：commit 寫到每個 master、各 master 拿到自己的 layer 幾何、基準線逐 master 分開。

## 前提升級：通用多 master 協作

目前的設計以「不同貢獻者補不同字」為前提。若前提升級為通用的多人多 master 協作，架構骨架（分層、git 只管基準線與傳輸、entity 三方合併、dirty flag 驅動）不變——這正是把粒度做成旋鈕的原因。會動的是四處：

**1. EntityId 長出 master 維度（便宜）。** UFO 的 kerning.plist 每個 master 一份，兩人各調不同字重的 kerning 不該撞出假衝突；glyph 同理：

```ts
type EntityId =
  | { kind: 'font'; part: 'info' | 'features' | 'order' }
  | { kind: 'font'; part: 'kerning'; masterId: string }
  | { kind: 'glyph'; name: string; masterId?: string }
```

介面不動，只是 key 的形狀變細。

**2. glyph 的 mergePolicy 從 `atomic` 升級成 `structural`（貴，可延後）。** 兩人改同一個字的不同 master，逐 layer 三方合併在資料層可行（parse 後比的是 canonical layer）。危險在**插值相容性**：一邊改了輪廓結構（點數、contour 順序、component 結構），逐 layer 合併後兩個 master 可能不再 point-compatible——資料層合併成功、語意層是壞的。所以 `structural` 必須帶 post-merge 驗證：

```ts
mergePolicy: 'atomic' | 'setMerge' | { kind: 'structural'; validate: (merged) => ok | escalate }
```

合併後跑相容性檢查（已移植的 VariationModel 與 quality check 基礎設施可直接用），不相容就升級成人工衝突。「自動合併必須過語意驗證，過不了就 escalate」是新前提下唯一新增的架構規則。

**3. 衝突 UI 從二選一變成 per-layer + 插值預覽（貴）。** 多 master 下使用者需要看到合併後各字重長什麼樣、插值有沒有壞，再做決定。UI 工程量，不是模型變動。

**4. 認領制（便宜且最划算）。** Weblate 式的 glyph claiming 掛在現有待補字清單上，把「兩人同時改同一個字」的機率壓到很低——衝突最好的處理方式是不發生。它決定第 2、3 點的急迫性：有認領制，`structural` merge 可以晚做甚至不做。

## 即時共編：邊界與可達路徑

git 是非同步協作模型。如果要 Figma 式即時共編，那是另一條通道，不能塞進 git 層——但也不需要推翻這套分層。這節記下邊界與已想清楚的路徑，免得日後重推。

先拆穿「Figma 式」這個詞：**Figma 自己不是 CRDT，也不合併同一物件的併發編輯**。它的做法是每份文件一個中央伺服器程序、property 級 last-writer-wins，兩人同時拖同一個點就是後者贏。這個誠實版的模型對 Kumiko 是可達的。

### 分層上的位置

即時 session 是 **canonical 之上的短暫覆蓋層**，不是第三個 source of truth：

```
DO session（op log，短暫）→ 各端 IndexedDB（canonical，不變）→ git（基準線，不變）
```

session 結束或斷線，狀態落回 IndexedDB；git 同步完全不知道即時層存在。斷線重連 = op log 補放 + snapshot catchup。這條規則守住，三層就不會互相污染。

### 已有的零件

- `src/features/common/projectUpdates/useProjectBroadcastSync.ts` 就是單機版的即時共編：BroadcastChannel 廣播 `project-draft-saved`，接收端用 `projectBroadcastPolicy` 判斷「哪些 glyph 變了、我開著的有沒有被動到、dirty 時能不能合併」。把 BroadcastChannel 換成 WebSocket，這套政策直接升級成網路版接收邏輯。
- Cloudflare 已是後端。**Durable Objects** 正是「每份文件一個中央協調程序」的原生對應：每個 project 一個 DO，收 op、定序、廣播、存 op log。
- **entity 模型直接複用**：廣播與訂閱的單位就是 `EntityId`，LWW 粒度就是 entity 粒度。
- immer 已在編輯路徑上，`produceWithPatches` 天生產生可廣播的 op。

### 成本排序

**便宜且值錢（80% 的體驗）**

1. **Presence**：誰在線上、誰開著哪個字、游標與選取。純廣播，不碰資料一致性。
2. **glyph 級直播 + 軟鎖**：某人正在編輯的字對其他人唯讀（掛在待補字清單的認領制上），編輯中的 glyph 以 debounce 整字廣播。粒度是整個 glyph 的 LWW——對補字工作流，這已是完整的「即時協作感」。

**貴且價值低（可以永遠不做）**

3. **同一個字的點級共編**：需要 point/contour 級 op 定序，且併發改動輪廓結構會弄壞 master 間的 point compatibility。連 Figma 都不合併這種情況（LWW 蓋掉），字體編輯更沒理由做。軟鎖 + glyph 級 LWW 在語意上更正確。

**真正的隱藏成本是 undo。** zundo 是單人線性歷史；多人下 undo 必須「只撤自己的 op、以逆操作重新提交」，這是對編輯管線的侵入式改動，比 WebSocket 本身難。做第 1、2 層時可以繞開——軟鎖保證同一字只有一人在編，單人 undo 語意不變。這也是把粒度停在 glyph 級的另一個理由。

### 順序

即時層排在 git 同步之後：git 層是資料交換的地基（沒有它，即時 session 的成果出不去），即時層是體驗放大器。最優停靠點是 presence + glyph 軟鎖 + glyph 級直播，與「不同人補不同字」的產品定位同構，並避開 undo 重構與 point compatibility 兩個大坑。

## 施工順序

**Phase 0 — 修現況破口（不加依賴）**

把 commit 的檔案清單對齊匯出：`fontinfo.plist`、`lib.plist`、`metainfo.plist`、`features.fea`、designspace 都要進 commit 與同步報告。破口 1 現在就是 bug，不該等 git。

**Phase 1 — 抽出 FormatAdapter**

從 `ufoZipExportWorker.ts` 抽出 UFO 的 `FormatAdapter` 實作，匯出與 commit 共用。介面第一天就用 entity ownership 這一版，不要先寫「檔案樹形狀」版之後回頭改。這步結束後三份序列化變一份，即使最後不上 git 也划算。

順序上分兩段：先做 entity ownership 與共用 materializer（無 schema 變更），再做多 master 同步修復（見上節，含 glyph 基準線的 schema 變更）與 `activeUfoId` 的移除。**兩段皆已完成（2026-08）。**

OPFS 常駐工作樹**不在 Phase 1 做**：在 git 接上之前沒有任何消費者，提前常駐只會替每個 CJK 專案多背數萬個檔案與一份無人讀取的過期狀態。改到 Phase 2 與 isomorphic-git 一起落地。

**Phase 2 — 接 isomorphic-git（已成為預設）**

加 `/api/github/git/*` proxy；git 只負責 fetch / merge base / commit / push；衝突偵測換成 entity 三方比較，UI 沿用現有 per-glyph 解法。fork / compare / merge 這些 GitHub 專屬操作繼續走現有 REST endpoint——git 只取代資料平面。

已落地（2026-08）：

| 模組                                   | 職責                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------- |
| `src/lib/git/fileStore.ts`             | 儲存 port：`FileStore`，只談 bytes 與目錄                                  |
| `src/lib/git/gitFileSystem.ts`         | 把 `FileStore` 包成 isomorphic-git 的 `PromiseFsClient`，帶 POSIX 錯誤碼   |
| `src/lib/git/opfsFileStore.ts`         | OPFS 實作，是整個 git 堆疊裡唯一認識 `FileSystemDirectoryHandle` 的地方    |
| `src/lib/git/worktree.ts`              | per-project repo：init、從 materializer 寫工作樹、staging、commit、discard |
| `src/lib/git/remote.ts`                | 經自家 proxy 的 fetch / push、merge base、`readBlobAtCommit`               |
| `src/lib/git/entitySync.ts`            | entity 層三方比較與依 entity 分組（跨 master 收斂成一個判斷）              |
| `src/lib/git/gitSync.ts`               | 串起來：materialize → fetch → merge base → 報告 / commit / push            |
| `functions/api/github/git/[[path]].ts` | git-http proxy，只開放三個 smart-HTTP 端點                                 |

設計要點：

- **OPFS 工作樹是 derived cache。** `syncWorktreeFromProject` 會刪掉 materializer 不再產出的檔案，`discardGitWorktree` 隨時可整包丟棄重建。
- **不靠 `statusMatrix`。** staging 只針對 materializer 回報的路徑，數萬字的工作樹不會被整棵樹 hash。
- **merge base 取代逐檔基準線。** 三方比較直接讀 base commit 的 blob，因此不再有「基準線未知」這個狀態。
- **兩邊改成一樣不是衝突**，是收斂；任一 master 衝突則整個 glyph entity 升級為衝突。
- **proxy 不轉發呼叫端 header**，token 由 server 端注入，回應只放行 content-type。

Git 現在是唯一的同步資料平面：

| 動作          | 預設流程                                                       |
| ------------- | -------------------------------------------------------------- |
| 產生同步報告  | `buildGitSyncReport`（fetch + merge base + blob OID 三方比較） |
| 套用遠端變更  | `applyGitRemoteChanges`（從 fetch 到的 commit 讀需要的路徑）   |
| commit / push | `commitAndPushProject` + `markGitCommitSynced`                 |

兩條 pull 路徑共用同一份 canonical 寫回邏輯：`applyKumikoRemoteSnapshot` 的遠端樹可注入（`remoteUfos`），git 端從 commit 組出同樣的 `ParsedUfoFolder` 形狀，因此格式轉換沒有第二份實作。

`markGitCommitSynced` 刻意不寫 blob 基準線——git 以 merge base commit 當基準，REST 路徑維護的 per-glyph SHA 欄位在 git 下沒有東西要記。

### 瀏覽器實測（2026-08-20，Chrome + 真實 OPFS）

單元測試用 in-memory `FileStore` 跑真正的 isomorphic-git，但跑在 Node 上、沒有 OPFS。實際在瀏覽器跑一次，抓到三個單元測試不可能發現的問題：

1. **`createSyncAccessHandle()` 只存在於 Web Worker。** OPFS store 原本只走這條路，在主執行緒（sync 實際執行的地方）直接 `TypeError`。現在偵測後回退到 `createWritable()`，worker 裡仍優先用較快的 sync handle。
2. **isomorphic-git 需要 Node 的 `Buffer` 全域**，且沒有 browser 專用 build（原始碼用了 122 次）。`git.init` 會過，`git.add` 寫 index 時才炸。加了 `src/lib/git/nodeGlobals.ts`，由 git 模組以 side-effect import 注入；因為 git 堆疊是 lazy 的，polyfill 也留在 lazy chunk，主 bundle 沒有它。
3. **`git.add` 逐檔呼叫是二次成本**——每次呼叫都重寫整個 index。實測 7.91ms/檔；改成一次傳入陣列後降到 1.29ms/檔（**6.3 倍**）。`stageWorktreePaths` 已改為批次。

修正後的實測（每檔約 100 bytes 的 `.glif`）：

| 操作                   | N=300      | N=1200       | 判讀                      |
| ---------------------- | ---------- | ------------ | ------------------------- |
| 寫入 OPFS              | 1.00 ms/檔 | 1.05 ms/檔   | 線性                      |
| stage（批次 add）      | 1.29 ms/檔 | 1.35 ms/檔   | 線性                      |
| commit                 | 20 ms      | 25 ms        | 幾乎不隨字數成長          |
| `git.walk` 取 blob OID | —          | 0.02 ms/blob | 極快，佐證 OID 比較的設計 |
| `git.hashBlob`         | —          | 0.003 ms/次  | 可忽略                    |

外推到 3 萬字：全樹 materialize + stage + commit 約 **70–90 秒**。線性可接受，但——

**`materializeUfoTree` 目前沒有 dirty scope。** `syncWorktreeFromProject` 每次都重建整棵樹，所以改一個字也要付全樹的代價。文件前面「用 `byProjectSyncDirty` 決定要 materialize 哪些檔」這條原則在 git 路徑**尚未實作**，這是切換為預設前最該補的優化。

### glyphspackage（2026-08-20）

`FormatAdapter` 補完了 `materialize` / `listPaths`，並加上 `mergePolicy`；格式偵測收斂到 `detectSourceFormats`。glyphspackage 現在有自己的 adapter 與 materializer（`glyphsPackageMaterialize.ts`），佈局為 `fontinfo.plist` + `order.plist` + `glyphs/<name>.glyph`，`UIState.plist` 宣告為 ignored。

仍未接上的是**匯入**：GitHub 匯入偵測到 glyphspackage 時會明確說明「請先下載後用本地匯入」，而不是含糊地說找不到 UFO。要真正支援還需要 `parse` 方向（remote `.glyph` → canonical），那要等 git 路徑成為預設之後再做。

### 假衝突與局部重建（2026-08-20）

- `mergePolicy: 'setMerge'` 讓 `contents.plist` / `order.plist` 這類衍生檔案永不產生衝突。先前兩個貢獻者各補一個新字就會撞出假衝突，而那正是 Kumiko 的主線情境。
- `materializeUfoTree` 加上 `scope: 'dirty'`，`syncWorktreeFromProject` 預設 `auto`（首次全建、之後只寫變動的檔）。刪除偵測仍是完整的，因為預期路徑清單由 metadata 產生、不載入字形幾何。

### 文字保真：為什麼同步靠的是「重寫要一模一樣」（2026-08-20）

同步是**比對 blob OID**（內容雜湊）。所以只要重新寫出一個沒被改過的檔案時多了一個空白，那個檔案就是「變更」。實測：對 chiakich/JYRounded（14,562 字）與 repo 內的 fixture UFO，修正前**沒有任何一個檔案**能逐位元重現，於是整套字型每次同步都是全量衝突。

UFO 格式沒有規定這些細節，而各家工具的選擇不同：

|                    | fontTools ufoLib     | Glyphs.app              |
| ------------------ | -------------------- | ----------------------- |
| XML 宣告           | 單引號               | 單引號                  |
| 自閉合標籤         | `<tag/>`             | `<tag />`               |
| plist 縮排         | tab，`<dict>` 不縮排 | 兩空格，`<dict>` 縮一層 |
| plist 字串裡的 `"` | 原樣                 | 寫成 `&quot;`           |

沒有哪一種更正確，所以**寫出時重現來源的風格**，而不是挑一種強制套用：`UfoTextStyle` 在匯入時偵測（`detectUfoTextStyle`）並存在 `sourceData.ufo.ufos[].textStyle`。預設是 ufoLib 風格。

同一個 UFO 內部也會混風格——JYRounded 裡有 216 個字形是另一個工具寫的——所以自閉合空白與「空白字形是否仍寫出 `<outline></outline>`」是**逐檔**記錄在 `sourceData.ufo.glifStyle` 上的。

另外幾個與風格無關、原本就寫錯的地方（都會造成每個檔案都有 diff）：

- 缺少 note / image / guideline 的區塊會留下空行
- offcurve 點寫出 `type="offcurve"`（那是格式預設值，沒有工具會寫）
- `<advance>` 漏掉 `height`——CJK 直排字形的資料**遺失**
- glif 內嵌的 `<lib>` 一律兩空格縮排，即使該來源的 .plist 檔用 tab
- 屬性與文字內容的 escape 集合不同（文字裡的 `'` 不該變成 `&apos;`）

實測結果（`test/fontRoundTrip/ufoTextFidelity.test.ts` 以 fixture 守住，真實字型的數字為手動驗證）：JYRounded **14,562/14,562** 字形與全部 font-level plist 逐位元相同；fontTools 風格的 fixture 27/27 與全部 plist 相同。

仍知道的限制：font-level plist 是從 canonical 資料重新產生的，所以逐位元相同也依賴鍵值內容本身沒有漂移；風格偵測樣本取 `fontinfo.plist`（`metainfo.plist` 太小，帶不出引號證據）。

### 報告在 worker 裡跑（2026-08-20）

`buildGitSyncReport` 會 materialize 並雜湊整個專案——CJK 規模就是數萬個檔案。在 main thread 上跑會凍住整個 UI（實測 14,562 字約 17 秒）。整條報告路徑改在 `gitSyncWorker` 執行：

- OPFS 與 IndexedDB 在 worker 都可用，而且 worker 才拿得到 `createSyncAccessHandle` 快速路徑
- 報告路徑**不需要 DOMParser**（只序列化、不解析），所以能進 worker；`applyGitRemoteChanges` 要解析遠端 glif，仍留在 main thread
- `gitProxyUrlFor` 改讀 `self.location.origin`（`window` 在 worker 裡不存在）

實測（production build，worker 直接建立並送請求）：worker 正常啟動、OPFS 寫出 `.git`、`remote.origin` 與 refspec 正確、`git.fetch` 真的發出請求，錯誤以訊息回傳而非 crash。

仍未解決：**報告本身的成本沒有降低**，只是移出 main thread。每次報告都重新序列化與雜湊全部字形。下一步應該用 glyph digest 快取 blob OID，只重算變動過的字形。

commit / push 也走同一個 worker（`commit-and-push`），連同 `markGitCommitSynced` 的記帳——那是同樣數萬個檔案的工作量。compare status 仍留在 main thread（純 REST）。

### 拉取也離開 main thread：DOM-free 的 XML 解析（2026-08-20）

`applyGitRemoteChanges` 原本被 `DOMParser` 綁在 main thread 上——worker 裡沒有 DOMParser，而拉取要解析每一個被碰到的遠端 glif。

`xmlTree.ts` 是一個只涵蓋 UFO 實際用到的語法的 XML reader：元素、屬性、文字、五個預定義實體與數值參照，加上跳過宣告 / DOCTYPE / 註解。`parseGlifText` 與 `parseXmlPlist` 改建在它上面（原本靠 `querySelector(':scope > x')`，都只是「取直接子元素」，改寫是機械式的）。

順帶三個好處：

- 整條解析路徑可以進 worker
- 少了每個檔案的 DOM 配置
- **測試終於能直接吃真實世界的檔案**。happy-dom 的 parser 不接受 fontTools 寫的 `<?xml version='1.0'?>`，先前得在測試裡手動改寫宣告；那個 workaround（`normalizeXmlDeclaration`）連同 DOMParser 一起移除了。

驗證方式是差分：對真實的 JYRounded（14,562 個 glif）與 fixture UFO 全部重跑 parse → serialize 的逐位元比對，**14,562/14,562 與 27/27 相同，且沒有任何 DOMParser stub**。malformed 輸入會丟錯，而不是像 DOMParser 那樣回一份 `<parsererror>` 文件讓錯誤靜默流下去。

現在 worker 處理三種請求：`build-git-sync-report`、`commit-and-push`、`apply-remote`。

### `src/store` barrel 會把 paper.js 拖進 worker（2026-08-20）

`src/store/index.ts` 會建立 zustand store 並 import 全部 action builder，其中 `pathActions` 依賴 `pathBooleanOperations` → paper.js。因此**任何**對 `'src/store'` 的 value import（不是 `import type`）都會把 paper.js 拉進那個 bundle。

`ufoFormat.ts` 只是要 `getNodeSegmentType` 這類純函式，卻因為從 barrel 取而付了整包代價。改成從定義它們的 leaf module（`src/store/glyphGeometry`、`src/store/glyphLayer`）取用：

| bundle               | 之前    | 之後            |
| -------------------- | ------- | --------------- |
| `gitSyncWorker`      | 819,552 | 382,887（−53%） |
| `ufoZipExportWorker` | 497,329 | 59,338（−88%）  |

`ufoZipExportWorker` 是意外收穫——它跟 git 同步無關，每次本機匯出 UFO 都會載入。`index` chunk 仍然含 paper.js，那是正當的（編輯器的布林運算與描邊偏移就在主程式裡），大小沒有變化。

規則：`src/lib` 與 `src/font` 底下對 `'src/store'` 只做 `import type`；需要純函式就直接從 leaf module 取。

### commit 必須是「父 tree ＋ 我們的覆蓋」（2026-08-21）

實際造成資料損失的 bug：推上去的 commit **刪掉了 repo 裡所有非字型檔案**（README、LICENSE、docs/、tools/）。

成因是 index。`checkoutWorktreeBranch` 用 `git.branch({ checkout: true })` 只移動 HEAD——它不會把父 commit 的內容填進 index。而 `git.commit` 是**從 index 建 tree**，於是 tree 裡只有我們 stage 的那些 materialize 出來的檔案，其餘一律視為刪除。原本 worktree.ts 的註解寫著「只移動 HEAD，不需要 checkout 幾萬個檔案」——那個推論針對的是磁碟上的檔案，漏掉了 index 才是 commit 的來源。

要維持的不變式：**一次 Kumiko commit 是父 tree 疊上我們管理的檔案，絕不是只由我們管理的檔案構成的 tree。**

- `carryUnmanagedPaths` 在 checkout 之後，把父 commit 裡「adapter 不擁有」的路徑寫進 worktree 並 stage。也處理反向：父 commit 已經沒有、而 index 還留著的，要一併移除，否則我們會把上游刪掉的檔案復活。
- `syncWorktreeFromProject` 的刪除偵測改成只作用在 managed 路徑上，否則 README 一旦進了 index，下一輪就會被當成「專案不再產生這個檔案」而刪掉。
- push 前有一道 fail-closed 檢查：commit 會從 index 建 tree，所以比對 index 與父 tree 的 unmanaged 路徑就等於檢查即將送出的內容。有缺就中止，而且是在 push 之前。

REST 路徑沒有這個問題：它送的是檔案清單並以 `base_tree` 疊加，本來就只會新增與修改。

### 剩下的 diff 雜訊：輪廓起點與兩個 font-level 檔（2026-08-21）

格式對齊之後，一次「加一個字」的 commit 仍然動到 12,608 個檔案。三個獨立成因：

**輪廓起點旋轉（12,600 個 glif）。** 匯入時保留來源的節點順序，但**匯出時** `pathToUfoContour` 會把封閉輪廓旋轉到第一個 on-curve 點。UFO 允許封閉輪廓從 off-curve 開始（fontTools 與 Glyphs 都會這樣寫），封閉輪廓本來就沒有標準起點，所以那個旋轉只是把來源的寫法改掉。移除之後照原順序寫出。

這裡有一個**驗證方法上的教訓**：先前的逐位元測試跑的是 `parseGlifText → serializeGlifRecord`，但真正的同步路徑是 `record → canonical PathData → pathToUfoContour → serializeGlifRecord`。旋轉發生在後者，所以 14,562/14,562 全過的測試完全沒碰到它。測試現在兩條路徑都跑；只跑 record 那條時，真實字型只有 **2,139/14,562** 能還原。

**`metainfo.plist`。** 我們無條件寫出 `formatVersionMinor: 0`，而來源沒有這個 key（UFO 3 選填）。改成只在來源有的時候才寫。

**`lib.plist` 的 `public.glyphOrder`（+3,600 行）。** 原本的規則是「補齊清單」——把不在 glyphOrder 裡的字形全部附加上去。但 `public.glyphOrder` 是建議性的，來源只列 11k 個字形（共 14.5k）是它自己的選擇。現在只移除已不存在的 id，不再補齊；使用者新增的字形會透過 `fontData.glyphOrder` 自然進入清單。

### 多人協作：`HEAD` 是「本機內容對應的 commit」（2026-12-16）

用 JYRounded 的真實資料模擬多位貢獻者後，確認原本的基準線從不前進：套用遠端後仍列出同樣的更新，解過的衝突會回來，匯入後才送出第一份修改則會還原別人已合併的字。現在只有一個規則：

> 本機專案 = `HEAD` ＋ 尚未送出的修改

- **報告**：`compareWithRemote` 用 `HEAD` 與合併目標的 merge base 做三方比較。已送出但還沒合併的內容算我們的，不算遠端更新，也不算待送出。第一次送出後仍以合併目標為比較對象；只有草稿分支被別人更新時才改比草稿。
- **送出**：`collectLocalChanges` 算出未送出的修改，commit 直接疊在 `HEAD` 的 tree 上（`writeTreeFrom`），不經過 index，所以沒提到的路徑不可能被刪除或還原。推送成功後 `HEAD` 才前進。
- **套用遠端**：全部衝突都有決定後才前進。能快轉就直接指向遠端 commit，否則建立以 `HEAD` 與遠端為雙 parent 的 merge commit。
- **`contents.plist` 與 `lib.plist`**：以鍵為單位合併。新字插在同系列名稱旁邊，而不是一律加在最後，讓不相鄰的新增在 GitHub 的文字合併下也不衝突。相鄰的新增仍會衝突，由「更新」按鈕在本機合併後推回草稿。
- **不匯出的字**（`public.skipExportGlyphs`）：`lib.plist` 裡逐名合併，沒有衝突可言。送出時從 `HEAD` 的清單出發，只改有送出的字；不認得的名稱原樣留下。設計空間另有自己的 `<lib>`，編譯工具以它的清單為準，所以有變更時兩邊都寫；但清單只在 UFO 裡、設計空間沒有時，不替它新增，否則沒人改過的字會從可變字體裡消失。設計空間整個檔案一起比較，兩邊都改了清單就是衝突，不會逐名合併。
- **圖層**：單一 UFO 匯入時以 UFO id 當圖層 id，拉取必須寫回同一層（`resolvePulledLayerId`），否則會多長出一個圖層，背景與後續編輯都會遺失。

審查後補上的規則：

- **`HEAD` 要有標記才可信**：舊版會把 `HEAD` 移到本機還沒套用的上游內容。只有新規則寫入的 `HEAD` 會留下 `refs/kumiko/content`；沒有標記時改以匯入的 commit 為基準，逐一比對全部內容。舊版送出的草稿記在 `refs/kumiko/superseded/<branch>`，套用上游更新後由下一次送出取代。
- **已送出以版本為準**：commit 回報每個字送出時的 `updatedAt`，推送途中又改過的字維持未送出。劃掉的項目以字的 id 記錄，不從檔名反推（`uni4E00` 的檔名是 `uni4E_00.glif`）；劃掉的刪除保留在 `contents`。
- **不是 Kumiko 改的就不寫**：font-level 檔案的值沒變就不重寫；`metainfo.plist`、`layercontents.plist` 與無法呈現的圖層一律保留 `HEAD` 的版本。
- **刪除以整個字判斷**：上游刪字，而本機改過它的任何一個檔案（包含只加或只刪一個背景），就是衝突；反過來，這裡刪了字，而上游改了、加了或搬了它的任何一個檔案，也是衝突。
- **草稿被推進時**：若遠端的 commit 是我們上次推送的（回應遺失），或只改了 Kumiko 不管的檔案，就自動接上再送。
- **designspace**：軸、實例、母版位置與規則可以套用；母版增減、改名或整個檔案被移除時會拒絕套用，需要重新匯入。

- **同一個專案一次只做一件事**：worker 以 `navigator.locks` 依專案排隊，其他分頁也算在內。更新、切換與套用期間不能編輯，結束後（包含推送失敗）才重新載入，而且只在畫面上仍是同一個專案時載入。
- **同步期間不寫入草稿**：更新、切換與套用都經過 `replaceOpenProject`：先等進行中的草稿儲存寫完，期間的自動儲存一律作廢，因為它帶的是被取代的舊版本。重新載入失敗時關閉專案，並通知其他分頁內容已變。其他分頁在同步途中存檔，或收到通知後又繼續編輯，則還擋不住。上次儲存失敗時不能套用遠端更新。
- **只送確認過的字**：報告附上當時所有未送出的字（`unsentGlyphIds`），之後才改的字這次不送，維持未送出。
- **匯入補上的預設值不算修改**：`lib.plist` 原本沒有、值又和重新匯入 `HEAD` 得到的相同的設定不寫入；使用者改過才送。
- **劃掉字不等於改了專案**：被劃掉的既有字由它自己的 `syncDirty` 記錄；只有 font-level 檔案、新增、刪除、改名與 production name 被劃掉時，專案才維持未送出。
- **新草稿只上傳缺少的檔案**：`git.push` 只會略過遠端 `HEAD` 已有的物件，所以推送前先把 `refs/remotes/origin/HEAD` 指到基準分支，否則第一次送出會上傳整套字型。
- **切換版本只處理有差異的字**：`HEAD` 可信時，以兩個 commit 的 blob OID 找出不同的檔案，任一檔案不同就重讀該字的所有母版與背景；font-level 檔案一律重讀。`HEAD` 不可信時整套重讀。`test/git/switchVersion.test.ts` 逐一比對兩種做法的結果。
- **拉取途中不信任 `HEAD`**：拉取會先寫入乾淨的字，之後才移動 `HEAD`。期間以 `refs/kumiko/pulling` 標記，拉取沒完成或還有衝突時，下一次切換會整套重讀。
- **移動檔案不等於刪字**：所有母版的舊路徑都消失，但同一個字從別的路徑出現時，保留該字。
- **沒列在清單裡的檔案不算字**：資料夾有 `contents.plist` 時，它沒列出的 `.glif` 在比較、套用、切換時都當作不存在，和匯入一致；合併時仍保留在版本裡。
- **檔案換了字，原本的字就少了那個檔案**：只改字名、不改檔名時，舊名隨檔案移除，所有母版都沒有了才刪除。合併清單時，檔案取自哪一邊就用哪一邊的字名。
- **逐檔比較之後再以字名看一次**（`src/lib/git/contestedGlyphs.ts`）：檔案會移動、換字或消失，只看路徑分不出哪些檔案是同一個決定。先找出有衝突的檔案，再從它們的字名（這裡的、上游的、改名前的）往外找，凡是選另一邊就會變成別的字、換位置或消失的檔案都標成衝突，直到沒有新的檔案為止。之後的套用、合併與畫面都只看這個結果。
- **上游把檔案給了新的字**：上游把原本的字搬到新檔案、讓新的字用舊檔案時，兩個字都放得下。選「保留我的」會把我們的字寫進上游給它的新檔案，也收下新的字。只要有一個母版放不下，新的字就不收。
- **衝突以整個字決定**（`src/lib/git/conflictGroups.ts`）：同一個字在所有母版、背景與替換字形的衝突檔案只問一次、一起套用；`fontinfo`、`groups`、`kerning`、designspace 等專案檔案各自一項。上游互換了檔案的字，以及和它們相連的改名，也算同一項，分開選會弄丟其中一個字。
- **選擇不一致就不套用**：呼叫端對同一個字的檔案給了不同選擇，或漏了其中一個檔案，這個字維持未決定（`remainingConflicts` 大於 0，`HEAD` 不前進），其他的字照常套用。替使用者挑一邊等於丟掉另一邊的內容，所以不挑。
- **只有一邊改過的檔案照常合併**：同一個字有的母版兩邊都改、有的只有一邊改時，選擇只決定前者；後者不論選哪一邊都留下改過的內容，那一項會說明；若這樣會讓原本相容的母版輪廓對不起來，也會先提醒（`src/lib/git/conflictHints.ts`）。
- **上游拿掉的字整個一起走**：上游刪除或改名的字有衝突時，只有我們才有的檔案（例如後來加的背景）也算進這一項，不會留下沒有字的檔案。
- **重寫不算修改**：改一個母版會重寫同一個字的其他檔案。內容和共同的起點相同時不算我們改的，和上游相同時也不必問，直接取上游的檔案。
- **這裡改名、上游搬了檔案**：上游用舊名放在新路徑的檔案，跟著改名那個字的選擇走，不會在選擇之前就多出一個舊名的字。
- **保留上游已經拿掉的字時，名稱設定跟著留下**：`lib.plist` 裡的 production name 和順序也算這個選擇的一部分（`settleNames`），不會因為上游刪了就跟著消失；拒絕的字則連名稱設定一起不收。
- **字回來時名稱設定以上游為準**：在這裡刪除或改名的字從上游回來時（包括上游換了檔案，或另外新增同名的字），production name 和順序都用上游的，不沿用這裡之前送出的。
- **兩邊新增同名的字**：檔名不同也算衝突，不會有一邊悄悄蓋掉另一邊。
- **舊名字給了新的字**：這裡刪除或改名一個字，又用原本的名字建了新的字，而上游還在改原本那個字時，兩個字只是同名。整個字問一次，選哪一邊就整個用哪一邊（包含背景），不逐檔混合。新的字沿用原本的檔名、上游也沒有搬動檔案時，看起來就是改過原本的字，照一般的規則逐檔合併。
- **兩邊的同名字不是同一個時，production name 整個跟著選擇**：上游互換或接續改了字名，或兩邊各自新增同名的字時，保留哪一邊的字就用哪一邊的 production name，即使只有一邊有。
- **兩邊都刪了一個字，上游又把別的字改成那個名字**：字的內容沒有變就直接收下，不當成刪掉的字回來。上游也改了內容時分不出來，所以會問。
- **兩邊都改了 production name**：有衝突的字跟著那個字的選擇；字本身沒有衝突時，所有母版的 `lib.plist` 算同一項，因為一個字只有一個 production name。
- **還有衝突沒決定時，已採用上游的字不再問**：`HEAD` 還沒前進，所以把這些字標成未送出、保留被刪的字在清單裡的檔名，下一次比較才會讀專案的內容，而不是 `HEAD` 的舊內容。
- **套用到一半中斷**：採用上游的字先標成未送出、被刪的字先留在清單裡，`HEAD` 前進後才清掉。中斷後再套用時，已經寫進專案的內容就是這裡的版本，不會再問一次，第一次的選擇有效；專案和儲存庫仍然一致。
- **已知的限制**：
  - 只存在於部分母版的字，專案的清單有時會多列或少列一個母版的檔案，送出時也可能補上它缺少的母版，沒有衝突時也會。
  - 草稿被 squash 合併，上游接著又刪除或改名草稿裡的檔案時，看起來和「草稿還沒合併」一樣，所以那個字會留在這裡，不會跟著消失。
  - 我們送出過、後來在這裡刪除或改名的字，上游若另外新增同名的字，分不出是不是同一個，所以會多問一次，不會直接收下。
  - 保留了上游已改名的字之後，上游又修改新名字的那個字，這時採用上游會讓兩個字並存，而且 production name 相同。
  - 上游把好幾個字的檔名接續移位（a 用 b 的檔案、b 用 c 的檔案）時，這些字合成一項，選「保留我的」也會放棄上游對其中其他字的修改。
  - 上游改名又同時搬了檔案，看起來是刪除加新增。內容完全相同時會提示「可能已經改名為」，但不會合併成一項。
  - 上游新增的檔案超過 600 個時不找改名的提示，衝突很多時也不檢查輪廓是否相容。
- **字符資料夾不能改名**：UFO、預設圖層或背景圖層的資料夾改了位置時，拒絕套用與切換，需要重新匯入。
- **背景記住自己的檔名**：每個背景資料夾的「字 → 檔名」存在 `backgroundContents`。舊專案沒有這份資料時，從 `HEAD` 的清單讀取，下一次拉取或切換時存進專案。
- **複合字的左右邊距跟著基底更新**：套用遠端內容後，重算受影響的複合字，包含多層引用。
- **字距檔案各自處理**：只拉 `groups.plist` 或 `kerning.plist` 其中一個時，另一個保留本機版本，配對依群組重新連結。

上面「從 index 建 commit」的段落是歷史紀錄，送出已不走那條路徑。

### 錯誤要看得見（2026-08-20）

實測回報：commit 失敗時 UI 只顯示 `MultipleGitError: There are multiple errors ... refer to the "errors" property`，完全無法判斷原因。兩個成因：

- isomorphic-git 的 `_add` 把並行走訪的失敗收進 `MultipleGitError`，訊息本身不含任何一個真正的錯誤 → `stageWorktreePaths` 現在會把前幾個實際錯誤展開到訊息裡。
- **`opfsFileStore` 把所有例外都吞成 `null`**，而 `null` 在 gitFileSystem 會變成 ENOENT。也就是說鎖定衝突、配額不足、型別不符等任何真實失敗，都會以「檔案不存在」的面貌出現。現在只有 `NotFoundError` / `TypeMismatchError` 視為不存在，其餘往上拋。

`git.add` 的批次大小也從「一次全部」改為 256 個一批：它會對傳入的每個路徑同時展開，一整套 CJK 字型就是數萬個並行 OPFS 操作。實測 14,589 個並行 `createWritable` 本身**不會**失敗（0 rejection / 2.6 秒），所以這不是已證實的成因，只是把資源用量收在可控範圍——`_add` 除了寫檔還會壓縮並保留每個 blob 的緩衝。

尚未完成：

- **fetch / push 仍未對真實 GitHub 驗證。** 需要 OAuth 登入與 `wrangler pages dev`（vite dev 不會執行 `functions/`），本地無法完成。
- **`remoteBlobSha` / `remoteBlobShaByPath` 尚未退役**：REST 路徑還在用。git 成為預設後才移除。
- git 路徑沒有 `remoteTreeTruncated` 的概念（packfile 不會截斷），該欄位在 git 報告裡固定為 `false`。
- git 堆疊是**動態載入**的（`syncEngine` 只在開關開啟時 `await import`），打包成獨立的 `gitSync` chunk（約 266 kB / gzip 80 kB）。走 REST 路徑的使用者不會下載它。
- 效能上刻意用 blob OID 比較而非讀取內容：`collectLocalTree` 只保存 hash，`collectTreeOids` 一次 `git.walk` 取整棵樹，避免 CJK 規模下數萬次 blob 讀取。內容只在真正要套用遠端變更時才讀。

**Phase 3 — 更多格式上同步路徑**

實作 glyphspackage（與之後的 `.glyphs` 單檔）的 `FormatAdapter`，GitHub import 的格式偵測走 `detect`：repo 裡同時有多種來源就讓使用者選（`masterImportSource.ts` 已有 glyphspackage 偵測邏輯可重用，選擇 UI 有 `designspaceCandidates` 的前例）。

**長期 — import pipeline 收進 adapter**

`readGlyphsPackageFromFiles`、`collectUfoEntriesFromZip`、GitHub archive 解析是三套平行的匯入實作，長期都該收進 `detect` + `parse`。不用第一天做，但方向要定，否則 adapter 只覆蓋 sync、import 又長出平行實作。

## 要保留的既有決定

- OAuth token 留在 httpOnly cookie、只在 server 端注入，git proxy 不得破壞這點。
- 衝突解在 glyph 粒度的 UI（`keepLocal` / `takeRemote`）不變，變的是底層判斷從逐檔 SHA 比對換成 entity 三方合併。
- fork-based 貢獻流程不變：貢獻者 push 到自己的 fork，PR 回上游。
- 匯出 dirty 判斷用的 FNV `sourceHash` 不變；退役的只有同步基準線 `remoteBlobSha`。
