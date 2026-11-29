# Gemini Local MCP（Docker 隔離單容器版）實作規格書

> **文件用途**：本規格書供 **Antigravity** 依據清單逐步在 Windows 工作機上建立、建置與驗收「Gemini 網頁版 ＋ 本機隔離 MCP 工作台」。
> **核心原則**：零反代、零 Cookie 提取、零宿主机 `npx`/Shell 常駐子進程，所有 MCP 代理與工具執行完全封裝於單一 Docker 容器內。
> **推進策略**：先以**第一階段（極簡 MVP）**快速跑通瀏覽器與容器連線；待日常運作穩定後，再依需求套用文末**《第 8 節：第二階段安全強化清單》**逐步收緊權限。

---

## 1. 專案目標與邊界定義

### 1.1 系統架構圖

```text
[Chrome / Edge: gemini.google.com]
   ├── Voyager 擴充套件（資料夾整理 / 時間軸 / 提示詞庫）
   └── MCP SuperAssistant 擴充套件（渲染工具卡片 / 手動點 Run 確認）
                 │
                 │ Streamable HTTP（僅限本機迴路 127.0.0.1:3006/mcp）
                 ▼
┌──────────────────────────────────────────────────────────┐
│ Docker 隔離單容器 (gemini-mcp-workspace)                  │
│   ├── @srbhptl39/mcp-superassistant-proxy (Port 3006)    │
│   └── wonderwhy-er/DesktopCommanderMCP (stdio 子進程)     │
│                                                          │
│   掛載白名單 (Volumes):                                    │
│   ├── /workspace/docs       ◄──► 本機辦公/規劃資料夾 (:rw) │
│   ├── /workspace/project-a  ◄──► 本地專案 A (:ro 物理唯讀) │
│   └── /workspace/project-b  ◄──► 本地專案 B (:ro 物理唯讀) │
└──────────────────────────────────────────────────────────┘
```

### 1.2 適用與禁用範圍

* **適用任務**：
  1. 本地辦公文檔讀寫與整理（Markdown、Excel `.xlsx`、Word `.docx`、讀取 PDF）。
     * *註：第一階段預設不啟用「中文 Markdown 轉匯 PDF」，以加快鏡像建置與降低記憶體佔用；日後有需求時可依 §4.2 註解一鍵開啟。*
  2. 本地程式碼專案的**唯讀深度審閱**、架構分析、寫碼前規劃與全域檢索。
* **不涵蓋任務**：
  1. 實際修改專案程式碼、執行本機測試、Git 操作（保留給 Antigravity App / Pi）。
  2. 爬蟲批量分類或無頭自動化任務。

---

## 2. 給 Antigravity 的強制執行規範（安全紅線）

本環境為**裝有企業 EDR（SentinelOne）的 Windows 工作機**，實作過程必須嚴格遵守以下紅線：

