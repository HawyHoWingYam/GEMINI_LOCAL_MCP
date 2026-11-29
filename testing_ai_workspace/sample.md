# Local MCP Workspace Prototype Verification (本地 MCP 工作區原型驗證)

## Overview / 概述

This sample Markdown document verifies UTF-8 reading and editing inside the sandboxed `/workspace/docs` mount.
本範例 Markdown 文件用於驗證在隔離容器 `/workspace/docs` 掛載目錄中的 UTF-8 檔案讀取與編輯功能。

## Verification Checklist / 驗證清單

- Markdown (`sample.md`): UTF-8 headings, bullet lists, and bilingual Traditional Chinese + English notes.
- Word (`sample.docx`): Valid OOXML package with `Heading1` and bilingual paragraphs（繁體中文與英文段落）。
- Excel (`sample.xlsx`): Structured `Projects` worksheet with header row and sample project records（專案進度範例資料）。
- PDF (`sample.pdf`): Standard Helvetica ASCII-only verification document for native PDF text extraction.
