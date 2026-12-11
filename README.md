# Top.Market Wallet Report

## Discord 機器人

### 礦層開放通知

既有 Bot 可讀取遊戲的獨立礦層通知佇列，只有排定時間到且前層礦門已挖出才發通知。預設關閉，`dry-run` 僅只讀預檢，不領取或發送；測試期間禁止標記所有人。正式啟用清單、權限、防重及失敗處理見 [礦層通知設定](mining/layer-notifications.md)。此功能不改每日活動、錢包或獎勵發放流程。

### 每日活動（僅供私人頻道測試）

Giveaway 由 Giveaway Boat 處理；本程式不得建立、接受或結算 Giveaway。兩項活動預定週一至週五台灣時間 10:00 開始、隔日 09:00 截止結算，隔日 10:00 發 MOD 報告並重置計數；週五的活動週六結算及報告，週末不開新場。每場獎項為 2U 兩名，由 MOD 人工發放。答題資格計算自該場開啟起指定聊天頻道的 10 則訊息，討論串及機器人訊息不計。資格只讀訊息中繼資料，不存訊息內容；已刪除、機器人無權讀取或 Discord 不再提供的訊息不能算入。

MOD 在私人 `mod-only` 頻道使用 `/dailyquiz add`，填寫台灣時間日期、問題、A–D 選項及正確答案；10:00 後不能新增當天的題目。指令預設只開放管理員，必須在 Discord 的該指令覆寫明確允許 MOD；程式也會檢查伺服器、頻道及 MOD 身分。答案在截止前僅回覆提交者本人；每人每場只能提交一次，得獎者從答對者抽出。

設定 `DAILY_ENABLED=true`、`DAILY_GUILD_ID`、`DAILY_CHANNEL_ID`、`DAILY_MOD_CHANNEL_ID`、`DAILY_GROUP_CATEGORY_ID`、`DAILY_MODERATOR_ROLE_ID`、`DAILY_BOT_ROLE_ID`、`DAILY_GIVEAWAY_BOAT_ID`。計入 Group chat 類別下的文字頻道，包含 `mod-only`，不計討論串；機器人必須能檢視並讀取所列頻道的訊息歷史。私人頻道必須明確拒絕 @everyone 並允許 MOD 和指定機器人；使用者驗收並授權前不開放一般成員。

Giveaway 資格橋接有單一測試者模式與新的一般成員模式，兩者預設均關閉。一般成員模式的本機實作尚未經 Discord 實測或驗收，不得當成正式活動使用。週一至週五 10:00 啟動的活動以該場開始後的 20 則訊息授予資格身分組，該場隔日 09:00 截止。Bot 需要管理身分組權限；Giveaway Boat 需額外設定並驗證身分組要求、報名保留與私人活動設定。

2026-11-22 於私人 `mod-only` 測試 Giveaway Boat：設定兩個名額及測試身分組後，單一測試者成功報名；移除其身分組後，參賽人數由 1 變為 0，參賽名單顯示無人，手動結束時亦無得獎者。此結果只驗證該場設定與單人撤銷，不代表已驗證兩名真人得獎或所有設定。測試橋接已在本機增加取消紀錄優先的保護，避免重新發放資格；本機指令已連接資料庫與移除測試身分組流程，但尚未完成 Discord 端到端測試，測試指令已從伺服器移除。

測試橋接僅在 `daily_giveaway_sessions` 中已綁定的私人測試場次，由指定 Giveaway Boat 發出明確結果後，才於結算後的 10:00 撤掉舊測試身分組；不再等待完整名單交接。若無法確認結果，仍會阻擋重置。答題新增結算前 15 分鐘的參賽者刷頻提示及限 MOD 私人頻道查詢指令，僅供人工審核；清單不透露答題選項。Giveaway Boat 的實際參賽名單尚未自動串接，需由 MOD 手動查看。這些新增功能尚未部署。

排程使用常駐 Bot 程序，每 30 秒檢查；必須只執行一個實例，資料保存在 PostgreSQL。Bot 在活動時間中途恢復時會嘗試建立尚未發布的活動；已截止的既有活動會在恢復後結算。如果整場活動期間都離線，該場不會補辦。資料庫或 Discord 權限故障時不會以假資料接受報名。公告傳送後若程式中斷，重啟會先核對頻道中的機器人訊息再重試；頻道歷史不可讀或過多時需人工排查。