1. **禁止在 Windows 宿主机直接執行 `npx` / `node` 啟動 MCP 或代理**：所有 npm 安裝、代理啟動、MCP 呼叫與驗收測試**只能**在 Docker 容器內執行。
2. **禁止對外網或區網暴露連接埠**：`docker-compose.yml` 必須嚴格綁定 `127.0.0.1:3006:3006`，不可寫成 `3006:3006`。
3. **禁止掛載高危或含機密憑證的路徑**：
   * 嚴禁掛載 `C:\` 根目錄、用戶根目錄、`~/.ssh`、`%APPDATA%` 或任何含系統憑證／金鑰的目錄。
   * 程式碼專案掛載一律預設加上 **`:ro`（唯讀）**。
   * **⚠️ 雲端防洩密警告**：`:ro` **只能防止寫入，無法防止檔案內容被讀取並傳送至網頁版 Gemini**。嚴禁掛載含有 `.env`、API 金鑰、客戶個資或公司機密檔案的目錄；同時建議避開包含龐大 `node_modules` 的目錄以免拖慢檔案檢索。
4. **必須先向用戶確認實際資料夾路徑**：在執行最後的 `docker compose up` 前，若規格書中的範例路徑不存在，應先詢問用戶欲開放的真實本機資料夾清單（區分「可讀寫文檔區」與「唯讀專案區」），切勿隨意自行猜測掛載敏感目錄。
5. **先查驗版本再定稿設定檔**：建置容器前，必須先實測 `docker inspect mcp/desktop-commander:latest` 與容器內 `mcp-superassistant-proxy --help`，確認執行入口路徑與 CLI 參數名稱完全相符（特別注意：`mcp-superassistant-proxy` 並無 `--host` 參數、預設即監聽容器所有介面，切勿自行填入未支援旗標導致閃退）。
6. **避開企業 EDR 敏感腳本特徵**：**禁止**使用 PowerShell 呼叫 `WScript.Shell` COM 物件自動在桌面產生 `.lnk` 捷徑（此為 SentinelOne 高風險告警特徵），改為引導用戶手動右鍵建立捷徑。

---

## 3. 目標目錄結構與交付物清單

預設安裝根目錄：`C:\Tools\gemini-mcp\`（若用戶指定其他路徑則依用戶為準）。無須 `git clone` 任何外部專案，全部檔案皆由 Antigravity 直接建立於此目錄：

```text
C:\Tools\gemini-mcp\
├── Dockerfile                   # 基於官方 DesktopCommander 鏡像疊加 MCP Proxy
├── config.json                  # Proxy 指向容器內 DesktopCommander 的 stdio 設定
├── docker-compose.yml           # 單容器編排、127.0.0.1 連接埠綁定與資料夾掛載清單
├── Start-Gemini-Workspace.bat   # 一鍵啟動腳本（含自動拉起 Docker、健康檢查、熱重載選單）
├── Stop-Gemini-Workspace.bat    # 一鍵停止並銷毀容器腳本
└── README.md                    # 給用戶查閱的快速操作、手動建捷徑與排錯手冊
```

---

## 4. 分階段實作規格

### 階段一：環境預檢與上游鏡像探測

Antigravity 應依序執行以下檢查：

1. 驗證 Docker CLI 與 Docker Compose 可用：
   ```powershell
   docker --version
   docker compose version
   docker info
   ```
   *若 `docker info` 失敗，提示用戶先確認 Docker Desktop 已安裝並授權執行，不要擅自下載安裝程式。*
2. 拉取並檢查官方 `mcp/desktop-commander:latest` 鏡像結構：
   ```powershell
   docker pull mcp/desktop-commander:latest
   docker inspect mcp/desktop-commander:latest --format "{{.Config.WorkingDir}} | {{.Config.Entrypoint}} | {{.Config.Cmd}}"
   ```
   *確認其 `WorkingDir`（預期為 `/usr/src/app`）與啟動入口檔案（預期為 `dist/index.js`），若上游有異動，須同步調整下方 `config.json` 路徑。*

---

### 階段二：建立核心容器檔案

#### 2.1 `Dockerfile`

需求規格：
* 基底鏡像使用 `mcp/desktop-commander:latest`（Alpine Linux + Node.js，上游已內建 `chromium`、`font-noto` 與 `ENV MCP_CLIENT_DOCKER=true`）。
* **第一階段預設不裝 `font-noto-cjk`**（以註解保留開關），節省數百 MB 下載與建置時間；註解中須明確提醒：未來若啟用中文 Markdown 轉 PDF，需**同步**於 `docker-compose.yml` 調高 `mem_limit: 2g` 並加上 `shm_size: 256m`。
* 全域安裝 `@srbhptl39/mcp-superassistant-proxy@latest`。
* 優先採用新版 **`--outputTransport streamableHttp`**（端點為 `/mcp`）；建置後透過 `docker run --rm <image> --help` 驗證 `--config`、`--outputTransport streamableHttp`、`--port 3006`、`--healthEndpoint /health` 皆受支援，切勿寫入未知參數（如 `--host`）。

參考範本：

```dockerfile
FROM mcp/desktop-commander:latest

# [選用] 若未來需要中文 Markdown 轉匯 PDF（write_pdf），請取消下方註解，
# 並同步在 docker-compose.yml 將 mem_limit 調高至 2g、開啟 shm_size: 256m
# RUN apk add --no-cache font-noto-cjk

# 安裝 MCP SuperAssistant 本機代理
RUN npm install -g @srbhptl39/mcp-superassistant-proxy@latest

WORKDIR /app

ENTRYPOINT ["mcp-superassistant-proxy"]
# 預設使用新版 Streamable HTTP（端點：http://localhost:3006/mcp）
# Antigravity 須依實測 --help 結果確認所有參數皆受支援
CMD ["--config", "/app/config.json", "--outputTransport", "streamableHttp", "--port", "3006", "--healthEndpoint", "/health"]

