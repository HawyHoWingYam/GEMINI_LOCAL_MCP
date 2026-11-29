# Gemini Local MCP

本專案將雲端對話式 AI 與受控的本機檔案環境橋接，讓使用者能在嚴格隔離邊界內以對話方式讀寫指定文檔並檢視專案內容。

## Language

**Control Directory（控制目錄）**:
存放本專案沙盒定義、設定與治理文件的宿主機根目錄。
_Avoid_: 安裝目錄, 工作區, 專案根目錄

**MCP Sandbox（MCP 沙盒）**:
封裝本地代理與工具服務的拋棄式隔離執行環境，銷毀重建不影響宿主機檔案。
_Avoid_: 工作台容器, 本地伺服器, 工作區

**Workspace Mount（掛載工作區）**:
明確授權並映射進 MCP Sandbox 供雲端 AI 存取的宿主機目錄集合。
_Avoid_: 共享資料夾, 開放目錄, 工作區

**Scratchpad Mount（讀寫試驗區）**:
允許雲端 AI 建立、修改與整理文檔的可讀寫 Workspace Mount。
_Avoid_: 辦公區, 文檔資料夾

**Repo Mount（唯讀專案區）**:
僅供雲端 AI 檢索與審閱、強制禁止寫入變更的唯讀 Workspace Mount。
_Avoid_: 專案資料夾, 代碼區
