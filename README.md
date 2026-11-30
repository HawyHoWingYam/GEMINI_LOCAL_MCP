# Gemini Local MCP（Prototype v0）

本專案提供一個單容器拋棄式 `MCP Sandbox`（`gemini-mcp-workspace`），將網頁版 Gemini 透過瀏覽器擴充套件安全橋接至本機受控目錄，全程不在 Windows 宿主機直接執行 `node`、`npm` 或 `npx`。

## 架構概覽

- **單容器拋棄式 `MCP Sandbox`（`gemini-mcp-workspace`）**：以單一 Docker 容器封裝 `mcp/desktop-commander`（已釘選 image digest）與 `@srbhptl39/mcp-superassistant-proxy@0.1.9`，僅綁定本機迴路 `127.0.0.1:3006`，對外提供 `Streamable HTTP`（`/mcp`）與健康檢查端點（`/health`）。
- **最小隔離邊界**：`Control Directory`（控制目錄）僅掛載無敏感內容的 `testing_ai_workspace/` 作為 `Scratchpad Mount`（讀寫試驗區，映射至容器 `/workspace/docs:rw`），搭配唯讀 `dc-config.json` 關閉遙測並將檔案工具鎖定於 `/workspace`，同時啟用 `init: true`、`cap_drop: [ALL]`、`no-new-privileges:true` 與 `restart: "no"`。
- **名詞與架構決策**：核心術語請見 [GLOSSARY.md](GLOSSARY.md)；Prototype v0 採用無反向代理單容器設計的原因與補償控制請見 [ADR 0001：原型期採用無反向代理之單容器拋棄式架構](docs/adr/0001-single-container-ephemeral-prototype.md)。

## Control Directory 檔案結構

`Control Directory`（本目錄）包含以下核心定義與測試目錄：

| 路徑 | 用途與掛載對應 |
| :--- | :--- |
| `Dockerfile` | 釘選基底映像 `mcp/desktop-commander@sha256:5df78706...` 與代理套件 `@srbhptl39/mcp-superassistant-proxy@0.1.9`，並打包零依賴目錄索引 MCP（`workspace-admin-mcp.mjs`），預設以 `Streamable HTTP` 監聽 `3006` 埠。 |
| `Dockerfile.extension` | 純 Docker 擴充套件建置映像（`node:22-bookworm-slim` + `pnpm@9.15.1`），在容器內執行 `pnpm build` / `type-check` / `build:firefox`，產出靜態套件至 `extension-dist/`。 |
| `workspace-admin-mcp.mjs` | 容器內唯讀目錄索引 MCP（僅限 `/workspace`，自動跳過 `.git`/`node_modules`/`.env`/金鑰檔），供右側插件 `Folders` 分頁瀏覽樹狀目錄與產生基準目錄概覽，對 Gemini 隱藏。 |
| `config.json` | 唯讀掛載至 `/app/config.json:ro`，設定代理透過 stdio 同時啟動 `DesktopCommander` 與內部 `workspace-admin` 索引服務。 |
| `dc-config.json` | 唯讀範本掛載至 `/app/dc-config.json:ro`，容器每次啟動時由 entrypoint 自動重置複製至 `/root/.claude-server-commander/config.json`（預設關閉遙測且僅授權 `/workspace/docs`，其餘掛載目錄須由側欄 `Folders` 勾選放行）。 |
| `docker-compose.yml` | 定義 `gemini-mcp` 服務（容器名 `gemini-mcp-workspace`）、僅綁定 `127.0.0.1:3006:3006`、資源上限、容器降權、`/health` 健康檢查，以及 `build-extension` profile 的擴充編譯服務。 |
| `docker-compose.override.example.yml` | 額外掛載範本；複製為不入版控的 `docker-compose.override.yml` 可將本機專案父目錄（如 `../:/workspace/github:rw`）掛入 `/workspace/*` 交由側欄動態管理。 |
| `extension/` | 合併自 `srbhptl39/MCP-SuperAssistant`（MIT 授權，詳見 [extension/UPSTREAM.md](extension/UPSTREAM.md)）之本機全自動改版原始碼（`MCP SuperAssistant (Local Auto)`）。 |
| `extension-dist/` | Docker 編譯輸出的未封裝瀏覽器套件產物（不入版控）：`chrome/`（Chrome / Edge 共用）與 `firefox/`（Firefox）。 |
| `testing_ai_workspace/` | 本機唯一的 `Scratchpad Mount`（讀寫試驗區），映射至容器 `/workspace/docs:rw`，預置 4 份無敏感測試樣本：`sample.md`、`sample.docx`、`sample.xlsx`、`sample.pdf`。 |

## 啟動與停止

> **前置需求**：已安裝並啟動 Docker Engine / Docker Compose v2（Linux 容器模式）。請在 `Control Directory` 下開啟終端機執行以下指令，**無須**在 Windows 宿主機安裝或執行 `node`、`npm` 或 `npx`。

### 首次建置並啟動

```powershell
docker compose up -d --build --wait
```

### 日常啟動（映像已建置）

```powershell
docker compose up -d --wait
```

啟動完成後，可透過 `docker port gemini-mcp-workspace 3006` 確認僅綁定 `127.0.0.1:3006`。

### 停止並徹底清理（每次使用後必做）

```powershell
docker compose down
```

> **安全提醒（依 [ADR 0001](docs/adr/0001-single-container-ephemeral-prototype.md)）**：Prototype v0 為兼顧跨瀏覽器相容性與精簡配置，未部署反向代理 Origin 白名單與斷網 sidecar，容器執行期間 `127.0.0.1:3006` 啟用寬鬆 CORS（`--cors`）。**每次體驗或任務結束後，請務必立即執行 `docker compose down`** 銷毀 `MCP Sandbox` 並釋放 `3006` 埠，以緩解本機跨分頁呼叫風險。銷毀容器不會刪除宿主機 `testing_ai_workspace/` 內的檔案。