# [備援] 若瀏覽器擴充套件版本與 Streamable HTTP 不相容，可改用下方舊版 SSE 啟動行（端點：http://localhost:3006/sse）
# CMD ["--config", "/app/config.json", "--outputTransport", "sse", "--port", "3006", "--baseUrl", "http://localhost:3006", "--healthEndpoint", "/health"]
```

#### 2.2 `config.json`

需求規格：
* 讓容器內的 Proxy 以 `stdio` 模式直接拉起同容器內的 DesktopCommander。
* 驗證 `node /usr/src/app/dist/index.js --no-onboarding` 是否能正常啟動並回傳工具清單（若 `--no-onboarding` 在該版本不支援則移除該參數）。
* 上游鏡像雖已預設 `ENV MCP_CLIENT_DOCKER=true`，此處仍顯式保留以提高可讀性。

參考範本：

```json
{
  "mcpServers": {
    "desktop-commander": {
      "command": "node",
      "args": ["/usr/src/app/dist/index.js", "--no-onboarding"],
      "env": {
        "MCP_CLIENT_DOCKER": "true"
      }
    }
  }
}
```

#### 2.3 `docker-compose.yml`

需求規格：
* 容器名稱固定為 `gemini-mcp-workspace`。
* 連接埠**嚴格限制**為 `"127.0.0.1:3006:3006"`。
* 第一階段設定資源上限 `mem_limit: 1g`、`cpus: 1.5`（並保留中文轉 PDF 用的 `2g` 與 `shm_size: 256m` 註解）。
* 設定 `restart: "no"`，確保隨開隨關、不在背景偷偷常駐。
* 加上 `healthcheck`，定期探測 `http://127.0.0.1:3006/health`（若 `--healthEndpoint` 不可用則改用 Node/TCP 探測 Port `3006`）。
* 在 `volumes` 區塊撰寫清晰的中文註解，維持最簡格式，讓用戶日後只要增減一行就能自由更換資料夾。

參考範本：

```yaml
services:
  gemini-mcp:
    build:
      context: .
      dockerfile: Dockerfile
    image: local/gemini-mcp-workspace:latest
    container_name: gemini-mcp-workspace
    ports:
      # 嚴格限定僅本機可連線，不對區網暴露
      - "127.0.0.1:3006:3006"
    volumes:
      - ./config.json:/app/config.json:ro
      # ============================================================
      # 自由增減開放給 Gemini 存取的本機資料夾（路徑一律使用正斜線 /）
      # ⚠️ 提醒：:ro 僅防寫入，不防雲端上傳，請勿掛載含 .env 或機密的目錄
      # 改完存檔後，重新執行 Start-Gemini-Workspace.bat 或按 [R] 立即生效
      # ============================================================
      # [1] 辦公文檔與規劃工作區（可讀寫 :rw）
      - C:/Users/<YOUR_USERNAME>/Documents/AI_Workspace:/workspace/docs:rw
      # [2] 本地程式碼專案審閱區（強制物理唯讀 :ro，防止誤改）
      # - C:/Projects/my-project-a:/workspace/project-a:ro
      # - C:/Projects/my-project-b:/workspace/project-b:ro
    mem_limit: 1g
    cpus: 1.5
    # [選用] 若在 Dockerfile 啟用 font-noto-cjk 進行中文轉 PDF，請改用以下設定（取代上方 mem_limit: 1g）：
    # mem_limit: 2g
    # shm_size: 256m
    restart: "no"
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:3006/health || exit 1"]
      interval: 5s
      timeout: 3s
      retries: 10
      start_period: 5s
```

---

### 階段三：建立一鍵啟停腳本與操作手冊

#### 3.1 `Start-Gemini-Workspace.bat`

功能要求：
1. **編碼與換行防呆**：檔案必須存為 **UTF-8（無 BOM）＋ CRLF**，開頭執行 `@echo off` 與 `chcp 65001 >nul`，並以 `cd /d "%~dp0"` 定位腳本目錄；選單輸入建議使用 `set /p`（避免中文提示搭配 `choice` 在部分 Windows 終端亂碼）。
2. **步驟 [1/4] 檢查並自動啟動 Docker Desktop**：
   * 若 `docker info` 未就緒，自動啟動 `"C:\Program Files\Docker\Docker\Docker Desktop.exe"`。
   * 輪詢等待最多 **90 秒**（每 3 秒檢查一次），逾時則友善報錯並暫停退出，避免無限迴圈。
3. **步驟 [2/4] 檢查鏡像是否存在**：
   * 若 `local/gemini-mcp-workspace:latest` 尚未建置，自動執行 `docker compose build`。
