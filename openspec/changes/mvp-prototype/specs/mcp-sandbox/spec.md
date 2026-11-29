# Spec Delta

## Purpose

提供僅綁定本機迴路的單容器 `MCP Sandbox` 執行環境，將網頁版 AI 瀏覽器擴充套件（Chrome、Edge、Firefox）安全橋接至容器內檔案工具，全程不在 Windows 宿主機直接啟動任何 `node` 或 `npx` 常駐子進程。

## ADDED Requirements

### Requirement: Host-free container execution
系統 MUST 將本地代理與底層 MCP 工具伺服器完全封裝於單一 Docker 容器中執行，且 MUST NOT 在 Windows 宿主機上直接執行 `node`、`npm` 或 `npx` 來安裝或啟動 MCP 服務。

#### Scenario: Containerized startup without host Node process
- **WHEN** 使用者啟動 `MCP Sandbox`
- **THEN** 代理與 MCP 工具子進程皆僅存在於容器命名空間內，Windows 宿主機不存在對應的 `node` 或 `npx` 常駐進程

### Requirement: Loopback-only network exposure
`MCP Sandbox` MUST 僅將服務連接埠綁定至宿主機本機迴路 `127.0.0.1:3006`，且 MUST NOT 綁定至 `0.0.0.0` 或對區域網路暴露連接埠。

#### Scenario: Port binding inspection
- **WHEN** 檢查運行中容器的連接埠映射狀態
- **THEN** 連接埠映射嚴格顯示為 `127.0.0.1:3006->3006/tcp`，不包含 `0.0.0.0`

### Requirement: Streamable HTTP and cross-browser CORS endpoint
`MCP Sandbox` SHALL 於 `/mcp` 提供 `Streamable HTTP` 協定端點、於 `/health` 提供健康檢查端點，並回傳相容於 Chrome、Edge 與 Firefox 瀏覽器擴充套件的 CORS 回應標頭。

#### Scenario: Health check and MCP initialize handshake
- **WHEN** 本機客戶端對 `http://127.0.0.1:3006/health` 發送 `GET` 請求並對 `http://127.0.0.1:3006/mcp` 發送合法的 JSON-RPC `initialize` 請求（含 `Origin` 標頭）
- **THEN** `/health` 回傳 HTTP `200`，且 `/mcp` 回傳 HTTP `200`、有效的 `serverInfo`/`capabilities` 以及允許跨域存取的 `Access-Control-Allow-Origin` 標頭

### Requirement: Baseline sandbox hardening and telemetry opt-out
`MCP Sandbox` MUST 預設關閉底層工具遙測（`telemetryEnabled: false`）、透過唯讀後端設定範本於每次啟動時強制重置並將檔案工具存取範圍限制於 `/workspace`，並啟用 `init: true`、`cap_drop: [ALL]` 與 `no-new-privileges:true`。

#### Scenario: Read-only backend guardrail enforcement
- **WHEN** 容器啟動並載入後端設定，或工具嘗試透過檔案工具存取 `/workspace` 以外的容器系統路徑（如 `/etc/passwd`）
- **THEN** 遙測保持停用狀態、宿主機設定範本維持唯讀不可寫入，且 `/workspace` 範圍外的檔案工具請求遭到拒絕
