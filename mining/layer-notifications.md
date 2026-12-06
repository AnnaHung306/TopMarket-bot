# 礦層開放通知

`layer-notifier.mjs` 掛入既有 `discord-bot.mjs` 的 clientReady，不啟動額外 Bot，不註冊公開指令，不使用已移除的舊獎勵通知。

預設不啟用。啟用設定如下，值須由部署方核對，不能從歷史測試設定猜測：

```text
MINING_LAYER_NOTIFICATIONS_ENABLED=true
MINING_LAYER_NOTIFICATIONS_MODE=dry-run
MINING_LAYER_NOTIFICATION_GUILD_ID=<實際伺服器 ID>
MINING_LAYER_NOTIFICATION_CHANNEL_ID=<event-announcement 實際 ID>
MINING_LAYER_NOTIFICATION_CHANNEL_NAME=🕶️｜event-announcement
MINING_LAYER_NOTIFICATION_GAME_URL=https://topmarket.website/mining
MINING_BRIDGE_ORIGIN=https://topmarket.website
MINING_DISCORD_BRIDGE_TOKEN=<沿用既有服務密鑰，勿貼聊天或提交 Git>
```

`dry-run` 只讀頻道、Bot 權限及遊戲預檢，不領取通知、不發送訊息。只有正式啟用時才可改為 `send`；不得在測試期間標記所有人。既有專案要求測試只能在指定 mod-only 私人頻道；此功能的自動測試使用隔離 HTTP／PostgreSQL 與 Discord 測試物件，完全不連公開發送端點。

正式訊息示例（靜態文字預覽，沒有送出）：

```text
@everyone ⛏️ B2 水晶礦區 已開放！
前往已開啟的下礦門，繼續探索下一層。
https://topmarket.website/mining
```

發送前必須具備 ViewChannel、SendMessages、EmbedLinks、ReadMessageHistory、MentionEveryone；頻道 ID、guild ID、完整名稱及類型均需相符。完整名稱支援已核實的圖示／分隔符前綴，未設定時維持純 `event-announcement`，不能憑名稱換目標或自動改頻道名。正常每 30 秒輪詢，錯誤時退避至最多 5 分鐘。

遊戲後端保存活動世代與礦層唯一的通知、領取鎖及 Discord 訊息 ID。Discord 明確拒絕可重試；逾時／5xx／憑據遺失必須先核對既有 Bot 自己訊息的事件標記，不能直接再 ping。歷史核對最多讀 10 頁、每頁 100 筆；仍無法確定就保留 `uncertain` 並寫錯誤，交由管理端人工核對，不阻擋其他礦層。這個界線刻意保留，不能把未知當成功或保證任意外部故障下絕對 exactly-once。

本模組不呼叫 X API、不改玩家資料或獎勵。修改須與遊戲通知 API 同步發布；此版本庫與遊戲庫各自取得 Git push 授權，不能連帶發布其他 Bot 工作。

本機測試：`node --test mining/bridge.test.mjs mining/layer-notifier.test.mjs`。這些是協定／失敗情境測試，不代表已對真實頻道實發驗收。
