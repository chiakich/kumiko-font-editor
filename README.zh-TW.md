<img width="1088" height="362" alt="image" src="https://github.com/user-attachments/assets/725fa628-7af8-4aaf-aae8-0950599abad8" />
<img width="1778" height="1014" alt="image" src="https://github.com/user-attachments/assets/5f75232b-dc20-41e2-b8d2-ce1dc9333f0a" />

# Kumiko Font Editor

[English](README.md) | 繁體中文

**一個全新的、以瀏覽器為核心的字體編輯軟體——目前專注於作為以 GitHub 為核心的 CJK 補字工具。**

**線上試用 → [kumiko.chiaki.ch](https://kumiko.chiaki.ch)**

Kumiko 是一套從頭打造、零安裝、完全在瀏覽器裡運行的字體編輯器。目前它專注於一件事：直接對著 GitHub repo 補齊缺少的 CJK 字。貢獻者從 repo 載入 UFO 專案，看看還缺哪些字，自己畫或用字型裡現有的部件拼出來，再送回 GitHub 開 pull request——不需要本地工具鏈、不需要跑後端、不需要設定環境。

## 為什麼做 Kumiko？

雖然已有 [Fontra](https://github.com/googlefonts/fontra) 這類優秀工具，Kumiko 專注於解決開源 CJK 字體開發特有的摩擦點。我們透過四個核心原則達成：

1. **真正的零安裝體驗**：不同於仍需在本地架設後端伺服器的現有 web 字體工具，Kumiko 是純前端應用。貢獻者只要開啟瀏覽器、用 GitHub 登入，就能馬上開始設計。零摩擦意味著更多社群貢獻。
2. **現代且可持續的架構**：完全以 React、TypeScript、Vite 建構。Kumiko 元件驅動的架構讓它高度可客製，也對前端開發者極為友善、容易參與。
3. **以部件為主的組字工作流**：CJK 字體動輒數萬個字。Kumiko 知道每個字怎麼拆（IDS）、部件放在哪裡，畫好的偏旁可以重複用在許多字上。輪廓是複製而不是連結，因為同一個偏旁在不同字裡本來就畫得略有不同。
4. **量化品質建議**：許多人一起畫一套字時，要維持一致並不容易。Kumiko 扮演「字體排印的 Linter」，從這套字型本身學會它的留白、大小、灰度與重心，再指出不一致的字。

## 功能

### 補字

- **字集覆蓋率**：列出 JF7000 等字集裡還缺哪些字、有幾個還是空白，並一次加入缺少的字。
- **找可重用的部件**：在字型裡搜尋有相同部件的字，直接插入它的輪廓。
- **疊字比對**：把同一套字型裡的另一個字疊在後面，對齊整個字或相同的部件，按一個鍵就換下一個。
- **部件形式**：依位置建議適合的寫法（例如「亻」或「人」），預覽後一鍵替換。
- **一次套用到多個字**：套用前可以逐字確認，整批算一步復原。
- **試排**：一邊畫，一邊看這個字和畫好的字排在內文裡的樣子，也可以輸入自己的句子。
- **品質檢查**：把留白、大小、灰度、重心和相同部件與整套字型比較，可以在畫布上看，也可以檢查整套字型。不同意的建議可以忽略。

### AI 助理（beta）

透過 [MCP](https://modelcontextprotocol.io) 連接 Claude Code 等助理，讓它操作瀏覽器裡開著的專案。它可以：

- 找出缺字、查看字形、執行品質檢查；
- 用你自己字型裡的部件拼出缺字並維持筆畫粗細，也能修補個別筆畫。

設定方式：用 Chrome 開啟一個專案，到「設定 → AI 助理」下載連接程式並照著步驟做。需要 Node.js 18 以上，使用時 Kumiko 的分頁要開著。

讀取和新增字形是分開的權限，新增預設關閉。助理不能取代你畫好的字，它新增的字都會標成「待審」。連接程式在你的電腦上執行，但助理讀到的字形和圖片會送到你所用的 AI 服務。運作方式見 [docs/ai-assistant.md](docs/ai-assistant.md)。

### 繪製與字型設計

- **繪圖工具**：鋼筆、筆刷、美工刀、形狀、量尺，以及布林運算和輪廓偏移。手機和平板也能使用。
- **筆壓**：用 Apple Pencil、Wacom 等壓感筆時，筆刷會跟著變粗變細；用滑鼠或手指時可以模擬。畫出來的節點少，方便再修。
- **描圖底稿**：拖進、貼上或拍一張稿紙，點一下上面的字就能照著描。紙的底色會自動去掉，字也會放到該在的位置。圖片只存在你的瀏覽器。
- **只編輯這裡**：鎖定其他輪廓，不會再誤選或拖到畫好的部分；一鍵全部解鎖。
- **圓角**：先帶入這套字體常用的半徑，在畫布上即時預覽，也能把圓角還原成直角；相容的主板會一起修改。
- **可調粗細的筆畫**：拖曳一次寫出一筆，之後還能移動中心線、調整粗細、讓起筆或收筆變尖。預設粗細取自你的字型。
- **多主板與可變字型**：編輯軸線和主板、預覽主板之間的任何位置。加點、刪點會一起改所有主板，結構不同的主板也能自動對好。
- **Kerning**：字偶、群組和例外，支援橫排與直排。
- **OpenType 特性**：在專屬工作區編輯規則和字符類別，並以 HarfBuzz 即時預覽。工作區可以加入 `.fea` 檔，`.fea` 文字則在字型設定裡編輯。

### 在 GitHub 上協作

- **開啟 repo**：不必登入就能載入公開 repo 裡的 UFO 或 designspace 專案。送出、拉取修改和切換版本則需要登入 GitHub。
- **送出與拉取修改**：只提交有改動的部分，衝突逐字解決。
- **審字意見**：在字上指出要改的地方，和專案一起送到 GitHub。其他人可以回覆、標為完成，也能一次列出所有還有意見的字。
- **分支與 fork**：在 Kumiko 裡切換版本，再到 GitHub 開 pull request。

### 檔案

|            | 格式                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| 開啟       | `.ufo`、`.designspace`、`.glyphs`、`.glyphspackage`、`.ttf`、`.otf`、`.woff`、`.woff2`，或裝有一個專案或字型的 `.zip` |
| 匯出工作檔 | UFO（ZIP）、Glyphs 2 與 3；從 `.glyphspackage` 開啟的專案也能存回同樣格式                                             |
| 匯出字型   | TTF、OTF、WOFF、WOFF2、可變 OTF                                                                                       |

`.ufo`、`.glyphspackage` 和 `.designspace` 專案請選擇或拖入整個資料夾。

專案存在瀏覽器裡，關掉分頁後可以接著做。介面有繁體中文和英文，但品質建議、匯出視窗等部分目前只有中文。

## 開發路線

Kumiko 近期聚焦在**協作補字工作流**，貢獻者流程與體驗優先，編輯器完整度次之。重點：

- 讓 AI 助理做出更好的字，包括評估能直接產生輪廓的模型。
- GitHub 同步除了 UFO，也支援 Glyphs 專案。
- GitHub 登入改用 server-side session，取代 signed cookie。

完整方向與已議定路線見 [docs/product-direction.md](docs/product-direction.md)。

## 文件

- **[CONTRIBUTING.md](CONTRIBUTING.md)**（英文）— 如何安裝、在本地執行、設定環境變數與提交變更。
- **[docs/architecture.md](docs/architecture.md)**（英文）— 技術選型、狀態管理策略與專案結構。
- **[docs/](docs/README.md)** — 設計決策的開發者筆記（CJK 組字策略、AI 助理、品質檢查、variable font 等）。

### 與 Fontra 的關係

Kumiko 參考了許多 [Fontra](https://github.com/googlefonts/fontra) 的設計，並逐檔移植部分純演算法模組到 `src/font/fontra-ported/`。但兩者技術棧分歧到無法直接 fork：Fontra 以 web UI 搭配 Python WebSocket 後端，Kumiko 則盡可能維持純前端。跟進策略、目前對齊的 Fontra baseline SHA 與 re-sync 流程見 [docs/fontra-parity.md](docs/fontra-parity.md)。

## 授權

[MIT](LICENSE) © Chiaki.C。第三方資料與字型授權列於 [CREDITS.md](CREDITS.md)。
