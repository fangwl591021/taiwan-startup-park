# P1 職務、權限與客戶歸屬　驗收與差異報告

2027-01-01 台北時間 ｜ 台灣創業園 ｜ 僅供審查 ｜ 未部署

基準為 [release/cloudflare 71bfa90](https://github.com/fangwl591021/taiwan-startup-park/commit/71bfa90a08467cf9c76698fecd9889e5758c8928)。先提交[基線盤點 93d3f05](00-baseline.md)，再在 feature/crm-v2-p1-authorization 實作 [0d36c63](https://github.com/fangwl591021/taiwan-startup-park/commit/0d36c636db071e2ce445eabfe1239609b3d8360b)。[候選 PR 與檢查](https://github.com/fangwl591021/taiwan-startup-park/pulls?q=is%3Apr+head%3Afeature%2Fcrm-v2-p1-authorization) 和 [CI 執行紀錄](https://github.com/fangwl591021/taiwan-startup-park/actions/workflows/foundation.yml?query=branch%3Afeature%2Fcrm-v2-p1-authorization) 以 GitHub 該次提交為準。

## 範圍與原功能保留對照

| 範圍 | 原有行為與資料 | P1 的變更 |
|---|---|---|
| 身分與工作區 | staff_users.role、Access、帳密驗證、既有 session 與模組權益 | src/crm-policy.ts、types.ts、employee.ts、worker.ts 每次依已驗證帳號解析現職。總機與主管須對原業務帳號另授權。職務改變撤銷該人的兩類 session，包含使用 employee_sessions 的外掛。 |
| CRM 與案件 | 原客戶 ID、企業、LINE 身分、標籤、案件與租戶分開保留 | src/crm-governance.ts、crm.ts 及 worker.ts 加入待派、公海授權、申請核准、歷程、欄位投影、限時查閱。姓名及電話相同不自動併檔。舊入口在未試行時沿用原合約。 |
| 租戶與帳務 | 合約、到期提醒、收退款、郵件及維運作業 | src/operations.ts、address-attention.ts 在試行工作區限制業務讀取維運內容。保留原承辦、有效期間、明細、付款及預警規則。 |
| LINE 與外掛 | 2.18.0 個人與群組分流、Webhook、API、回補、人工訊息、外掛協議 | src/panel.ts 限制職務與對應範圍。src/line.ts 在原佇列投遞前重查授權。未改發送開關、頻道、Webhook、AI、自動回覆、外掛原始碼或已安裝版本。 |
| UI | 舊導覽、URL、登入、員工建立及 CRM 入口 | src/web 下 app.ts、workbench.ts、line-workspace.ts、governance.ts、public/app.css，依職務顯示原工作台內的頁面。scripts/build.mjs 納入資產摘要，platform/runtime/staff-entry.mjs 僅新增靜態模組路徑。 |
| 數位工作區 | 平台權益、借址第一期、數位計價及分潤限制 | 原 runtimeContext 與 upstream 保持不變。未改平台 D1、R2、設定檔、排程、依賴鎖、workflow、流量及網域。 |
| 結構與驗收 | 0001–0032 全部保留 | migrations/0033_crm_authorization.sql、scripts/database.mjs。新增 tests/crm-v2-p1.test.mjs、tests/ui/crm-v2-p1.spec.mjs、scripts/check-crm-v2-d1.mjs 與兩張虛構測試截圖。 |

## 資料與權限規格

- 只在借址 DB 追加七表。crm_v2_settings 管理業者開關、授權版次及提醒天數，沒有設定就不啟用。crm_teams、crm_staff_role_grants 以單一有效團隊配合歷次職務紀錄與 crm_current_jobs 檢視。crm_customer_assignments 記錄主責起迄，crm_assignment_requests 保存申請與決定。crm_v2_receipts 保留冪等摘要，crm_v2_reveals 保留用途、操作人與截止時間，不複製電話、信箱或密碼。
- 權限矩陣採程式政策。既有 crm_people.assigned_id、opportunities.owner_id、businesses.service_owner_id 是三種主責的唯一現值。有人員主責時優先採用。否則沿用直接案件、LINE 案件連結，企業推導僅限唯一案件及單一聯絡人。無法唯一歸屬時保留原值。不同資源各自交接，核准客戶不連動移轉案件、租約或歷史回覆人。
- 沒有回填、帳號重編、角色 CHECK 變更、預設授權或自動回收。保護期以業者設定的 1–365 天及客戶更新時間提示，未設天數不提醒。只計算更新時間，不能用來斷定實際服務中斷。
- 寫入經原有來源及請求標頭檢查。P1 寫入限制欄位，按帳號與工作區記錄 request_key，修改要帶版本。分派與核准在同一個 [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/) 驗證權限版次、原主責與版本，寫入唯一有效歸屬、收據與既有活動事件。衝突回 409，拒絕自批。歷史頁呈現新制異動，原有歷史仍保留在原表。

### API 清單與邊界

下列新路由均以 /api/crm/v2/ 開頭，需既有有效登入、同業者開關及 CRM 權益。平台管理與企業管理帳號不由此取得 CRM 權。清單每頁最多 100 筆，前端每頁 25 筆。敏感結果不放入前端讀取快取。

| 路徑及方法 | 權限與欄位 |
|---|---|
| GET roles、teams | 當前職務與可用人員。非管理職僅收必要選項。 |
| POST teams、GET／PATCH staff/:id/grants | 原業者管理權，啟用員工登入時另查總管理資格。僅既有業務身分可改為總機、業務、主管或暫停 CRM，主管必須有團隊。 |
| GET customers/unassigned、POST customers | 總機可見遮罩摘要及新增，主管可查看待派，管理員可查、新增。新客只納入有效、無既有企業及聯絡人連結且未指派者。 |
| GET customers、customers/:id、cases、tenants | 客戶按人、案件或維運關係判定。財務只見有應收的租戶客戶摘要。案件限本人、主管團隊或業者管理員。租戶交接頁限承辦維運及管理員。 |
| POST customers/:id/reveal | 本人業務、團隊主管及管理員依用途揭露，承辦維運限電話。一般 120 秒，員工站總管理緊急查閱另驗原密碼並縮短為 60 秒。一次性回傳與到期清除，無跨業者代登。 |
| POST customers/:id/assign、tenants/:id/assign | 總機、主管、管理員只派新客。主管只能派給自己團隊。未派維運租戶僅管理員指派。 |
| GET customers、cases、tenants 的 /:id/assignment-history | 按當前資源授權，總機與財務不提供。 |
| GET／POST assignment-requests、POST assignment-requests/:id/decision | 本人申請及撤回，主管核對交出與接手者均在本團隊，管理員限本業者。申請人、原主責與接手人不能核准。維運只能申請承辦租戶交接。 |

| 舊入口 | 試行時處理 |
|---|---|
| /api/me、/staff、/workspace/modules、/logout、Access、員工站 | 仍用原驗證及員工管理。一般職務員工清單只回本人，總機只放行必要讀取及 P1。停權及授權異動不沿用舊登入。 |
| /api/crm/people、/:id、/assign、/case、assistant/search、assistant/open | 先限制業者及可見會員，遮罩連絡欄位。PATCH 僅追加備註或許可的標籤。禁止舊 assign、封存、敏感欄位覆寫。建立案件沿用原權限與版本，禁止借建案重派。 |
| /api/opportunities、/businesses、/tenants、/dashboard、/activity | 保留案件本人與租戶承辦範圍，財務案件省略非帳務內容，企業不帶全體聯絡人，禁止舊 owner_id 及服務主責直接改派。原始活動頁限管理員。 |
| /api/businesses/:id 下的 operations、contracts、invoices、mail、tickets 等 | 原租戶及財務守門保留。業務可建合約草稿，不能改收付款、接管維運或查收件。維運無帳款。 |
| /api/conversations、messages、retry、line-status、/api/line/inbox 與 webhook | 主管看團隊對話，非本人案件無送出及重試。總機未開通待派 LINE，維運未取得個別對話授權前拒絕。原未綁定 LINE 來客仍由管理員處理。驗簽、回補和去重維持既有入口。 |
| /api/staff-panel、staff-panel-session、附件、文件及 LINE 原件 | 驗證原外掛來源與員工 session。一般可用帳號僅保留本人資訊、受限查詢、名單及已對應資料的既有提示入口。總機和財務禁用。敏感文件及下載維持原總管理員限制，未新增匯出權。 |
| /api/platform-runtime、platform-workspaces、既有模板、問卷、防弊 | 數位 runtime 依原企業成員、owner 身分及權益檢查。CRM 職務不能授予平台身分。既有業者模組仍需原角色及權益。 |

## 逐條驗收

所有 PASS 限合成資料、軟體回歸及本機隔離環境，沒有使用正式客戶內容。P1 編號對應 [API 測試](../../tests/crm-v2-p1.test.mjs) 內的 test 名稱。另有 [Playwright](../../tests/ui/crm-v2-p1.spec.mjs) 使用編譯後介面、實際 Worker 路由及獨立資料庫，外部服務以測試處理器隔離。

| 手冊 2.6 | 結果 | 可核對證據 |
|---|---|---|
| 六職務、兩業者、兩團隊、本人與停權 | PASS | P1.1、P1.4、P1.5 以不同 session 測總機、業務、主管、維運、財務、業者管理員，跨業者資源 404，停權後舊登入 401。 |
| 直接改角色、ID、前端或外掛請求 | PASS | P1.1、P1.2、P1.5 無效欄位與假角色 400，錯誤來源及附件 403，跨團隊查詢 404，既有外掛舊憑證失效。 |
| 多案件、客戶與維運資料隔離 | PASS | P1.2 同企業兩個聯絡人，再加同一人第二筆案件，分別僅回本人案件。P1.4 交接後原承辦讀取被拒，訊息列逐欄不變。 |
| 自批、搶案及併發 | PASS | P1.3 自批 403，重送不重寫，失敗注入後無揭露紀錄或完整電話。Miniflare D1 併發回 200、409，歸屬與派案收據各一。 |
| 遷移前後與原維運 | PASS | 82 張原表逐表內容摘要及列數相同，外鍵異常 0，維運收件、承辦、租戶及財務測試通過。 |
| staff、management、extension 與 Access | PASS | P1.5 經實際員工站轉接、虛構帳密、緊急驗證及員工外掛端點。P1.6 降權後排隊訊息 blocked，HTTP 0 次。原 Access、登入與回補測試通過。真人正式驗證另列。 |

### 共同回歸

| 編號 | 結果 | 測試證據 |
|---|---|---|
| R01 | PASS | employee login is isolated、hosted simulation requires signed owner Access、Access redirect locks old view。Workers runtime 金鑰匯入與驗證通過。 |
| R02 | PASS | CRM migration preserves contacts、signed LINE contact becomes CRM、CRM groups enforce admin scope、P1.2。 |
| R03 | PASS | manual CRM to case to tenant、desktop core journey、stage, version and lost reason validation。 |
| R04 | PASS | contracts validate dates、ending an address contract、only confirmed contiguous renewal removes an old expiry。 |
| R05 | PASS | receivables separate address and digital、partial receipts and linked refunds、competing ledger versions。 |
| R06 | PASS | assigned service can receive and hand off mail、mail notification preview、service attention、P1.4。 |
| R07 | PASS | webhook redelivery is idempotent、簽章、收回、通道與業者隔離測試，未使用真實訊息。 |
| R08 | PASS | outbox respects enable gate、429 and 5xx、P1.6、原外掛 22 組通過，無外送。 |
| R09 | PASS | private monitor dedupes rule hits、all four monitor tabs、歷史經辦、P1.3 稽核失敗回滾。 |
| R10 | PASS | 來源版本鎖及 schema、上游後端 1,222、前端 592、runtime 36、平台 UI 6。未修改 upstream。 |
| R11 | PASS | operator A cannot list or access B、P1.1–P1.6、原附件與媒體路由測試。按所測矩陣驗證，沒有用正式帳號嘗試越權。 |
| R12 | PASS | Wrangler --local 增量及第二次無待套用，獨立還原、逐表摘要、integrity_check、foreign_key_check。Miniflare 另驗寫入競爭。 |
| R13 | PASS | 新版桌機 1360×860、手機 375×812 與原分頁、快取、抽屜等回歸。1,001 租戶、21 頁、每頁最多 50，使用原索引。 |

### 重現與保留證據

依鎖檔 npm ci，npm run typecheck、npm run build、npm test、npm run worker:check、node scripts/auth-runtime-check.mjs、node scripts/check-crm-v2-d1.mjs、npm run test:e2e、node scripts/test-chat-extension.mjs。平台回歸按既有 cloudflare-release.yml 的驗收步驟在乾淨的 .migration-build 複製區執行，先跑上游原測試，再 prepare-platform-runtime。Windows 使用 npm.cmd audit --prefix 分別核對兩個上游套件，根套件和兩個上游套件各 0 弱點。主 Worker 和合併平台的 Wrangler 僅 dry run。沒有執行發布工作流程。

初次 UI 測試同名輸入框造成選取歧義，改以已展開的可見欄位操作。新增共用客戶情境時，負向斷言也排除了本人合法的案件標題，拆開檢查每位業務可見的案件 ID 與欄位。上游第一次重跑誤用已套用 runtime 的測試副本，TRAVEL entitlement 失敗，保留該副本並重新從鎖定來源取得乾淨隔離副本，依序重跑通過。另一次 Miniflare 測試依賴底層檔案路徑未取得持久檔，改用獨立 D1 binding 建置合成資料後通過。未刪改任何舊測試。

### 驗收操作

1. 在隔離資料庫執行上述 Playwright，測試內僅替虛構業者啟用。正式站沒有預設開關按鈕。
2. 從「操作人員」管理既有員工。在「職務與歸屬」開啟「團隊與職務」新增團隊，為已具業務身分的人員明確指定職務。異動後受影響者需重新登入。
3. 總機在「新客待派」點「接待新客」，輸入稱呼及必要的聯絡資訊。展開「指派」選擇業務、填寫原因再提交。若回覆衝突，先按「更新」核對現任負責人。
4. 在「客戶」「案件」或「維運租戶」選擇正確資源，提出交接。申請人可撤回，獨立主管或管理員由「交接審核」確認雙方及原因後核准或退回。重新檢視「歸屬歷程」確認。無獨立審核者則保持待審。
5. 「聯絡資料」必須提供用途。請勿在原因與備註內貼入證件、密碼或多餘個資。緊急驗證是再次輸入現有密碼，未加入第二因素。顯示時間限制無法撤回已讀取或複製內容。

[桌機團隊與職務](p1-desktop.png) · [手機總機接待及指派](p1-mobile.png)

## 結果與停止點

- 本機回歸 PASS。主套件原 163 項加 6 項，169/169。Playwright 原 57 項加 3 項，60/60。獨立外掛 22 組均通過。平台數量見 R10。最後一輪型別、建置、單元測試、瀏覽器驗收、外掛各約 5、5、16、135、142 秒。合成租戶清單基線 165 ms，同時執行外掛的完整回歸 270 ms，單獨再測三次 83、90、108 ms。未量測正式 D1 延遲或新政策大規模負載。
- 本機 D1 從基線 83 表 138 列增至 90 表 139 列，含 d1_migrations。唯一增加的列是 0033 的遷移紀錄。排除該管理表，82 張既有資料表依業者與所有欄位排序雜湊完全相同，新七表均空。兩次獨立備份還原與外鍵、完整性檢查通過。既有空表僅驗證結構，另以合成資料走登入、LINE 及帳務測試。原始備份、摘要與完整本機日誌保留在工作樹 reports，未上傳。
- 正式驗收 BLOCKED，尚未核准。沒有正式 D1 查詢或寫入、正式備份、真人員工登入、真實 LINE 收發、已安裝 Chrome 外掛驗證、實際 Cron 觀測或 AI 服務呼叫。未變更正式 Worker。
- 試行差異需確認。公海使用未連結未派會員，未把歷史企業聯絡人重新歸類。暫不提供主責外的共同編輯、跨組代理、敏感欄位更正審批或匯出。主管可看團隊對話，仍由案件負責人回覆。總機與維運的個別 LINE 授權留待共用客服階段。新制的一般外掛功能收窄，已授權的總管理員仍保留舊版文件、分析及管理工具。結構化電話與信箱有遮罩，原有對話、備註、標籤和自由文字仍可能含個資。詳細查閱稽核、附件雙重核准與外流管制不列為 P1 已交付。授權與揭露留存天數尚未決定，無自動清理。
- Tony 需核對職務與員工對照、各資源可見範圍、跨組審批、授權時限、保護期、舊入口衝突與保留期限。未通過不得擴大試行。正式發布需另行批准，前置須重核主站、員工站、Access、D1 綁定、Webhook、旗標、排程與私有備份。
- 回復方案。未啟用時原功能不依賴新授權資料，但新程式依賴 0033，須先套相容結構。若啟用後出現越權、關聯或營運異常，按核准流程先停用入口、停止新寫入、保留事件與收據。關閉新制後已有新職務的帳號會被拒絕，避免降回原業務範圍。回到不認識新授權的舊 Worker 前必須先隔離這些帳號、撤銷 session 並核對尚待送出的項目。業務異動不可用整庫覆蓋，資料復原或補登需另案批准。不得移除新增表或修改舊遷移。
- 能否進入 P2　否。P1 候選完成隔離驗收，等待 PR 檢查及 Tony 審查。尚未開始第二階段。