此功能尚未經真實 Discord 活動流程驗收，未經使用者確認前勿公開使用。設定失敗時，每日活動不啟用，既有 `/wallet` 可繼續啟動；這是故障隔離，並非替代資料或備用活動流程。

Discord 的 PNG 由無畫面的 Chromium 離線執行 Gavin 原本的報表頁與 `renderWalletPoster` 產生，使用相同的版面、欄位與渲染程式；不為海報額外呼叫 Alchemy。Railway 以根目錄 `Dockerfile` 安裝 Chromium，執行環境使用 Node.js 22。

討論串命名為「用戶名 錢包報表查詢」，優先使用伺服器顯示名稱；報表完成時只標記發起指令的用戶，不標記角色或所有人。

在工具箱頻道發起的 `/wallet` 查詢會從 `assets/tenor-cat-wait/manifest.json` 隨機選取一張 GIF，只在頻道的初始回覆附上 GIF，等待文字為「貓貓正在努力工作，請稍後... 完成後會拍拍通知」，不附外部來源連結或預覽。機器人會建立獨立討論串，並在初始回覆放入討論串入口；討論串只顯示文字進度、分析報告和 PNG 海報，不重複發 GIF。完成時以「拍拍 @用戶」標記查詢者。在工具箱所屬討論串內使用 `/wallet` 時，機器人會直接在原串回覆等待文字、進度、文字報表與 PNG，完成時標記發起者。素材來源記錄於 `assets/tenor-cat-wait/SOURCES.md`。部署時須將素材目錄與 `scripts/verify-cat-assets.mjs` 一併納入 Git 提交；`npm start` 前會驗證清單與檔案雜湊。

機器人提供 `/wallet address:錢包地址`，直接在 Discord 回覆收支摘要與 PNG 海報。能看到頻道及討論串的人也能看到錢包地址與結果。報表只包含可識別的收支，不包含持倉估值。

每次查詢直接呼叫 Gavin 原本的錢包快取與掃描流程。新錢包查完整歷史，已有摘要的錢包從已保存的區塊更新至最新已確認區塊。原生分頁進度存於 PostgreSQL，中斷後可以重新輸入指令繼續。不同地址可同時查詢，同地址同時被查詢時共用鏈上讀取，各自收到報表。Bot 沒有每日額度或待處理工作佇列。從舊版切換後，排在舊佇列的查詢需要重新送出，才能接續 Gavin 已保存的掃描進度。

Railway 日誌的 `wallet_query` 會記錄查詢時間、原生分頁數、RPC HTTP 請求數與估算 CU。同時查詢同一地址的紀錄使用同一個 `query_id`，統計 CU 時每個 ID 算一次。實際用量以 Alchemy 儀表板為準。`wallet_delivery` 會另記錄 Chromium 產生 PNG、上傳 Discord 及整體耗時。

需要 Node.js 22+、Discord Bot、Alchemy Base API key，以及 PostgreSQL 資料庫。使用 Railway PostgreSQL 時設定 `DATABASE_DRIVER=postgres` 並將 `DATABASE_URL` 指向資料庫服務；未設定此選項時沿用 Neon。設定 `DISCORD_TOKEN`、`DISCORD_CLIENT_ID`、`ALCHEMY_API_KEY`、`DATABASE_URL`；可選 `DISCORD_GUILD_ID`，讓指令在指定伺服器較快出現。必須將 `DISCORD_WALLET_CHANNEL_ID` 設為 bot-toolbox 的頻道 ID，所有身分組的 `/wallet` 都只接受該頻道及其所屬討論串；其他頻道及其討論串會收到私密提示。設定缺漏、空字串或僅空白時，`/wallet` 會私密回覆設定未完成，其他 Bot 功能可繼續運作。Token 與資料庫連線字串應保存為 Railway 變數，切勿提交或貼在公開訊息中。