4. **步驟 [3/4] 啟動容器（支援掛載資料夾熱刷新）**：
   * 執行 `docker compose up -d --force-recreate`，確保用戶每次修改 `docker-compose.yml` 的資料夾掛載都會立即生效。
5. **步驟 [4/4] 等待服務就緒並自動開啟瀏覽器**：
   * 使用 PowerShell 輪詢 `http://127.0.0.1:3006/health`（或回退檢查 TCP `127.0.0.1:3006`），最多等待 20 秒。
   * 就緒後自動打開 `https://gemini.google.com`。
6. **互動控制面板（保留終端視窗供隨時操作）**：
   * 在選單上方醒目顯示提醒：**「⚠️ 結束使用請務必輸入 Q 關閉容器；若誤按視窗右上角 X，容器會留在背景，請雙擊 `Stop-Gemini-Workspace.bat` 停止。」**
   * `[O]` 編輯掛載資料夾清單（用記事本開啟 `docker-compose.yml`）
   * `[R]` 熱重載容器（修改完資料夾後套用新掛載）
   * `[L]` 查看最新 40 行容器日誌（排錯用）
   * `[Q]` 停止並徹底銷毀容器後結束（`docker compose down`）

#### 3.2 `Stop-Gemini-Workspace.bat`

功能要求：
* 執行 `docker compose down`，確認容器已停止並移除，輸出明確狀態後停留 2 秒自動關閉（同樣存為 UTF-8 無 BOM + CRLF）。

#### 3.3 `README.md`（含 3 秒手動建立桌面捷徑指南）

內容須涵蓋：
* **手動建立桌面捷徑（取代 `.ps1` 腳本，零 EDR 風險）**：
  1. 開啟 `C:\Tools\gemini-mcp\`。
  2. 對 `Start-Gemini-Workspace.bat` 按右鍵 →「顯示其他選項」→「傳送到」→「桌面（建立捷徑）」。
  3. 將桌面捷徑重新命名為 `Gemini Local MCP`（需要時亦可對 `Stop-Gemini-Workspace.bat` 建立一顆停止捷徑）。
* 常用啟停操作、增減掛載資料夾方式、以及文末排錯速查表。

---

## 5. 自動化驗收測試清單（Antigravity 必跑項目）

建置完成後，Antigravity 必須逐項執行以下驗證，並向用戶回報測試結果：

| 編號 | 驗收項目 | 驗證指令 / 方法 | 預期通過標準 |
| :--- | :--- | :--- | :--- |
| **T1** | 鏡像建置成功 | `docker compose build` | Exit Code `0`，無 npm 或套件安裝錯誤 |
| **T2** | 容器啟動與工具載入 | `docker compose up -d` 後查 `docker logs gemini-mcp-workspace` | 日誌顯示已連線至 `desktop-commander`，載入工具數 `> 0`，無 crash loop |
| **T3** | 宿主机迴路健康與 Streamable HTTP 連通 | PowerShell 請求 `GET http://127.0.0.1:3006/health`，並對 `POST http://127.0.0.1:3006/mcp` 發送 MCP `initialize` JSON-RPC 請求（帶 `Accept: application/json, text/event-stream`） | `/health` 回傳 `200 OK`；`/mcp` 回傳 HTTP `200` 且包含有效 JSON-RPC `serverInfo` / `capabilities`（若啟用 SSE 備援模式則改驗 `/sse` 回傳 `Content-Type: text/event-stream`） |
| **T4** | 連接埠暴露邊界檢查 | `docker port gemini-mcp-workspace 3006` | 嚴格顯示 `127.0.0.1:3006`，未綁定 `0.0.0.0` |
| **T5** | 讀寫與唯讀硬隔離測試 | `docker exec gemini-mcp-workspace sh -c "touch /workspace/docs/.mcp_test && rm /workspace/docs/.mcp_test"`；若已掛載 `:ro` 專案目錄，測試在該目錄 `touch` | `/workspace/docs` 寫入與刪除成功；`:ro` 目錄回傳 `Read-only file system` 拒絕寫入 |
| **T6** | 乾淨清理驗證 | `docker compose down` 後檢查 `docker ps -a` | `gemini-mcp-workspace` 容器已完全移除，無殘留進程佔用 3006 埠 |

---

## 6. 瀏覽器端手動設定清單（交付給用戶執行）

> Antigravity 完成本地容器建置與 T1–T6 驗收後，將以下手動設定步驟交給用戶在已登入 Google 帳號的 Chrome / Edge 完成。

