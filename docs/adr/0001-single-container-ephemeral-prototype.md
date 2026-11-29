# 原型期採用無反向代理之單容器拋棄式架構

原型階段（v0）決定僅部署單一 `MCP Sandbox` 容器並綁定本機迴路 `127.0.0.1:3006`，不額外引入反向代理 Origin 白名單與 `internal: true` 斷網 sidecar。此取捨是為了同時兼容 Chrome、Edge 與 Firefox 擴充套件（避免在初期維護跨瀏覽器 `chrome-extension://` 與 `moz-extension://` 來源規則）並將配置壓縮至最簡；其潛在的本機跨分頁呼叫風險，在原型期改以「僅掛載無敏感資料的 `Scratchpad Mount`（`testing_ai_workspace`）」、「唯讀鎖定 `dc-config.json`（關閉遙測並限制 `/workspace`）」、「移除容器 Linux capabilities」及「使用完畢立即 `docker compose down` 銷毀」作為補償控制。