`/times`、`/bindwallet address` 與 `/mywallet` 可在 bot-toolbox 及其討論串使用，結果只回覆本人。`/times` 使用啟用的每日活動設定與 `DAILY_GROUP_CATEGORY_ID`，讀取所有該分類下文字頻道的完整歷史，失敗時不回報計數。非活動期間不提供本場計數。`/bindwallet` 使用既有 `DATABASE_URL` 儲存每個伺服器和使用者的地址；資料表由 bot 在首次使用時建立，因此資料庫帳號須有建表權限。此功能僅記錄地址，並未驗證錢包所有權。使用 `/mywallet` 可私密查看；再次使用 `/bindwallet` 可更改。此功能與既有 `/wallet` 報表彼此獨立。

MOD 也可在 `DAILY_MOD_CHANNEL_ID` 指定的 mod-only 頻道使用這三個指令；伺服器會核對 `DAILY_GUILD_ID` 和 `DAILY_MODERATOR_ROLE_ID`，不開放 mod-only 下的討論串。綁定使用正式資料庫，變更後與 bot-toolbox 讀到的地址相同。

1. 在 Discord Developer Portal 建立 Application 與 Bot，取得 Application ID 和 Bot Token。使用 OAuth2 URL Generator 勾選 `bot` 和 `applications.commands`，並給機器人「檢視頻道」「傳送訊息」「建立公開討論串」「在討論串傳送訊息」「附加檔案」權限，再邀請到伺服器。這個機器人不需要訊息內容等 privileged intents。
2. 在 Railway 建立從本儲存庫部署的服務，設定上述變數。Railway 使用 `npm start` 執行常駐程序；請維持單一實例。可使用 Railway PostgreSQL，並以服務參照提供 `DATABASE_URL`。不需要公開網域或 HTTP 服務。
3. 若使用私人 MOD 頻道，讓 `@everyone` 無法檢視頻道，允許 MOD 身分組，並單獨允許機器人檢視、發言、建立公開討論串與附加檔案；將頻道 ID 設為 `DISCORD_WALLET_CHANNEL_ID`。置頂使用說明後，等待部署成功，在該頻道輸入 `/wallet` 並填入 Base 地址。若使用全域指令，Discord 的指令同步可能需要一些時間。

本機執行：複製 `.env.example` 為 `.env` 並填入設定，然後執行 `npm ci` 和 `npm start`。停止程序可按 Ctrl+C。執行 `npm run test:discord` 測試報表格式與快取更新流程。

請先閱讀 [CONTRACTS-DATA.md](CONTRACTS-DATA.md)。需要 Node.js 22+。

```sh
npm ci
npm test
npm run dev
# http://127.0.0.1:3000
```

Vercel Production 與本機報表需要伺服器環境變數 `ALCHEMY_API_KEY`、`DATABASE_URL`。本機入口會讀取已被 Git 忽略的 `.env`。

首次查詢從最早相關合約的部署區塊查到 Base 最新的最終確認區塊。按地址篩選 Top.Market 合約事件、已知付款方到錢包的 USDC 轉入及 ERC-721 轉出，並核對關聯收據。只有存在可配對的轉帳時才讀歷史金庫等合約狀態。

PostgreSQL 每個已查錢包保存一列收支累計、已完整處理的區塊與 block hash，分頁工作進度可接續。網站按「分析錢包」會先顯示已存摘要，再自動核對檢查點之後的活動，更新到最新已確認區塊；Discord 只回覆已存摘要，不會自動刷新。舊版摘要會在網站背景重新核對完整歷史。摘要不儲存持倉、交易收據或完整逐筆明細，若需要這些資料，可在網站明確點選重新核對。本機與 Vercel 的摘要讀取使用同一套路由。

舊的全站回補已停止，既有資料保留。維護用的 `npm run sync:history` 是獨立工具，不會從網站啟動。

`npm run build` 和 `npm run validate` 驗證原可攜式 Worker 工件。網站只讀 Base，收入為已識別款項。
# Giveaway Boat registration prototype (private testing only)

When `DAILY_GIVEAWAY_TEST_ENABLED=true`, `/giveaway-track` can bind a date to a Giveaway Boat message in `mod-only`. The handler requires the configured moderator role and private channel, verifies the message author, creation date and giveaway button, and refuses to replace an existing binding. Discord's default command permissions are administrator-only; moderator visibility must be configured and verified separately.