## 瀏覽器擴充套件建置與載入（`MCP SuperAssistant (Local Auto)`）

本專案已直接合併改造版 `MCP SuperAssistant`（位於 `extension/`，MIT 授權），修正原版在繁中／粵語（`zh-HK`/`zh-TW`）與新版 Gemini 上送出按鈕失效、開關互打與需手動 `Attach`/`Insert` 的問題，提供**開箱即用的 All-Green 全自動體驗**：

- **預設連線**：`Streamable HTTP` → `http://localhost:3006/mcp`（免手動設定）
- **預設全自動（All-Green）**：`Full Auto`、`Auto Inject`（新對話第一句自動注入 Instructions）、`Auto Insert`、`Auto Submit`、`Auto Execute` 預設全開，延遲最佳化為 `0s / 1s / 0s`
- **預設工具**：所有偵測到的工具預設全開（隨時可在側欄 `Tools` 個別開關）
- **右側 `Folders` 動態資料夾權限與對話基準（Focus Folder）**：
  - 透過 `.gitignore` 忽略的 `docker-compose.override.yml`（參考 [docker-compose.override.example.yml](docker-compose.override.example.yml)）將本機工作父目錄掛載至 `/workspace/github` 等路徑後，在右側 **`Folders`** 分頁即可搜尋、展開子目錄並**即時打勾授權／取消授權**（免重啟 Docker；預設對 Gemini 隱藏 `set_config_value` 防止 AI 自行改權限）。
  - 點任一資料夾的 **「設為基準」**（Focus Folder），開新對話第一句會自動帶入該資料夾的目錄結構概覽與授權路徑，讓整個對話直接以該專案內容為基準展開（授權目錄底下任意深度的檔案皆可遞迴讀寫）；對話中途也可一鍵點「載入此目錄到目前對話」切換基準。
- **企業環境乾淨化**：停用所有遙測與 Firebase Remote Config 外連

### 1. 在 Docker 內編譯擴充套件（不在宿主機跑 Node / pnpm）

```powershell
docker compose --profile build-extension run --rm --build extension-builder
```

執行完成後會在 `Control Directory` 產生兩個資料夾：
- `extension-dist/chrome/`（**Chrome** 與 **Edge** 共用）
- `extension-dist/firefox/`（**Firefox**）

### 2. 載入至瀏覽器

> **重要**：若先前已安裝過商店原版 `MCP SuperAssistant`，請先在擴充功能頁將商店版**關閉或移除**，避免在 Gemini 頁面重複注入兩個 `MCP` 按鈕。

- **Chrome（主力）**：開啟 `chrome://extensions` → 開啟右上角「開發人員模式」→ 點「載入未封裝項目（Load unpacked）」→ 選擇 `extension-dist/chrome` 資料夾。
- **Edge**：開啟 `edge://extensions` → 開啟左側「開發人員模式（Developer mode）」→ 點「Load unpacked」→ 選擇 `extension-dist/chrome` 資料夾。
- **Firefox**：開啟 `about:debugging#/runtime/this-firefox` → 點「Load Temporary Add-on...」→ 選擇 `extension-dist/firefox/manifest.json`。

### 3. 瀏覽器權限與備援

- **Chrome / Edge「Local Network Access（本地網路存取）」提示**：首次連線至 `localhost:3006` 時請選擇「允許（Allow）」。
- **手動審批切換**：若在處理敏感資料時想改回逐次確認，點開 Gemini 輸入框內的 `MCP` 按鈕，將綠色的 **`Full Auto`** 關閉即可切回手動模式；也可隨時於側欄 `Tools` 僅保留檔案類工具。
- **SSE 模式備援（Fallback）**：若特定瀏覽器環境需改走 SSE，可編輯 `Dockerfile` 切換至註解版 SSE `CMD` 並重建，再將擴充設定改為 `SSE` / `http://localhost:3006/sse`。

## 快速冒煙測試

確認 `MCP Sandbox` 已啟動且側欄顯示 `Connected` 後，開啟 [https://gemini.google.com](https://gemini.google.com) 並點「新對話」，**直接輸入以下提示詞按 Enter（無須手動點 Insert 或 Attach）**：

```text
請使用 MCP 檔案工具列出 /workspace/docs 目錄下的所有檔案，並依序讀取 sample.md、sample.docx、sample.xlsx 與 sample.pdf 的內容，最後用繁體中文為這 4 份檔案整理一份簡短摘要。
```

擴充套件會自動注入工具指令、自動依序執行工具、自動合併回傳並自動送出，一路全綠完成 4 份樣本的摘要。完成後別忘了執行 `docker compose down` 關閉 `MCP Sandbox`。

## v1+ 延後項目（Prototype v0 範圍外）

以下項目已明確延至後續版本演進，不包含於 Prototype v0：

- `.pptx` 簡報格式讀寫支援
- 中文（CJK）Markdown 轉匯 PDF（需額外打包 Chromium 與中文字型）
- Windows `.bat` 互動選單（含自動喚醒 Docker 與桌面捷徑）
- `Voyager` 擴充套件與提示詞流程整合
- 真實專案的 `Repo Mount`（唯讀專案區）掛載
- 反向代理 Origin 白名單過濾與 `internal: true` 斷網 sidecar（參見 [ADR 0001](docs/adr/0001-single-container-ephemeral-prototype.md)）
