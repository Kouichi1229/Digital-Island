# Digital Island — 專案功能與目前進度

## 專案概述

Digital Island 是一個以島嶼環境與 AI 角色自主行動觀察為核心的模擬專案。專案由 Client 與 Server 組成：Client 負責島嶼場景及環境呈現，Server 負責遊戲資料、Lumi 的思考與行動流程，以及事件資料保存。

目前階段的基礎功能已完成。接下來的開發重點，會從基本環境與行動流程，進一步延伸到角色如何取得、保存及使用島上的資源。

## 目前已完成的基本功能

### 1. 島嶼環境與資源生成

- 已建立島嶼場景及基本環境呈現。
- 島嶼初始啟動時，會隨機生成 **8 個資源**。
- 遊戲日期推進至隔天時，島上會有新的資源出現。
- Client 負責呈現島嶼與資源；Server 負責提供及保存資源資料。

資源資料的本機儲存位置：

```text
server/data/resources.json
```

### 2. 環境感知與資源管理

- Client 已具備環境感知及資源管理相關模組。
- 島嶼場景能呈現環境中的資源，作為角色觀察環境及規劃行動的基礎。
- Server 提供資源資料的讀取與更新功能。

### 3. Lumi 角色行動流程

Server 已建立 Lumi 的基本控制流程，包含：

- AI 思考與行動決策。
- 角色狀態管理。
- 行動完成回報。
- 行動逾時處理及自動恢復。
- 觀察、經驗、想法與日誌等記憶資料的記錄介面。

### 4. Generation 與事件資料保存

Lumi 的每次 Server 啟動會建立一個新的 Generation。當 Lumi 死亡，或 Server 收到關閉訊號時，該 Generation 會被標記為完成。

每個 Generation 都有獨立資料夾，事件以 JSON Lines（JSONL）格式逐筆追加保存；每一行都是一筆獨立的 JSON 事件。

**事件資料位置：**

```text
server/data/lumi/generations/<generation_id>/events.jsonl
```

**Generation 中繼資料位置：**

```text
server/data/lumi/generations/<generation_id>/generation.json
```

中繼資料包含：

| 欄位 | 說明 |
| --- | --- |
| `generation_id` | 該次 Generation 的識別碼 |
| `created_at` | Generation 建立時間 |
| `status` | Generation 狀態：`active` 或 `completed` |

每筆事件包含以下欄位：

| 欄位 | 說明 |
| --- | --- |
| `sequence_number` | 該 Generation 內的事件序號 |
| `timestamp` | 事件發生時間 |
| `type` | 事件類型 |
| `content` | 事件的詳細內容 |

目前已接入事件保存流程的類型包括：

- `server_shutdown`：Server 收到關閉訊號。
- `death`：Lumi 死亡。
- `action_decision`：Lumi 做出行動決策。
- `action_completed`：Lumi 完成行動。
- `observation`：觀察記錄。
- `experience`：經驗記錄。
- `thought`：想法記錄。
- `journal`：日誌記錄。

事件會在對應功能實際呼叫記錄流程時寫入；事件保存機制本身不會自動產生觀察、想法或日誌內容。

### 5. 執行資料與版本控制

以下路徑屬於 Server 執行時產生的資料，已由根目錄的 `.gitignore` 排除，不會隨一般程式碼提交至 GitHub：

```text
/server/data/
```

因此，`resources.json` 與 Lumi 的 Generation 事件紀錄會保存在執行環境中，不會被當成專案原始碼版本控制。

## 未來改進方向

### 1. 完善角色獲取資源的判斷

後續需要強化角色對資源的辨識與取得判斷。角色不應只是移動到資源附近，還需要能判斷自己是否真的成功取得該資源。

### 2. 建立角色背包系統

規劃為角色加入背包，用來保存角色已取得的資源種類、數量及變化。透過背包資料，可以進一步確認：

- 角色是否有把島上的資源收集起來。
- 角色實際取得了哪些資源，以及各有多少。
- 角色是否有使用背包中的資源。
- 資源使用前後，背包內容如何變化。

### 3. 追蹤資源的完整流向

未來可串接資源生成、角色取得、放入背包及使用等事件，建立資源的完整生命週期紀錄。如此便能從資料中觀察角色是否真正利用環境資源，而不只是執行移動行為。

## 目前開發階段總結

Digital Island 已完成目前階段的基本功能，包括島嶼場景、初始及每日資源生成、Client 與 Server 的基本整合、Lumi 行動控制流程，以及 Generation 事件資料保存。

**下一階段的核心工作是建立角色背包，並完善角色取得與使用資源的判斷。**

這將讓專案從「角色能在島上活動」，逐步進展到「能觀察並驗證角色如何取得、保存及使用環境資源」。