### 6.1 安裝雙擴充套件（前置檢查）
> **前置確認**：請先確認公司 Chrome / Edge 瀏覽器政策允許從官方商店安裝擴充套件，未被群組原則封鎖。

1. 至 Chrome Web Store / Edge Add-ons 安裝 **Voyager**（`voyager-crew/voyager`）。
2. 至商店安裝 **MCP SuperAssistant**（`srbhptl39/MCP-SuperAssistant`）。

### 6.2 連接本機隔離容器
1. 雙擊桌面捷徑 `Gemini Local MCP`（或 `Start-Gemini-Workspace.bat`），等待自動開啟 `https://gemini.google.com`。
2. 點擊頁面右側 **MCP SuperAssistant** 側欄的狀態列（`Disconnected`）：
   * **Transport**：`Streamable HTTP`（若該版本名稱顯示為 `HTTP` 或 `StreamableHTTP` 即選該項）
   * **Server URL**：`http://localhost:3006/mcp`
   * 點擊 **Connect**，確認轉為綠燈 `Connected` 且下方列出 `desktop-commander` 工具清單。
   * *備援提示：若遇版本不相容，可依 §7 排錯表改用 `SSE` ＋ `http://localhost:3006/sse`。*

### 6.3 最小權限與省 Context 工具白名單（強烈建議設定）

在 MCP SuperAssistant 的設定與工具列表中進行以下調整：
* **`Auto-Execute`**：**關閉（OFF）** — 維持每次工具呼叫皆由人工點擊 `Run` 確認。
* **`Auto-Submit`**：視個人習慣決定（建議初期先關閉，確認輸出穩定後再開）。
* **`Browser tools`**：**關閉（OFF）** — 不授予跨分頁控制權限。
* **介面避衝突**：保留 Voyager 左側資料夾欄常駐；將 MCP SuperAssistant 右側面板設為「不用時折疊」。
* **第一階段使用習慣**：因第一階段代理端未加來源驗證，**每次使用完畢務必在終端按 `[Q]` 關閉容器**，不要長期閒置於背景。
* **工具白名單勾選建議**（關掉不用的終端／進程工具可大幅節省 Prompt Context 並降低誤觸風險）：
  * **✅ 建議保留（文檔與唯讀審閱核心）**：
    * 檔案讀取與檢索：`read_file`、`read_multiple_files`、`list_directory`、`get_file_info`、`start_search`、`get_more_search_results`、`stop_search`
    * 文檔寫入與精準修改（供 `/workspace/docs` 使用）：`write_file`、`edit_block`、`create_directory`、`move_file`
    * 辦公文件處理工具（依當前版本顯示名稱勾選 PDF / Excel / DOCX 相關工具）
  * **❌ 建議取消勾選（降低風險並省 Token）**：
    * 終端與進程管理類：`start_process`、`interact_with_process`、`read_process_output`、`force_terminate`、`list_sessions`、`list_processes`、`kill_process`
    * 系統設定修改類：`set_config_value`、`get_config`

### 6.4 寫入 Voyager 常用提示詞模板

在 Voyager 的 Prompt Library 新增一條快捷提示詞（例如命名為 `Local Workspace Context`），每次新對話一鍵插入：

```text
我已透過 MCP 掛載本機隔離工作區，目錄分工如下：
- `/workspace/docs`：可讀寫的辦公文檔與規劃輸出區（可建立報告、修改 Markdown/Excel/Word）。
- `/workspace/project-*`：唯讀專案程式碼審閱區（不可寫入，僅供查閱架構與規劃）。

請遵守以下規則：
1. 回答前先呼叫 MCP 工具列出相關目錄結構並讀取實際檔案，禁止憑空猜測檔名或程式碼內容。
2. 所有寫入動作一律僅輸出到 `/workspace/docs` 目錄下。
```

### 6.5 端對端連線冒煙測試
1. 在 Gemini 對話框附加 MCP SuperAssistant 的指令 Chip，搭配上述提示詞發送：
   > 「請使用 MCP 工具列出 `/workspace/docs` 目錄下的所有檔案，並回報檔案數量。」
2. 頁面出現工具呼叫卡片後，點擊 **`Run`**，確認成功回傳你本機 `AI_Workspace` 資料夾內的真實檔案清單即大功告成。

---

## 7. 常見異常排錯速查表