The single-tester role bridge clears the previous role at or after 10:00 only after the registered draw is confirmed; the user waived the full participant-list delivery requirement. No supported automated participant-list integration exists. The command and role bridge have not been deployed or tested end-to-end in Discord. The existing message-history counting window is independent of this guard and does not yet implement a deferred count reset. Giveaway Boat had no configured schedule in the previously observed dashboard; do not treat this prototype as automatic giveaway operation.

General-member bridge is implemented locally behind `DAILY_GIVEAWAY_ENABLED=true` (default false, mutually exclusive with `DAILY_GIVEAWAY_TEST_ENABLED`). It scans the group's text-channel message metadata, adds the role for users with at least 20 messages, and applies per-user giveaway cancellation. A MOD must first register the actual Giveaway Boat post with `/giveaway-track`; role reset is blocked unless the prior registered result can be confirmed. This does not create or schedule Giveaway Boat activities, and it cannot read its complete entrant list. Role recovery is limited to grants recorded by this application; unrelated or untracked roles are never bulk removed. Full-history scans can be slow and fail closed at the configured scan limit. The current implementation has not been exercised with real general members or accepted for deployment.

The quiz cancellation command can operate when the giveaway bridge is disabled; selecting giveaway in that situation reports that the giveaway qualification feature is unavailable. Default Discord command permissions restrict visibility to administrators until configured separately, while every operation also checks the configured MOD role and private channel server-side.

For repeat-warning integration, `DAILY_INCIDENT_DATABASE_URL` may point to the PostgreSQL database used by the group-chat service. The activity database continues to store activity entries; only the selected participants' incident aggregates are read from that separate source. If the URL is omitted the existing activity database is used as a fallback, so it must contain the same incident table; an inaccessible or missing incident store fails the report rather than fabricating zero warnings. Cross-database access and permissions must be configured and verified before deployment.

Release blockers: the actual giveaway schedule and moderator command visibility are unverified, and draw confirmation requires Discord to expose Giveaway Boat message content, embeds and components. The current entrypoint requests only the Guilds intent; Developer Portal and effective API access have not been verified for this checkout. `/cancel` has not been verified in real Discord with a general member, and role cancellation does not by itself prove removal from Giveaway Boat. Keep the activity private before explicit release authorization. Existing local and hosted work from other sessions must be integrated only with user approval and without overwriting their changes.

The optional `DAILY_PUBLIC_ACTIVITY_ENABLED` switch defaults to false. It is preparation only: it does not change Discord permissions or authorize a release. When enabled it requires a separate activity channel with an explicit @everyone View Channel allow and an explicit deny for `DAILY_UNVERIFIED_ROLE_ID`; it rejects unexpected explicit channel-view grants. The MOD channel must remain separate, deny @everyone and only grant view to configured MOD and bot identities. Discord Administrator permission bypasses channel overwrites, and role combinations and member-specific grants must be audited before activation. The `/dailyquiz` question-management command remains in the private MOD channel in this mode.

Public-mode quiz interactions fetch the member's current roles before showing choices and before recording an answer. The general Giveaway bridge also refuses to grant its eligibility role to an Unverified member and removes recorded grants on subsequent reconciliation. Reconciliation is periodic, not instantaneous, and only covers grants recorded by this application. Existing or manually granted eligibility roles are outside its control; verify that the dedicated role starts empty, is not granted elsewhere, and confirm Giveaway Boat's entry/removal behavior before activation. No complete exclusion of previously registered Giveaway Boat entrants has been verified. If member-role access fails, eligibility checks fail rather than treating the member as verified.

`/cancel` checks the moderator role and private channel and records a disqualification only for the selected activity and the current round's start date. Selecting quiz removes an existing quiz answer without changing the giveaway role; selecting giveaway attempts to revoke the configured role without changing quiz entries. Each activity must be cancelled separately when both are affected. After midnight and before 09:00 the active round still belongs to the previous start date; no cancellation is made between 09:00 and the next opening. Later rounds use their own date and do not inherit the cancellation. Role removal failure leaves the giveaway disqualification recorded and reports that the result needs follow-up. The caller must verify Giveaway Boat's participant list manually; revoking a role is not proof of removal under every configuration. The bot needs Manage Roles and must be above both the target member and the role. General-member mode, moderator command visibility and actual Giveaway Boat entrant removal have not been verified in Discord. Do not deploy.

