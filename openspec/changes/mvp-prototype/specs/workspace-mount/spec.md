# Spec Delta

## Purpose

定義宿主機測試目錄與 `MCP Sandbox` 之間的 `Scratchpad Mount` 掛載契約，確保雲端 AI 能在受控邊界內讀寫原生支援的多格式樣本文檔，同時保障宿主機其餘路徑不暴露且容器銷毀後檔案完整保留。

## ADDED Requirements

### Requirement: Isolated Scratchpad Mount mapping
原型系統 MUST 僅將宿主機 `testing_ai_workspace` 目錄以可讀寫模式（`:rw`）映射至容器內 `/workspace/docs`，且 MUST NOT 掛載宿主機磁碟根目錄、使用者憑證目錄或含機密之真實專案目錄。

#### Scenario: Scoped read-write access inside Scratchpad Mount
- **WHEN** 容器內檔案工具於 `/workspace/docs` 建立、修改與刪除檔案
- **THEN** 變更即時同步反映於宿主機 `testing_ai_workspace` 目錄，且容器無法看見未掛載的其他宿主機目錄

### Requirement: Multi-format native sample documents
`Scratchpad Mount` SHALL 預置無敏感內容的 `.md`、`.docx`、`.xlsx` 與 `.pdf` 四種原生支援格式樣本檔，供使用者在首次連線後立即驗證目錄列舉、結構化讀取與內容修改能力。

#### Scenario: Multi-format sample discovery and reading
- **WHEN** 使用者透過瀏覽器擴充套件請求列舉 `/workspace/docs` 並讀取其中的 `.md`、`.docx`、`.xlsx` 與 `.pdf` 樣本檔
- **THEN** MCP 檔案工具成功回傳 4 份樣本檔清單與各格式的結構化文字或表格內容，不回傳不支援二進位格式錯誤

### Requirement: Ephemeral container lifecycle with host file persistence
當使用者關閉 `MCP Sandbox` 時，系統 MUST 徹底移除容器並釋放 `3006` 連接埠，同時 MUST 完整保留宿主機 `Scratchpad Mount` 內的所有樣本與新建檔案。

#### Scenario: Clean teardown preserves workspace files
- **WHEN** 執行 `docker compose down` 停止沙盒
- **THEN** `gemini-mcp-workspace` 容器被移除且 `127.0.0.1:3006` 不再被佔用，而宿主機 `testing_ai_workspace` 內的檔案維持完好
