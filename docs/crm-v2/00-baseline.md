# 台灣創業園 CRM 升級前盤點與差異報告

2027-01-01，Asia/Taipei。範圍為 fangwl591021/taiwan-startup-park，手冊 V1.0 第 1 節。原工作樹 codex/visitor-review-workbench 乾淨，另開乾淨工作樹驗證。未使用正式客戶內容或帳號。

## 發布來源

- git ls-remote 與本機 HEAD 同為 [71bfa90](https://github.com/fangwl591021/taiwan-startup-park/commit/71bfa90a08467cf9c76698fecd9889e5758c8928)，即 release/cloudflare。main a72f173 只有 README。[正式發布 53133479458](https://github.com/fangwl591021/taiwan-startup-park/actions/runs/53133479458) 成功。
- [與手冊 c9c9e2e 的差異](https://github.com/fangwl591021/taiwan-startup-park/compare/c9c9e2e...71bfa90) 為一筆提交、13 檔、+471/−44。extension 下 clients.js、manifest.json、panel.css、panel.html、panel.js、worker.js 升至 2.18.0，新增個人／群組切換與群組清單。0032_group_directory.sql、scripts/database.mjs、src/panel.ts、src/platform-webhook.ts 保存群組 ID、名稱與查詢。scripts/test-chat-extension.mjs、tests/employee.test.mjs、tests/platform-webhook.test.mjs 增加覆蓋。保留此版，凍結 0001–0032。
- 根套件 0.1.0，health 0.3.0，前端以內容摘要更新。Node 24.14.1／npm 11.11.0，鎖檔 Wrangler 4.177.0。正式 workflow 用 Node 22。release/cloudflare push 觸發發布，另有手動發布及初始化流程。P1 僅提交 feature/crm-v2-p1-authorization，目標分支的 PR 只做 Foundation 驗收。不得合併、手動發布或更動 workflow。

## 界線核對

以 Wrangler deployments status、versions view、d1 list 非敏感欄位、匿名首頁狀態和已成功的部署檢查交叉核對。以下三個版本各承接 100%。

| Worker | 版本 | 首頁、角色、資源 |
|---|---|---|
| taiwan-startup-park | 23d8a1cb-8dc0-4215-b349-15003ab680b8 | 302，管理 Access。DB 對應 taiwan-startup-park-prod、PLATFORM_DB 對應 taiwan-startup-park-platform-prod |
| taiwan-startup-park-staff | 4f7156bd-2620-42ea-9bed-3c608ce4370f | 200，獨立員工 session，WORKSPACE 服務綁定，不複製資料 |
| taiwan-startup-park-demo | cd5b5c8d-43cc-4640-8821-3fdc80b25a30 | 302，隔離驗證，taiwan-startup-park-demo 與 taiwan-startup-park-platform-demo |

正式 APP_ENV=production、DEMO_MODE=off、LINE_SEND_ENABLED=off、PLATFORM_RUNTIME_ENABLED=on。平台 workflow 設定每分鐘排程，sandbox 移除排程。未觀測實際觸發及投遞。保留原驗簽 webhook 精確路徑、平台和業者兩套來源、outbox 與 native 回補、借址第一期及數位分潤限制。無真人登入、真實 LINE／AI 呼叫、正式備份或正式 D1 資料查詢。

## 舊權限與影響

- auth.ts、employee.ts 分別核對 Access/session 以及帳密版本、在職狀態，維持 staff_users.role 六種既有值。operator_owner、operator_sales、operator_service、operator_finance、platform_admin、business_admin 不能直接改作新六職務。新總機、主管需要明確授權。平台與企業權益不推導個人權限。
- crm.ts 目前連結企業者依 businessScope，同企業一個案件可能擴大到共用聯絡人。舊 PATCH 接受狀態及聯絡資料，worker.ts 的案件有 owner_id，企業有 service_owner_id，LINE 另有 crm_line_links、panel_links，不能只用 assigned_id。會員／助手存取歷程覆蓋不一致。P1 要在服務端限制舊入口及外掛，不能以遮住按鈕代替。保留有效舊身分，衝突先拒絕並人工判斷。
- 既有 CRM／成交、來客、租戶合約與續期、應收、收退款、郵件、維運、聊天室、申請、到期提醒、歷程及防弊依現有模組授權。平台 runtime 與 upstream 鎖定，禁止混用資料庫。新增歸屬以原始欄位為準，另記異動，不回填重派。
- P1 擬增 0033，工作區預設關閉，啟用僅用隔離虛構資料。舊資料不得自動合併、重編、刪除或更改經辦。後續需逐一驗收再進下一階段。

## 驗證與還原

| 基線工作 | 結果 | 耗時 |
|---|---|---|
| npm ci、typecheck、build、npm test | PASS，163/163 | 6、4、5、14 秒 |
| worker:check、auth-runtime-check、根依賴稽核 | PASS，dry run、Miniflare、0 弱點 | 2、2、1 秒 |
| Playwright 員工站及手機 | PASS，57/57，含快取、身分切換及大量分頁 | 124 秒 |
| 既有外掛腳本 | PASS，22 組，含回補、浮層、媒體、無外送 | 138 秒 |
| 平台來源、schema、隔離安裝、型別、前後端及 audit | PASS，後端 1222、前端 592，兩包各 0 弱點 | 兩包測試 4、1 秒 |
| 平台 runtime、平台 UI | PASS，36、6 | 4、11 秒 |
| Wrangler DB --local 遷移、再次執行 | PASS，32 支、第二次無待執行 | 28、3 秒 |

最初兩組 UI 缺 chromium-1243，未跑到測試。於隔離路徑安裝鎖定版後完整重跑。Windows 依賴稽核以 npm.cmd audit --prefix 分別執行。沒有以既有 1255 取代測試版本。

本機 D1 隔離檔套用 32 支後以 scripts/database.mjs seed 建立兩個虛構業者。逐表排序摘要比對備份還原，83 表含 d1_migrations，共 138 列。operators 2、staff_users 10、businesses／contacts／crm_people／opportunities／conversations／messages／activity_events 各 5、address_contracts 1、receivables 2、mail_items 1、maintenance_tickets 1。sessions、employee_sessions、crm_line_links、line_connections、line_events、panel_links、crm_panel_uids、panel_line_sources、ledger_entries、review_flags 核對空表結構，其他表同步比對。integrity_check 正常，foreign_key_check 0，資料檔僅存本機 reports。非正式資料量。

未核准前不碰正式資料。未來核准發布前重核版本、綁定、排程及私有備份時間點，按業者比對鍵、金額、雜湊、關聯，再演練隔離還原。若發生越權、主流程中斷、錯帳、外送或遷移異常，停止啟用並保全證據。經批准先關閉新入口、暫停新寫入、回到前版相容 Worker，保留新增表與歷史。回復資料可能覆蓋新來客及付款，須另核准差異補登與復原時點，不能直接還原正式 D1。