Isolated PostgreSQL and simulated Discord tests verified the MOD guard, separately cancelling each activity, preserving the other activity, assigning a post-midnight cancellation to the preceding round, rejecting at 09:00, and using fresh cancellation records for the next activity day. Earlier isolated tests also covered role-operation failure and retry. These tests did not verify real Discord command visibility, real Discord permissions, full next-round giveaway eligibility, or removal of a Giveaway Boat entrant.

`DAILY_SNAPSHOT_ENABLED=true` opts the local prototype into hourly activity snapshots. At each 09:00–21:00 slot it rebuilds the current activity's per-channel counts and scan cursor in one database transaction per channel; the 09:00 snapshot belongs to the preceding activity and the 10:00 snapshot belongs to the new activity. The hourly rebuild also reconciles deleted messages. A request reads the snapshot, scans messages newer than its cursor, and batch-checks cached messages so deletions since the snapshot do not count. If no snapshot exists, the initial request scans history back to the activity start; if a cached message cannot be decided from an around-page, an exact-message lookup is used. Permission failures and incomplete scans fail closed. These alternatives can be slower; the feature is disabled by default and still requires end-to-end validation, failure/restart tests and representative performance measurements before deployment.

When snapshots are enabled, retention keeps the Taiwan calendar date of the current tick and the two preceding calendar dates. It deletes older rows only from `daily_chat_snapshot_messages`, `daily_chat_snapshot_counts` and `daily_chat_snapshot_cursors`, atomically in one database transaction. The scheduler checks after startup and each Taiwan date change, independently of Discord access; failure is logged and retried on subsequent ticks. An isolated PostgreSQL test verified rollback, retry and preservation of unrelated activity tables. This has not been deployed or validated against live production data.


### Verified-only activity audience (not enabled by default)

Set `DAILY_VERIFIED_ROLE_ID` alongside `DAILY_PUBLIC_ACTIVITY_ENABLED=true` and `DAILY_UNVERIFIED_ROLE_ID` only after validating the intended channel permissions. In this mode the activity channel must deny @everyone, explicitly allow the Verified role, and deny the Unverified role; the MOD channel remains separately private. Since Discord role allows can override a different role's deny, every Unverified member's effective channel permissions are checked before activity operations. A complete guild member scan is required; an error, count mismatch, or Unverified member with access stops activity processing. The scan requires the Discord application's privileged Server Members Intent to be enabled in the Developer Portal. Enabling it gives the app access to guild member data and requires authorization.

This check detects unsafe access at scan time; it does not prevent a newly overlapping member from viewing the channel between scans. Member-specific denies require independent lifecycle management when verification changes. Member scans happen on activity checks and quiz interactions and may be costly for large guilds. Validate access, intent availability, scan timing and load before deployment. The existing non-Verified public mode remains unchanged.

Production Giveaway role grants use `daily_giveaway_member_role_grants`; the older `daily_giveaway_role_grants` table is retained unchanged for audit. Each legacy row must either be separately investigated or documented in `daily_giveaway_legacy_test_grants` as a verified private test with its original test role, private channel, and evidence. Classification is an explicit operator action after checking the live row and evidence, not an automatic migration. Test role and channel must differ from production, evidence must be nonempty, and any unclassified legacy row stops production eligibility processing. Classification does not prove a real giveaway ended: production grants continue to require confirmation of the registered Giveaway Boat result before rollover. Do not classify a real or uncertain grant as a test.

# 社群聊天室回覆與審核（預設僅私人頻道）

