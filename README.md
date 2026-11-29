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
| `Dockerfile` | 釘選基底映像 `mcp/desktop-commander@sha256:5df78706...` 與代理套件 `@srbhptl39/mcp-superassistant-proxy@0.1.9`，預設以 `Streamable HTTP` 監聽 `3006` 埠（內附註解版 SSE fallback `CMD`）。 |
| `config.json` | 唯讀掛載至 `/app/config.json:ro`，設定代理透過 stdio 啟動 `DesktopCommander`（`--no-onboarding`、`MCP_CLIENT_DOCKER=true`、`DESKTOP_COMMANDER_DISABLE_TELEMETRY=1`）。 |
| `dc-config.json` | 唯讀範本掛載至 `/app/dc-config.json:ro`，容器每次啟動時由 entrypoint 自動重置複製至 `/root/.claude-server-commander/config.json`（鎖定 `telemetryEnabled: false` 與 `allowedDirectories: ["/workspace"]`，同時相容工具寫入本地統計）。 |
| `docker-compose.yml` | 定義 `gemini-mcp` 服務（容器名 `gemini-mcp-workspace`）、僅綁定 `127.0.0.1:3006:3006`、唯讀設定檔與 `Scratchpad Mount` 掛載、資源上限（`1g` / `1.5` CPU）、容器降權與 `/health` 健康檢查。 |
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

## 瀏覽器擴充套件設定

支援 **Chrome（主力）**、**Edge** 與 **Firefox**：

1. **安裝 `MCP SuperAssistant` 擴充套件**：
   - **Chrome（主力）**／**Edge**：前往 Chrome Web Store 安裝 `MCP SuperAssistant`（Edge 可直接安裝 Chrome Web Store 擴充套件；首次安裝時依提示允許來自其他商店的擴充功能）。
   - **Firefox**：前往 Firefox Add-ons（AMO）安裝 `MCP SuperAssistant`。
2. **建立連線設定**：
   - **Transport**：`Streamable HTTP`
   - **Server URL**：`http://localhost:3006/mcp`
3. **瀏覽器權限注意事項**：
   - **Chrome / Edge「Local Network Access（本地網路存取）」提示**：首次連線至 `localhost:3006` 時，新版 Chrome / Edge 可能彈出本地網路存取授權視窗，請選擇「允許（Allow）」放行 `localhost:3006`；若先前誤拒，請於網址列左側網站權限設定中重新開啟。
   - **Firefox**：確認已授予擴充套件存取 `https://gemini.google.com` 的權限，填入相同 `Streamable HTTP` 與 `http://localhost:3006/mcp` 即可連線。
4. **SSE 模式備援（Fallback）**：
   - 若因特定瀏覽器版本造成 `Streamable HTTP` 連線異常，可編輯 `Dockerfile`：將預設 `CMD` 加上註解，改為取消註解最下方 `# Fallback SSE mode if needed:` 的 `CMD` 行，重新執行 `docker compose up -d --build --wait`，並將 `MCP SuperAssistant` 的 Transport 改為 `SSE`、Server URL 改為 `http://localhost:3006/sse`。

## `MCP SuperAssistant` 建議最小權限設定

`dc-config.json` 的 `allowedDirectories` 僅保護檔案類工具，無法限制終端進程指令；同時關閉非必要工具可大幅節省對話 Context Token 並避免誤觸危險動作。建議依以下清單調整 `MCP SuperAssistant`：

- **通用開關**
  - `Auto-Execute`：**OFF（關閉）** — 維持手動 Click-to-Run 逐次核准。
  - `Browser tools`：**OFF（關閉）** — 停用非必要的瀏覽器控制工具。
- **保留勾選（檔案讀寫與檢索工具）**
  - 讀取與列舉：`read_file`、`read_multiple_files`、`list_directory`、`get_file_info`
  - 搜尋：`start_search`、`get_more_search_results`、`stop_search`
  - 編輯與整理：`write_file`、`edit_block`、`create_directory`、`move_file`
  - *說明*：Excel（`.xlsx`）與 Word（`.docx`）的讀取與修改同樣使用 `read_file` / `edit_block`；PDF（`.pdf`）的讀取亦使用 `read_file`。
- **取消勾選（終端／進程／設定／PDF 寫入工具）**
  - 終端與進程：`start_process`、`interact_with_process`、`read_process_output`、`force_terminate`、`list_sessions`、`list_processes`、`kill_process`
  - 設定讀寫：`set_config_value`、`get_config`
  - PDF 匯出：`write_pdf`

## 快速冒煙測試

確認 `MCP Sandbox` 已啟動且 `MCP SuperAssistant` 顯示連線成功後，開啟 [https://gemini.google.com](https://gemini.google.com)，貼上以下測試提示詞（每次工具呼叫時請手動點擊確認執行）：

```text
請使用 MCP 檔案工具列出 /workspace/docs 目錄下的所有檔案，並依序讀取 sample.md、sample.docx、sample.xlsx 與 sample.pdf 的內容，最後用繁體中文為這 4 份檔案整理一份簡短摘要。
```

若 4 份樣本皆能順利列出並回傳正確摘要，即表示原型端到端流程驗證通過。完成後別忘了執行 `docker compose down` 關閉沙盒。

## v1+ 延後項目（Prototype v0 範圍外）

以下項目已明確延至後續版本演進，不包含於 Prototype v0：

- `.pptx` 簡報格式讀寫支援
- 中文（CJK）Markdown 轉匯 PDF（需額外打包 Chromium 與中文字型）
- Windows `.bat` 互動選單（含自動喚醒 Docker 與桌面捷徑）
- `Voyager` 擴充套件與提示詞流程整合
- 真實專案的 `Repo Mount`（唯讀專案區）掛載
- 反向代理 Origin 白名單過濾與 `internal: true` 斷網 sidecar（參見 [ADR 0001](docs/adr/0001-single-container-ephemeral-prototype.md)）
