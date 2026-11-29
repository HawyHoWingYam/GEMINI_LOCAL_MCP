# Proposal

## Why

在裝有企業 EDR（SentinelOne）的 Windows 工作機上，我們需要讓網頁版 Gemini（支援 Chrome、Edge、Firefox）能安全地讀寫本機測試文檔，且全程不在宿主機直接執行 `npx`/`node` 常駐子進程。先建立一個最小可運行的原型（Prototype v0），能以最低複雜度驗證「瀏覽器擴充套件 ↔ 本機 Docker 隔離容器 ↔ 多格式文檔讀寫」的核心體驗，確認順手後再逐步擴充自動化腳本與進階防護。

## What Changes

- 在 `Control Directory`（`GEMINI_LOCAL_MCP`）建立單容器 `MCP Sandbox` 核心定義檔（`Dockerfile`、`config.json`、`dc-config.json`、`docker-compose.yml`），不依賴宿主機 Node/npm 環境。
- 釘選經過實測查證的上游基底鏡像索引（`mcp/desktop-commander@sha256:5df78706...`）與代理版本（`@srbhptl39/mcp-superassistant-proxy@0.1.9`），預設提供 `Streamable HTTP`（`http://localhost:3006/mcp`）與 `/health` 健康檢查端點。
- 納入零摩擦後端安全護欄：唯讀掛載 `dc-config.json` 關閉預設遙測（`telemetryEnabled: false`）並將檔案工具範圍限制於 `/workspace`，同時啟用 `init: true`、`cap_drop: [ALL]` 與 `no-new-privileges:true`。
- 將本機 `testing_ai_workspace` 作為唯一的 `Scratchpad Mount` 映射至容器 `/workspace/docs:rw`，並預置 4 種原生支援格式的無敏感測試樣本（`.md`、`.docx`、`.xlsx`、`.pdf`）。
- 明確將 `.bat` 互動選單、桌面捷徑、`Voyager` 擴充套件、中文 Markdown 轉匯 PDF、`.pptx` 簡報支援、真實專案 `Repo Mount` 及反向代理 Origin 白名單 sidecar 列為原型期範圍外（留待 v1+ 演進）。

## Capabilities

### New Capabilities
- `mcp-sandbox`: 單容器隔離沙盒服務，涵蓋本機迴路綁定（`127.0.0.1:3006`）、`Streamable HTTP` 協定暴露、跨瀏覽器（Chrome / Edge / Firefox）擴充套件連線相容性、健康檢查與後端安全護欄（版本釘選、遙測關閉、範圍鎖定與容器降權）。
- `workspace-mount`: 宿主機掛載工作區與多格式文檔存取能力，涵蓋 `Scratchpad Mount`（`testing_ai_workspace` -> `/workspace/docs:rw`）讀寫隔離、拋棄式容器重建後宿主檔案持久化，以及 `.md`、`.docx`、`.xlsx`、`.pdf` 原生樣本讀寫驗證。

### Modified Capabilities
<!-- 無既有規格變更 -->

## Impact

- **新增檔案（於後續實作階段產出）**：`Dockerfile`、`config.json`、`dc-config.json`、`docker-compose.yml`、`README.md`（精簡版啟停與三瀏覽器連線指引），以及 `testing_ai_workspace/` 下的 4 份測試樣本檔。
- **外部依賴**：宿主機 Docker Engine / Docker Compose v2、容器內 `mcp/desktop-commander` 與 `@srbhptl39/mcp-superassistant-proxy@0.1.9`、瀏覽器端（以 Chrome 為主，相容 Edge 與 Firefox）`MCP SuperAssistant` 擴充套件。
- **安全邊界**：嚴格遵守無宿主機 `npx`/`node` MCP 進程紅線與 [ADR 0001](../../../docs/adr/0001-single-container-ephemeral-prototype.md) 的拋棄式啟停補償控制。