`discord-trial-runner.mjs` 的關鍵字回覆、疑似刷頻及詐騙偵測預設只處理私人 `#mod-only`。`DISCORD_COMMUNITY_MODERATION_ENABLED=true` 且台灣時間 2026-11-23 09:00 起，關鍵字回覆及疑似刷頻額外處理 `#general-chat` 與 `#chinese`；詐騙偵測另納入 `#🔝x-giveaway`（`1579429758008033321`），含新訊息及事後編輯的連結檢查。`#🔝x-giveaway` 不啟用關鍵字或刷頻回覆，也不變更既有一般成員連結限制的適用頻道。其他頻道不在範圍。設定預設為 false，推送或部署程式本身不會開放一般頻道。

Bot 在三個詐騙監控頻道需要「檢視頻道」、「讀取訊息歷史」及「管理訊息」，通知仍固定送到 `#mod-only`；啟動紀錄會逐頻道列出這三項權限。離線驗證使用 `node scam-channel-scope-test.mjs`，不會登入 Discord 或發送真實訊息。

## 2026-12-07 三聊天室 48 小時統計

`DISCORD_48H_ACTIVITY_ENABLED=true` 只啟用一次性活動收尾：台灣時間 2026-12-09 20:00 關閉 `#🔝x-giveaway` 一般成員的發言與討論串發言／建立權限，保留檢視及歷史訊息；MOD 等既有工作人員的寫入能力保留，防詐繼續執行。Bot 需要在該頻道具有「管理權限」。到期權限會經重新讀取驗證，失敗必須列為未完成。

統計區間固定為 2026-12-07 20:00（含）至 2026-12-09 20:00（不含），三個來源分別為 `general-chat`、`chinese`、`x-giveaway`。程式在截止時完成一次歷史分頁讀取，以訊息 ID 計次、使用者 ID 去重，排除 Bot、Webhook、系統訊息及子討論串；圖片／貼圖訊息依訊息 ID 各算一則。已刪除的訊息無法回溯。這不是即時榜單，不持續監聽或輪詢活動訊息；晚啟動也只讀截止前的固定區間。

結果、來源訊息／使用者 ID 與到期權限驗證結果保存在獨立 PostgreSQL 表 `discord_timed_activity_archives`，不受原資格快照的三日清理影響，也不寫入 giveaway／rumble eligible 的欄位。成功寫入後會重新讀回，才記錄不含個別使用者資料的 `TIMED_ACTIVITY_ARCHIVED` JSON 摘要。缺權限／分頁不完整時，該列標記失敗並保留空值，不會假裝是零。

完成後沒有後續抓取排程；重啟會讀取已封存結果，不重抓訊息。交付排程應先匯出這筆封存資料的三列靜態表、CSV 與 JSON，確認保存後將 `DISCORD_48H_ACTIVITY_ENABLED=false` 並驗證 `TIMED_ACTIVITY_DISABLED`。這會恢復原服務運作模式，原有資格計算與永久防詐保持運作，不需刪除封存表。

離線驗證：`node timed-activity-test.mjs`。真實 PostgreSQL 保存驗證使用隔離本機資料庫 `timed_activity_test` 與 `TIMED_ACTIVITY_TEST_DATABASE_URL` 執行 `node timed-activity-postgres-test.mjs`；該測試拒絕連到其他主機或資料庫。

疑似刷頻與詐騙的 MOD 通知固定送往 `#mod-only`；刷頻警告會在來源頻道回覆使用者，不自動刪訊息或取消資格。詐騙偵測若無法確認 MOD 頻道可接收訊息，停止處理該訊息並記錄錯誤；分類查詢無法完成時，會提醒 MOD 人工檢查，未查到不代表安全。詐騙分類可能有誤，MOD 應核對。

連結檢查僅把網域傳給 Cloudflare 家庭版及惡意軟體 DNS，並不傳網址路徑、查詢參數或 Discord ID；依使用者授權，將來開放的一般頻道網域也會進行查詢。單純使用 HTTP 或貼上一般連結不會自動刪除。啟用前須確認機器人在來源頻道的讀取、發送與管理訊息權限，及私人 MOD 頻道的讀取與發送權限。

# 每日聊天室摘要（僅供私人 MOD 測試，預設關閉）