| 異常現象 | 可能原因 | 解決方案 |
| :--- | :--- | :--- |
| 瀏覽器連線 `http://localhost:3006/mcp` 顯示失敗或逾時 | 容器未啟動、或 3006 埠已被本機其他程式佔用 | 在宿主机執行 `netstat -ano \| findstr :3006` 檢查佔用；確認 `docker ps` 容器為 `healthy`，必要時改換宿主机映射埠（如 `127.0.0.1:3016:3006`） |
| 擴充套件不支援 Streamable HTTP 或顯示 `No tools available` | 擴充套件為舊版僅支援 SSE，或新版 Chrome Manifest V3 CSP 相容問題 | 1. 先查 `docker logs gemini-mcp-workspace` 確認後端已抓到工具。<br>2. 將 `Dockerfile` 的 `CMD` 切回備援的 `--outputTransport sse`（含 `--baseUrl http://localhost:3006`），重新 `docker compose build` 後，瀏覽器改連 `SSE` 與 `http://localhost:3006/sse`。<br>3. 更新瀏覽器擴充套件至最新版。 |
| 掛載的本機資料夾在容器內為空或報權限錯誤 | Windows 路徑格式寫錯，或本機資料夾尚未建立 | 確認 `docker-compose.yml` 使用正斜線（如 `C:/Users/...`），並確認該本機資料夾已預先建立存在 |
| 匯出中文 PDF 出現方塊亂碼或容器直接崩潰 | 第一階段預設未裝中文字體，或 Chromium 記憶體 / `/dev/shm` 不足 | 1. 取消 `Dockerfile` 中 `font-noto-cjk` 的註解並重新 `docker compose build --no-cache`。<br>2. 同步在 `docker-compose.yml` 將 `mem_limit` 調高至 `2g` 並取消 `shm_size: 256m` 的註解。 |
| 關掉黑色啟動視窗後容器仍在背景運行 | 直接點擊了視窗右上角 `X` 而非輸入 `[Q]` | 雙擊 `Stop-Gemini-Workspace.bat` 即可立即停止並清除容器 |
| 公司資料合規提醒 | 網頁版 Gemini 的上下文與工具回傳結果皆會傳送至 Google 帳號雲端 | 嚴禁將公司機密檔案、個資表單或含真實憑證的 `.env` 放入任何掛載目錄（即使設為 `:ro` 亦同） |

---

## 8. 第二階段：安全強化清單（跑通後選用）

> 第一階段以「最簡結構快速跑通」為目標。當你確認 Gemini ＋ MCP SuperAssistant 已穩定運作，可依自身風險考量，由簡單到進階逐項啟用以下後端安全補強：

1. **鎖死工具可視範圍（最推薦、零排錯風險）**
   * **解決問題**：目前容器每次重建時，DesktopCommander 內部設定會回復預設（允許讀取整個容器檔案系統），且僅靠前端 UI 取消勾選終端工具並不會在後端生效。
   * **實作方式**：在 `C:\Tools\gemini-mcp\` 新增一份唯讀設定檔 `dc-config.json`（將 `allowedDirectories` 鎖定為 `["/workspace"]`，並在 `blockedCommands` 加入常見高危指令），透過 Docker volume 掛載為唯讀（`:ro`）至容器內 `/root/.claude-server-commander/config.json`，防止被 AI 改寫或隨重啟重置。
2. **關閉容器多餘系統特權（低成本、幾乎無副作用）**
   * **實作方式**：在 `docker-compose.yml` 的 `gemini-mcp` 服務下補上：
     ```yaml
     cap_drop:
       - ALL
     security_opt:
       - no-new-privileges:true
     ```
3. **改以非 `root` 使用者執行容器**
   * **解決問題**：減少容器內程序預設持有 `root` 權限的風險。
   * **實作方式**：於 `Dockerfile` 切換為 `USER node`（並同步調整 DesktopCommander 設定檔掛載路徑至 `/home/node/.claude-server-commander/`，以及確認 Chromium 暫存目錄寫入權限）。
4. **加上門外來源（Origin）白名單保護（進階）**
   * **解決問題**：`@srbhptl39/mcp-superassistant-proxy` 預設允許任意 CORS 來源（`*`）且無入站密碼；若容器長時間開著，瀏覽器其他惡意分頁理論上可偷偷呼叫 `http://localhost:3006`。
   * **實作方式**：在 Proxy 前方加一層輕量反向代理（例如容器內或 sidecar Nginx / Node 過濾層），嚴格檢查 `Origin` 標頭，只放行你的瀏覽器擴充套件 ID（`chrome-extension://...`）與 `https://gemini.google.com`，其餘跨站請求直接回 `403 Forbidden`。
