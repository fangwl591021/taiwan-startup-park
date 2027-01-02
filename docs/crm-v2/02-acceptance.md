# P2 完整客戶操作稽核｜驗收與差異報告

台灣創業園 · 2027-01-01（台北時間） · 隔離驗收 · 正式環境未部署

## 本次交付

第一階段已由 Tony 驗收。第二階段以 [P1 15e1faf](https://github.com/fangwl591021/taiwan-startup-park/commit/15e1faf9c33909eaab11555ee7413d17774fe187) 建立獨立分支 `feature/crm-v2-p2-audit`。[第一階段 PR #24](https://github.com/fangwl591021/taiwan-startup-park/pull/24) 尚未合併。重查遠端發布分支仍為 [71bfa90](https://github.com/fangwl591021/taiwan-startup-park/commit/71bfa90a08467cf9c76698fecd9889e5758c8928)。

- [047eb61 聊天室搜尋框修正](https://github.com/fangwl591021/taiwan-startup-park/commit/047eb61560ed6abf2c804806c9199cbacbed935f) 獨立保留外掛調整與測試。
- [4c41129 操作稽核與回歸](https://github.com/fangwl591021/taiwan-startup-park/commit/4c411297188f95347d3fbb758ad9d41f166fe6c7) 包含資料庫、API、後台、背景處理及虛構資料截圖。
- [純 P2 程式差異](https://github.com/fangwl591021/taiwan-startup-park/compare/15e1faf9c33909eaab11555ee7413d17774fe187...4c411297188f95347d3fbb758ad9d41f166fe6c7)、[本分支草稿 PR](https://github.com/fangwl591021/taiwan-startup-park/pulls?q=is%3Apr+head%3Afeature%2Fcrm-v2-p2-audit)、[本分支 CI](https://github.com/fangwl591021/taiwan-startup-park/actions/workflows/foundation.yml?query=branch%3Afeature%2Fcrm-v2-p2-audit)。PR 以 release/cloudflare 為審查基準以執行既有驗收流程，累積差異包含 P1。審查 P2 請用前述純差異。未推送到發布分支或 main。
- 本報告列本機執行結果。GitHub 驗收另見 PR 的 Checks。未合併、未安裝外掛、未改正式資料、設定、Webhook、排程、憑證或流量。AI 自動回覆維持關閉。

## 保留範圍與檔案對照

| 部位 | 保留 | P2 變更 |
|---|---|---|
| 借址 D1 | 原 0001–0033、全部舊表、ID、聯絡人、客戶歸屬與歷程 | `migrations/0034_crm_audit.sql` 增加設定、事件、補送、核對四表，八個索引、四個觸發器。更新 `scripts/database.mjs` 與 `scripts/check-crm-v2-d1.mjs`。 |
| 身分及主路由 | 既有登入、職務、模組與操作範圍 | `src/` 下 auth、employee、worker、types、shared、workspace-common 加入每個請求獨立的稽核狀態。新增 audit-catalog、security-audit、audit-center。沿用原 audit helper。 |
| CRM／借址 | 客戶、案件、聯絡人鏡像、交接、合約、租戶、收退款與訪客 | crm、crm-governance、operations、visitors、review、mail-notifications 連接查詢、版本、異動欄位或歷程編號。保留 P1 欄位遮罩與後端權限。 |
| LINE／外掛 | 原 OA 驗簽、收回、防重、允許外送條件、員工身分、原協定及個人／群組分流 | line、line-settings、platform-webhook、panel 加入來源、服務作業及重試紀錄。`extension/panel.css` 僅縮小聊天室搜尋框，未改版號、權限、同步邏輯及已安裝目錄。 |
| 平台 | 數位平台獨立 DB、上游版本鎖、模組權益、借址一期付費範圍、分潤限制 | src/platform、platform/runtime/worker.mjs 記入口範圍與回應，staff-entry.mjs 增加靜態模組路徑。未改上游、金流或資源綁定。 |
| 工作台 | 原側欄、操作歷程、登入與原來頁面 | `src/web/` 下 app、workbench、新增 audit-center，配合 public/app.css、scripts/build.mjs，稽核查詢不走一般頁面快取。 |
| 測試 | 原測試保留 | 新增 tests/crm-v2-p2.test.mjs、tests/ui/crm-v2-p2.spec.mjs。補強 tests/platform-webhook.test.mjs、scripts/test-chat-extension.mjs。 |

## 操作及可見範圍

1. 隔離測試資料僅為指定業者開啟 `crm_audit_settings.enabled`。缺少設定或值為 0 時，不顯示入口、不記此業者新事件，稽核 API 回 404。P1 授權開關、模組權益及原保護規則仍分別生效。需先有 0034 相容結構。
2. 業者管理員進「主管核查 → 操作稽核中心」。可按人員 ID、客戶 ID、資源 ID、事件、結果、來源、起訖時間篩選。台北時間輸入，起點含、終點不含。拒絕次數按請求識別去重，明細保留原行為及拒絕事件。例如一筆未授權匯出只計一次拒絕。
3. 點「詳情」核對職務快照、發生時間、請求編號、異動摘要、結果及原因。按「關閉」或 Esc 回清單。查閱代表 API 已回傳，無法判定人員是否看完、另行截圖或讀取本機已快取內容。
4. 主管限事件當時與目前均屬自己有效團隊的業務或主管紀錄，轉組後兩組均不得藉轉組取得歷史。一般員工不得直接查詢。管理員只查本業者。「稽核狀態」限管理員，顯示最近核對、異常待補送、已補記失敗、最近 24 小時實際觀察事件。入口、詳情、狀態的查閱也留紀錄。
5. 舊「操作歷程」維持原時間與經辦人，標明歷史覆蓋不完整。無回填、無虛構過往閱讀紀錄。搜尋框改為單行 40 CSS 像素，移除垂直容器分配給它的額外高度，名單保有獨立捲動區。

[桌機清單](p2-desktop.png) · [桌機詳情](p2-detail-desktop.png) · [手機清單](p2-mobile.png) · [手機詳情](p2-detail-mobile.png) · [外掛搜尋框](p2-room-filter.png)

## API 與資料保護

| 介面 | 限制與回傳 |
|---|---|
| GET /api/audit/events | 須有效登入、CRM 模組與指定角色。支援 actor、customer、resource、action、category、result、source、from、to、cursor、limit。每頁預設 30，最多 100，使用 UTC 時間與事件 ID 雙欄排序及游標，拒絕重複或未知篩選。 |
| GET /api/audit/events/:id | 同範圍檢查。跨域事件回 404。主管不取 session、搜尋摘要、作業編號及重試。 |
| GET /api/audit/coverage | 本業者管理員只讀。事件分類及外掛動作清單為支援範圍，近 24 小時統計另列。 |
| 匯出或改刪 | 客戶與稽核匯出拒絕並稽核，不生成檔案。無稽核編輯或刪除介面，資料表觸發器拒絕更新、刪除、同編號取代。 |

登入採後端身分與職務。請求狀態逐次隔離，搜尋只保留條件類型、依業者隨機鹽計算的正規化摘要與可取得的回傳筆數。多頁清單記該頁回傳量。敏感欄位只記變更欄位、版本或歷程引用。新稽核表不保存原始 Cookie、密碼、Token、電話、Email、對話、附件、文件、金流憑證或完整查詢字串。未啟用裝置及 IP 指紋。拒絕及失敗省略客戶和資源編號。

匿名登入失敗無法安全指派業者，獨立的 `anonymous_access` 預設關閉。任何一個已啟用工作區另開此項時，才記錄共用入口的匿名拒絕與登入失敗。未確認身分時業者與人員留空，租戶無法查詢。此設定有全站入口影響，正式使用前須另核准。

## 寫入、故障和復原

- 保留原業務歷程。已接入的借址寫入在同一 D1 batch 中，依實際異動或受保護的歷程列追加事件。保留原本的 changes() 與版本檢查。授權、揭露等重要操作也檢查同批事件是否真的存在。版本衝突記 conflict，已處理的識別碼回 replay，重送不再建立成功事件。
- 敏感讀取在回應送出前完成稽核。故障時回 503，不回傳內容。需要稽核的本地交易若失敗，回滾並記錄 CRM_AUDIT_WRITE_FAILED 和請求 ID。可寫入補送表時只排入最小化的失敗事件，補送不重做業務或傳送 LINE。整個 DB 故障時無法在同一 DB 保證保存證據，另記 CRM_AUDIT_OUTBOX_UNAVAILABLE，需由維運核查記錄。
- 借用既有 scheduled 入口，每輪最多補送 25 筆，按嘗試次數及時間排序。每輪最多核對 10 個已啟用、未核對或逾 24 小時的業者，檢查筆數與四個觸發器，異常記 CRM_AUDIT_INTEGRITY_FAILED。實際時效取決於排程是否運行。查核失敗時保留證據、核對備份與待補送，不直接手改事件。
- LINE 收件、處理、投遞及背景風險核查依來源記服務事件。投遞沿用原 lease 及重試鍵，第三方回應與本機落盤錯誤分開處理。外掛回補記錄經驗證的回報人與同請求的服務狀態，依外掛回報的 run 及人員產生摘要。這只能證明經授權外掛送達的狀態。
- 平台跨資料庫只記入口和回應，無法以單一 D1 批次回滾已在外部完成的動作。未接入其他平台內部資料層、Cloudflare Access 在 Worker 前已拒絕的請求、直接 SQL 或外掛純本地行為。未開放新合併、匯出審批／產檔／撤回、遷移作業、正式通知工作。分類字典內有預留項目，只有實際操作才會產生事件。
- 追加保護、筆數與觸發器核對不具備抵抗基礎設施管理權修改內容的保證。外部不可改備援、留存期限、匿名化與刪除政策、值班告警通知皆未啟用，需另核准。舊歷程內容和既有可見範圍未批次更改。

## 手冊 3.5 驗收

測試以程式內的虛構業者、員工、客戶及隔離資料庫執行。測試名稱 P2.x 對應 [API 測試](../../tests/crm-v2-p2.test.mjs)，另有 [平台 Webhook](../../tests/platform-webhook.test.mjs)、[瀏覽器測試](../../tests/ui/crm-v2-p2.spec.mjs) 及 [D1 競爭測試](../../scripts/check-crm-v2-d1.mjs)。

| 項目 | 結果 | 可重現證據 |
|---|---|---|
| 1. 逐路徑辨識 | PASS | P2.1、2.2、2.3、2.7、2.8、2.9。清單、詳情、搜尋、助手、對話、合約、帳務、附件預覽／下載、410、封存、恢復、授權、員工憑證、匯出拒絕、服務投遞。核對 actor、來源、時間、識別、結果及遮罩。 |
| 2. 異動、衝突、冪等與隱私 | PASS | P2.2、2.3、2.7、2.8。修改客戶與聯絡人鏡像、金額收據及跟進重送、內容衝突、交接核准與退回。Miniflare 兩個派案競爭，200／409 各一次，單一歸屬、收據及成功事件。共享 OA 設定競爭回 409，零筆假成功。 |
| 3. 授權、不可修改及查詢自稽核 | PASS | P2.4。跨業者、跨團隊、調職前後、一般人員、直接更新／刪除／取代、越權詳情、非法游標與分頁。七次拒絕請求未因同次多筆事件重複計算。管理員與主管查詢留痕。 |
| 4. 故障、告警、補送及效能 | PASS | P2.5、silent audit failure、P2.6、Miniflare。故意中止寫入及無聲略過單筆都攔下揭露和授權，無殘留收據。三筆失敗補記後再次執行未重複，故意製造計數不符有告警。100 個本機並發清單請求對應 100 個不同 ID，本輪 268 ms，游標查詢使用 cae_time。 |
| 5. 舊歷程相容 | PASS | P2.3 與 0034 前後摘要。原時間、經辦人仍可見，歷史列完整保留，沒有將測試舊歷程補成新稽核。 |

## 共同回歸

Windows、Node v24.14.1、鎖定依賴、Miniflare、Wrangler 本機 D1、隔離 Chromium，外部訊息用模擬回應。各套測試獨立計數，沒有將單獨重跑或綜合套件內的同一測試重複加總。

| 編號 | 結果 | 測試及觀察 |
|---|---|---|
| R01 登入 | PASS | employee login is isolated、hosted simulation、Access redirect、P1.5、P2.1／2.7。原授權、停權與登入隔離，auth-runtime-check 公開憑證匯入驗證通過。 |
| R02 客戶資料 | PASS | CRM migration preserves contacts、signed LINE contact becomes CRM、P1.2、P2.3，原聯絡人、LINE 關聯與歸屬。 |
| R03 成交與轉租戶 | PASS | manual CRM to case to tenant、desktop core journey、stage, version and lost reason、P1.3。 |
| R04 租約 | PASS | contracts validate dates、ending an address contract、confirmed contiguous renewal、P2.1。 |
| R05 帳務 | PASS | partial receipts and linked refunds、competing ledger versions、P2.8。分次收款、退款及防重複入帳。 |
| R06 信件與維運 | PASS | assigned service、mail notification preview、service attention、P1.4。保留承辦、交接與通知預覽。 |
| R07 LINE 接收 | PASS | webhook redelivery、平台驗簽、收回、群組隔離、設定競爭、P2 shared OA receipt。 |
| R08 外送與外掛 | PASS | outbox enable gate、429、5xx、P1.6、P2.7／2.9 及外掛 22 組。核對重試鍵、頭貼、訊息、媒體、分流及同步。 |
| R09 業務歷程與防弊 | PASS | private monitor、four monitor tabs、P2.3／2.8，核查說明不複製入安全稽核。 |
| R10 平台 | PASS | 來源鎖驗證 369 檔。schema 檢查 54 次 migration、131 表、零測試帳號。上游後端 1,222、前端 592、runtime 36、平台 UI 6 項通過。 |
| R11 多業者與權限 | PASS | P1.1–1.6、P2.1–2.9、普通員工無入口。涵蓋兩業者、兩團隊、六類職務、直接 API、私有媒體與無權查閱。 |
| R12 增量及還原 | PASS | 0034 本機套用、重跑無待套用、兩組分開還原、逐表摘要、外鍵與完整性檢查，詳下。 |
| R13 介面與效能 | PASS | 後台 1536×960 及 390×844 操作篩選、狀態、詳情、關閉及無橫向溢出。租戶 1,001 筆共 21 頁、每頁最多 50 並使用 businesses_tenant_page。外掛 1280×720、1504×800、1920×1080 搜尋框均 40 px，名單分別約 389、469、749 px。 |

### 執行結果

- 根目錄 npm ci、npm run typecheck、npm run build、npm test、npm run test:e2e、npm run worker:check 全通過。P1 基線 169 項，P2 共 180 項通過、0 失敗、0 略過。新增十項專屬測試及一項平台 OA 測試。工作台瀏覽器 63 項全通過，含三項新增稽核 UI。外掛另跑 node scripts/test-chat-extension.mjs，22 組 PASS。
- node scripts/check-crm-v2-d1.mjs 使用 Miniflare，預期的注入故障有 CRM_AUDIT_WRITE_FAILED 記錄。node scripts/auth-runtime-check.mjs、兩支原發布前腳本的 node --check 通過。工作台與整合平台 Worker 均僅本機打包 dry-run。
- 依發布工作流程驗證上游鎖、schema、前後端依賴與測試、建置、平台 runtime 及平台 UI。Windows 以 npm.cmd 分別執行根目錄和上游前後端 audit --audit-level=high，三者均回報 0。原 Linux 的 audit 包裝腳本以等效分開命令驗證。正式教學影片下載、錄製、正式預檢和發布作業不在本次範圍。
- 程式回歸無 FAIL 或 BLOCKED。採用測試資料及本機量測，沒有在正式客戶、真實 LINE 外送、實際排程、無痕 Chrome 或正式負載做驗收。本機效能數據僅供參考，新增索引、每次讀取的寫入與拒絕次數統計會增加 DB 負擔，需依試行流量估算。

## 遷移前後及復原

資料庫只使用本機獨立 D1。套用 0001–0033 及虛構測試資料後，產生備份並還原至另一檔案。套用 0034 後重複執行 Wrangler 本機 migration，顯示 No migrations to apply。另在 Miniflare 重跑結構。升級後再備份及獨立還原，兩次均比對筆數和內容摘要、PRAGMA integrity_check 為 ok，foreign_key_check 零筆。

| 檢查 | 0033 | 0034 |
|---|---:|---:|
| 一般表含 d1_migrations | 90 | 94 |
| 原有業務及系統表，不含遷移追蹤 | 89 | 89 |
| 原表合計列數，不含遷移追蹤 | 106 | 106 |
| activity_events | 5 | 5 |
| d1_migrations | 33 | 34 |
| 四個新增稽核表初始列數 | 不適用 | 0 |

原 89 表逐表摘要一致。測試 DB、還原檔和執行紀錄保留在本機忽略目錄，不進版本庫。沒有備份或存取正式資料內容。

若未來獲准，發布前必須再核對 Worker 與 D1、前版、資源與備份。先套相容結構，再部署相容後端，保持關閉，經核准才對指定業者試行。若有越權、資料不一致、稽核缺失、重複投遞或顯著變慢，依核准程序停止受影響功能並保全記錄，回復先前相容程式。保留 P1 權限與新舊資料，禁止刪表或整庫回捲。若需還原正式資料，先列差異及補登方式並另行請准。

## 驗收決策

- 待 Tony 驗收 P2，另確認稽核留存、封存、刪除與外部備援、匿名入口、試行工作區及主管範圍。匯出權限、核准人及保存條件仍待決定。
- **暫不進入下一階段。** 本次僅提交 P2 供驗收，未開發 P3。
- **未執行正式部署。** 未批准任何正式資料寫入、程式發布、設定變更或外掛安裝。