`discord-trial-runner.mjs` 可在每天台灣時間 10:00 之後，讀取從前一天 10:00（含）至當天 10:00（不含）的 `#chinese` 訊息，經 OpenAI Responses API 產生事件、群眾情緒及待確認事項的繁體中文草稿，並傳至 `#mod-only`。來源及目的地 ID 固定，不會往一般聊天頻道發送；Bot 和 Webhook 不納入。圖片、附件與討論串內容不會被解析。內容超過 10,000 則或 200,000 字元時會停止並提醒，不會默默截斷。此為暫定文案，使用者稍後可調整。

人類使用者的每則訊息都按 Discord 使用者 ID 在程式內分別計數，包括只有附件或表情的訊息；報告只在聊天室以 Markdown 列出目前的伺服器顯示暱稱和次數，不顯示 ID 或帳號。相同暱稱加上「同名」序號；若帳號無法取得顯示名稱，標示「暱稱無法取得」，不猜測姓名。這些統計由程式計算，不交給模型推估；發言者身分欄位不送往 OpenAI，但文字內可能包含身分資料。已刪除或機器人無法讀取的訊息、討論串訊息不計入；情緒則是基於文字語氣的推測，不能代表每個人的心理狀態。

摘要各項由模型引用原始訊息的臨時編號，程式檢查引用存在後，依原訊息作者查詢目前的伺服器顯示暱稱並附上原訊息連結。顯示名稱不使用 tag，並關閉 Discord 提及通知；連結的網址本身包含 Discord 訊息識別碼，但顯示文字不列 ID。引用存在能證明暱稱對應該訊息作者，不能保證模型的事件或語氣解讀正確，MOD 須點回原文核對。

報告先依事件分組，逐人列出該事件的實際發言內容及原文連結，再列情緒、待確認事項和發言次數。若模型返回未指名主語、無效引用或格式錯誤，最多再呼叫 API 一次重新產生，會增加一次 API 用量；仍不合規就不發報告並提醒 MOD。

每次模型產生摘要後，會再呼叫一次 API，將每項描述與其引用的單則原文逐項比對，檢查人物、否定詞、數字及時間。可修正的項目會以核對後文字呈現；核對有疑慮的項目不採用模型改寫，改放到「待人工核對」顯示經安全遮蔽的原文摘錄、暱稱與連結（超過 500 字元的原文須點連結查看完整內容）。這是經使用者同意的備援顯示，可能使報告變長；核對結果格式不完整時仍停止發送並提醒 MOD。第二次核對會增加 API 用量，也可能出錯，不能取代人工查閱原文。

啟用前須另行確認持續讀取頻道及將訊息傳送 OpenAI 的授權，並確認 API 費用與接收權限；不得自行部署或啟用。啟用需設定 `DISCORD_DAILY_SUMMARY_ENABLED=true`、`OPENAI_API_KEY`、`TRIAL_DATABASE_URL`，可選 `OPENAI_SUMMARY_MODEL`（預設 `gpt-6-luna`）。未啟用或沒有金鑰時不呼叫 API；現有問候及偵測功能可繼續。請不要將金鑰放進版本庫。

在已授權的私人驗證期間，可暫時設定 `DISCORD_DAILY_SUMMARY_TEST_NOW=true` 於啟動時整理最近一個已結束的時段；會使用同一份每日去重紀錄，因此不會重複發送已產生的日期。確認收件後將其改回 `false`，不改變每日 10:00 的排程。

啟用時在既有 PostgreSQL 建立 `discord_daily_summary_runs`，僅記錄日期及 claimed/sent/failed/uncertain 狀態，不儲存聊天內容。每個日期只嘗試一次；若在發送前後中斷，狀態可能不確定，需 MOD 查核後人工處理，不自動重送以避免重複。機器人在 10:00 至 10:59 間啟動可執行當日摘要；若該小時整段離線則不會自動補送。

送到 OpenAI 的內容會移除 Discord 使用者標記及常見 email，但仍可能包含其他個資；請依社群隱私規則決定能否使用。使用 `store: false`，不代表 OpenAI 不保留濫用監控紀錄。API 失敗不以假摘要代替，會記錄錯誤並盡力在 MOD 頻道提醒；沒有提供金鑰前只能做隔離測試，無法宣稱實際服務驗收。
