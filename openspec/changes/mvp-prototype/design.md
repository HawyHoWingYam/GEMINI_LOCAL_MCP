# Design

## Context

本機環境為裝有 SentinelOne EDR 的 Windows 工作機，Docker `29.4.0` 與 Compose `v5.1.2`（Linux 容器模式）已就緒。經查證上游原始碼（commit `0ad919bc`）：
- `mcp/desktop-commander` 基底為 `node:lts-alpine`（`WORKDIR /usr/src/app`，預設 `root`，未內建 Chromium），其 `ConfigManager` 固定讀取 `/root/.claude-server-commander/config.json`（若檔案已存在則啟動時只讀不寫，日誌另寫於同目錄 `claude_tool_call.log`）。
- 其原生檔案處理器（`src/utils/files/factory.ts`）支援 `.md`/文字、`.docx`、`.xlsx`、`.pdf` 與圖片，不支援 `.pptx`。
- `@srbhptl39/mcp-superassistant-proxy` 最新穩定版為 `0.1.9`，支援 `--outputTransport streamableHttp`。

動機請參見 `proposal.md`。

## Goals / Non-Goals

**Goals:**
- 以最少檔案數在 `Control Directory`（`GEMINI_LOCAL_MCP`）跑通單容器 `MCP Sandbox`。
- 確保 Chrome（主力）、Edge 與 Firefox 上的 `MCP SuperAssistant` 皆能無縫連接 `http://localhost:3006/mcp`。
- 在不增加雙容器複雜度的前提下，落實版本釘選、關閉遙測與 `/workspace` 路徑鎖定。

**Non-Goals:**
- 原型期不實作 `.bat` 互動選單、自動喚醒 Docker、桌面捷徑與 `Voyager` 提示詞整合。
- 原型期不安裝 Chromium / CJK 字型（不支援中文 Markdown 轉匯 PDF），亦不處理 `.pptx` 檔案（延至 v1+）。
- 原型期不部署反向代理 Origin 白名單與 `internal: true` 斷網 sidecar（參見 [ADR 0001](../../../docs/adr/0001-single-container-ephemeral-prototype.md)）。

## Decisions

1. **釘選基底鏡像 Digest 與代理套件版本**
   - **做法**：`Dockerfile` 使用 `FROM mcp/desktop-commander@sha256:5df787069e37bbed40b0dd41d4b3589ddd1c1530589efa0b3e41abc833974068`，並安裝 `@srbhptl39/mcp-superassistant-proxy@0.1.9`。
   - **取捨**：取代 `:latest`/`@latest`，避免企業環境下因上游更新導致 CLI 旗標或設定路徑異動而建置失敗。

2. **唯讀範本掛載 `dc-config.json` 與啟動重置（外加 Chromium stub 停用背景下載）**
   - **做法**：將本機 `./dc-config.json`（設定 `telemetryEnabled: false`、`allowedDirectories: ["/workspace"]`）以 `:ro` 掛載至 `/app/dc-config.json`，並在容器 `entrypoint.sh` 啟動時複製至 `/root/.claude-server-commander/config.json`；同時於鏡像內建置 `/usr/bin/chromium` stub 腳本。
   - **取捨**：`DesktopCommander 0.2.43` 的 `usageTracker` 會在每次工具呼叫後回寫 `usageStats` 至 `config.json`（直接掛 `:ro` 會觸發 `EROFS`），改為啟動時由 `:ro` 範本重置可同時確保宿主機範本不可寫入、每次重建皆回歸乾淨設定，且不影響工具回傳；`/usr/bin/chromium` stub 則阻止 `markdown.js` 於啟動時在背景下載 170MB 的 Chrome for Testing。

3. **容器程序與健康檢查設計**
   - **做法**：在 `docker-compose.yml` 啟用 `init: true`（由內建 `tini` 處理 PID 1 訊號與子進程回收）、`cap_drop: [ALL]`、`security_opt: [no-new-privileges:true]`、`restart: "no"`，並使用容器內建 `node -e "fetch('http://127.0.0.1:3006/health')..."` 執行健康檢查。
   - **取捨**：解決 Node 作為 PID 1 時 `docker compose down` 卡 10 秒的問題，且不依賴 Alpine `wget` 參數差異。

4. **多格式測試樣本生成方式**
   - **做法**：實作階段直接透過容器內 `DesktopCommander` 已內建的 Node 依賴（`exceljs`、`pizzip`/`@tiptap`、`pdf-lib`）一次性於 `/workspace/docs` 產出合法的 `sample.md`、`sample.docx`、`sample.xlsx` 與 `sample.pdf` 四份無敏感樣本檔（完全不在宿主機跑 `node`）。
   - **取捨**：嚴格遵守不在宿主機執行 Node 腳本的紅線，同時確保生成的 OOXML / PDF 樣本與 `DesktopCommander` 解析器 100% 相容。

## Risks / Trade-offs

- **[本機跨分頁呼叫風險]** → `mcp-superassistant-proxy` 預設 CORS 為 `*` 且無驗證；原型期以「僅掛載無敏感內容的 `testing_ai_workspace`」與「體驗完畢執行 `docker compose down`」緩解，v1+ 再升級為雙容器 Origin 過濾＋`internal: true` 網路（[ADR 0001](../../../docs/adr/0001-single-container-ephemeral-prototype.md)）。
- **[瀏覽器本地網路存取權限提示]** → 新版 Chrome / Edge 可能針對存取 `localhost:3006` 跳出「本地網路存取」授權提示，於 `README.md` 明確說明允許方式及 Firefox 連線步驟。
- **[`allowedDirectories` 不限制 `start_process`]** → 在 `README.md` 指引使用者於 `MCP SuperAssistant` 前端將 `Auto-Execute` 關閉，並取消勾選 `start_process` 等終端進程類工具（既省 Context Token 也避免誤觸）。
