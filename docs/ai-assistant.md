# AI 助理連線（MCP）

讓 Claude Code 等 AI 助理讀取目前在 Kumiko 開啟的專案。第一階段只能讀取。

## 為什麼是「本機小程式 + 開著的分頁」

Kumiko 沒有後端，專案只存在瀏覽器裡。讓助理透過使用者自己的分頁讀取，就不必把字型上傳到我們的伺服器，讀到的也包含還沒存檔的修改。

```
Claude Code ──stdio（MCP）── kumiko-mcp.mjs ──127.0.0.1── Kumiko 分頁
```

- [`public/mcp/kumiko-mcp.mjs`](../public/mcp/kumiko-mcp.mjs)：由助理啟動，單一檔案、不依賴任何套件，隨網站一起提供下載。工具的名稱與說明都定義在這裡。
- [`src/features/common/assistant/`](../src/features/common/assistant)：分頁端。`assistantConnection.ts` 負責連線，`assistantTools.ts` 是工具的實作，收到第一個問題時才載入。

每個助理工作階段都會啟動自己的程式，所以程式會在 47620–47629 之間找空的連接埠，分頁則逐一尋找並列出來讓使用者選。

分頁用長輪詢（`POST /next`）取得問題，再用 `POST /answer` 送回答案。

## 安全

- 程式只監聽 `127.0.0.1`，並檢查 `Origin`（只接受 Kumiko 的網站）與 `Host`（擋 DNS rebinding）。
- 使用者必須在「設定 → AI 助理」按下允許。同一時間只連一個分頁；重新整理後，同一個分頁會接回同一次執行的程式。
- 助理讀到的字形與圖片會送到使用者所用的 AI 服務，介面上有寫明。

## 改動時要注意

- 新增工具要同時改 `kumiko-mcp.mjs` 與 `assistantTools.ts`；`test/assistant/kumikoMcp.test.ts` 會比對兩邊。
- 使用者手上的程式不會自動更新。兩邊不相容時，把兩處的 `VERSION` 一起加一，舊程式會被要求重新下載。
- 助理使用中時分頁通常在背景，工具的實作不能依賴 `requestAnimationFrame`。

## 在本機開發時測試

```bash
claude mcp add kumiko-dev -- node "$PWD/public/mcp/kumiko-mcp.mjs" --origin http://localhost:5173
```
