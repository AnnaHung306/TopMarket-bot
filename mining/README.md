# TOP Mining 橋接

這個模組掛在現有 Discord Bot 程序中，不另啟動一個 Bot。未設定 `MINING_WHEEL_NOTIFY_ENABLED=true` 時不輪詢公告，也不發送訊息。

開啟前需要由操作人員核對 `MINING_BRIDGE_ORIGIN`、`MINING_DISCORD_BRIDGE_TOKEN`、`MINING_WHEEL_NOTIFY_GUILD_ID` 和 `MINING_WHEEL_NOTIFY_CHANNEL_ID`，並確認遊戲端通知佇列已啟用。每個環境必須使用各自的資料、密鑰及通知設定。不要把密鑰加入版本庫、日誌或聊天。

僅當指定頻道屬於指定伺服器，且 Bot 同時有查看、發送訊息與提及 everyone 的權限時，才向遊戲端領取已準備的公告。Bot 發送後會保存 Discord 訊息 ID；發送結果未知時記為 uncertain，不自動重試，以免重複提及。需要人工查證結果。遊戲端也必須先確認正式礦層真正開放及正數凍結獎池。

目前開關預設關閉；啟用與公開發送須遵循活動管理者的具體授權。本機測試使用虛擬客戶端，不會連線或發送 Discord 訊息：

```sh
node --test mining/wheel-notifier.test.mjs
```
