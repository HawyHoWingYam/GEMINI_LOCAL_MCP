# Tasks

## 1. 建立 MCP Sandbox 容器與安全設定

- [x] 1.1 建立 `Dockerfile`（釘選 `mcp/desktop-commander@sha256:5df787069e37bbed40b0dd41d4b3589ddd1c1530589efa0b3e41abc833974068` 與 `@srbhptl39/mcp-superassistant-proxy@0.1.9`），執行 `docker compose build` 並透過 `docker run --rm local/gemini-mcp-workspace:latest --help` 驗證 `--config`、`--outputTransport streamableHttp`、`--port`、`--healthEndpoint` 與 `--cors` 參數行為符合預期
- [x] 1.2 建立 `config.json` 與 `dc-config.json`（設定 `telemetryEnabled: false` 與 `allowedDirectories: ["/workspace"]`），並於容器內實測 `DesktopCommander` 啟動參數（如 `--no-onboarding`）與唯讀設定檔載入無報錯
- [x] 1.3 建立 `docker-compose.yml`（嚴格綁定 `127.0.0.1:3006:3006`、掛載 `./testing_ai_workspace:/workspace/docs:rw` 與唯讀設定檔、啟用 `init: true`、`cap_drop: [ALL]`、`no-new-privileges:true` 及 Node 健康檢查），執行 `docker compose config` 驗證編排語法無誤
- [x] 1.4 撰寫原型版 `README.md`（涵蓋 `docker compose up -d` / `down` 啟停、Chrome 主力及 Edge / Firefox 的 `MCP SuperAssistant` 連線設定、關閉 `Auto-Execute` 與精簡工具勾選建議），核對文件內容與設定檔路徑一致

## 2. 預置 Scratchpad Mount 多格式測試樣本

- [x] 2.1 在容器內使用 `DesktopCommander` 既有 Node 依賴（`exceljs`、`pizzip`、`pdf-lib`，全程不在 Windows 宿主機執行 `node`）於 `/workspace/docs` 生成無敏感內容的 `sample.md`、`sample.docx`、`sample.xlsx` 與 `sample.pdf`，並驗證宿主機 `testing_ai_workspace` 下 4 份檔案皆存在且大小大於 0

## 3. 整合冒煙驗收與拋棄式清理檢查

- [x] 3.1 執行 `docker compose up -d --wait` 啟動沙盒，檢查 `docker port gemini-mcp-workspace 3006` 僅顯示 `127.0.0.1:3006`，並從宿主機對 `/health` 與 `/mcp` 發送含 `Origin` 標頭的 `initialize` 與 `tools/list` 請求，驗證回傳 HTTP `200`、`Access-Control-Allow-Origin` 標頭與有效工具清單
- [x] 3.2 透過 `/mcp` 端點實測呼叫檔案工具讀取 `/workspace/docs` 內的 `.md`、`.docx`、`.xlsx`、`.pdf` 四份樣本並測試寫入與復原，同時驗證讀取 `/etc/passwd` 等 `/workspace` 以外路徑遭到拒絕
- [x] 3.3 執行 `docker compose down` 後檢查 `docker ps -a` 無殘留容器、`3006` 埠已釋放，且宿主機 `testing_ai_workspace` 內的 4 份樣本檔完整保留
