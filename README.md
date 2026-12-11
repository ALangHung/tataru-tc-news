# tataru-tc-news

定時巡 [FINAL FANTASY XIV 繁體中文版官網](https://www.ffxiv.com.tw/web/index.aspx)，有新的維護公告、更新筆記、營運報告、活動公告、商城折扣就推到 Discord 頻道。
跑在 **Cloudflare Workers**（Cron Trigger + KV），不需要自己的主機，免費方案就夠用。

## 推播內容與格式

每則都是一個 Discord 遮罩連結，標題由程式從官網原標題和內文整理出來：

| 類型 | `PUSH_TYPES` 值 | 範例 | 來源與整理規則 |
|---|---|---|---|
| 維護公告 | `maintain` | [06/23 13:00~18:00 更新7.15](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=mPeMl8odRa) | 「維護公告」分類中的**遊戲維護**（排除官網、金流、會員系統等）。從內文抓維護時間；有版本更新寫「更新X.X」，否則接原標題（如「臨時維護」） |
| 維護結束 | （隨 `maintain`） | [06/23 維護結束，已開放登入](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=mPeMl8odRa) | 推過的遊戲維護公告會持續追蹤，標題或內文改成已開機時再推這則，見下方說明 |
| 更新筆記 | `patchnote` | [7.15版本更新筆記](https://www.ffxiv.com.tw/web/special/patchnote_log/patch_7.15_notes.html) | [更新筆記總覽頁](https://www.ffxiv.com.tw/web/special/patchnote_log/index.html)，標題照總覽頁上的官方文字 |
| 營運報告 | `report` | [07/10 第IX次營運報告](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=mPPbN7Y5lm) | 標題含「第N回 營運團隊報告」的公告（不分分類）。日期取內文的直播時間；同一回的預告和報告只推一次 |
| 活動公告 | `event` | [06/30 莫古莫古★大收集～與幻想邂逅～](https://event.ffxiv.com.tw/2026/mogmog-collection_phantasmagoria/) | 「活動公告」分類。標題照官網原樣（★、副標都保留），只把開頭日期統一補零；內文有活動特設頁就連到特設頁，沒有就連公告本身 |
| 商城公告 | `shop` | [水晶商城週年紀念折扣](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=mP19Ge6bea) | 標題含「折扣」的公告（不分分類，維護分類除外；官網多半放在「其他」）。標題照官網原樣，只把開頭日期統一補零，連到公告本身 |

送到 Discord 的內容長這樣：

```
[06/23 13:00~18:00 更新7.15](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=mPeMl8odRa)
```

有設定身分組提及時會加在最前面。

### 維護結束追蹤

官網在維護結束後會回頭修改同一篇公告，例如「06/23 維護更新作業」改成「06/23 維護更新作業(已開機)」。
程式推出遊戲維護公告後會把它加入追蹤清單，之後**每 2 分鐘**檢查一次：

1. 看標題有沒有改成開機。標題出現以下字樣都算：已開機、已開放、開放登入、恢復登入、維護完成、維護結束、已排除。
2. 標題沒改，再看內文有沒有「(已開機)」「已開放玩家登入」等字樣。
3. 判斷為開機就推「MM/DD 維護結束，已開放登入」，連回同一篇公告，然後停止追蹤。

其他規則：

- 發現公告時就已經開機（例如部署前就結束的維護），只推維護公告，不另推開機訊息。
- 同一天的其他追蹤（例如另外發的「維護更新延長」公告）在推出開機訊息後一起結束，不會推兩次。
- 追蹤超過 **72 小時**還沒看到開機就放棄。過去確實有營運沒回頭改標題的公告（例如「04/21 維護更新作業」）。
- 官網改成已開機後，最多約 2 分鐘推出開機訊息。
- 沒有追蹤中的公告時，每 2 分鐘的檢查只讀 KV，完全不連官網；維護期間每 2 分鐘只抓那一篇公告。
- 追蹤清單存在 KV 的 `tracking:maintain`。

## 運作方式

Cron 每 2 分鐘觸發一次，依分鐘數決定這次做什麼：

| 時間 | 模式 | 做什麼 |
|---|---|---|
| 分鐘數是 10 的倍數（:00、:10、:20…） | `full` | 完整巡官網找新公告，加上檢查維護追蹤 |
| 其他（:02、:04、:06、:08…） | `tracking` | 只檢查追蹤中的維護公告是否已開機 |

```
full 模式
  → 抓最新消息四個分類頁 + 更新筆記總覽頁
  → 檢查追蹤中的維護公告是否已開機（先看列表標題，沒寫開機再進內容頁）→ 開機就推「維護結束，已開放登入」
  → 和 KV 裡的「已推播清單」比對
  → 新項目由舊到新，補抓公告內容頁整理標題 → 送 Discord Webhook
  → 送成功才記入 KV（失敗下一輪會重試）；遊戲維護公告同時加入追蹤

tracking 模式
  → 讀 KV 的追蹤清單；空的就結束
  → 逐篇抓追蹤中的公告內容頁 → 開機就推「維護結束，已開放登入」
```

兩種工作在同一次觸發裡執行，不會有兩個執行同時改寫 KV。

- **抓分類頁而不是「全部」列表**：「全部」列表第一頁有 6 則置頂舊文，只看得到最新 3 則，短時間內發多篇會漏；分類頁每類都看得到最近 9 則。
- **第一次執行不推播**：把官網目前所有項目記成已讀，避免一上線就洗版。之後只推新出現的項目。
- 單次最多推 `MAX_POSTS_PER_RUN` 則訊息（每個項目一則），多的留到下一輪，避免撞到 Discord 速率限制和 Workers 子請求上限。
- 任一列表頁抓取失敗或解析出 0 筆時，該來源這一輪跳過並寫進 log（多半是官網改版或被擋），不會誤判成「沒有新消息」。

## 部署

需要 Node.js 20 以上和 Cloudflare 帳號。

```powershell
npm install
```

1. 登入 Cloudflare：
   ```powershell
   npx wrangler login
   ```
2. 建立 KV，把輸出的 `id` 貼進 `wrangler.toml` 的 `[[kv_namespaces]]`：
   ```powershell
   npx wrangler kv namespace create STATE
   ```
3. 在 Discord 頻道「編輯頻道 → 整合 → Webhook」建立 Webhook，複製網址後設成 secret：
   ```powershell
   npx wrangler secret put DISCORD_WEBHOOK_URL
   ```
4. 部署：
   ```powershell
   npm run deploy
   ```

部署後第一次完整巡官網（下一個整 10 分）只會建立已讀清單，不會推播。可以用下面的指令確認 KV 裡已經出現 `seen:news`、`seen:patchnote`：

```powershell
npx wrangler kv key list --binding STATE --remote
```

## 設定

`wrangler.toml` 的 `[vars]`：

| 變數 | 預設 | 說明 |
|---|---|---|
| `PUSH_TYPES` | `maintain,patchnote,report,event,shop` | 要推播的類型；拿掉的類型會直接記成已讀 |
| `FULL_SCAN_INTERVAL_MINUTES` | `10` | 每幾分鐘完整巡一次官網；要是 `[triggers]` cron 間隔（2 分鐘）的倍數 |
| `MAX_POSTS_PER_RUN` | `8` | 單次最多推幾則 |
| `ALERT_COOLDOWN_MINUTES` | `60` | 同樣的錯誤多久內不重複通知（分鐘） |

Secrets（`npx wrangler secret put <名稱>`）：

| 名稱 | 說明 |
|---|---|
| `DISCORD_WEBHOOK_URL` | **必填**，預設推播頻道 |
| `DISCORD_WEBHOOK_URL_MAINTAIN` / `_PATCHNOTE` / `_REPORT` / `_EVENT` / `_SHOP` | 選填，依類型分流到不同頻道；沒設就用預設頻道 |
| `ERROR_WEBHOOK_URL` | 選填，執行出錯時通知到這個頻道，見下方「錯誤通知」 |

身分組提及（選填，可放 `[vars]`）：`MENTION_MAINTAIN = "<@&身分組ID>"` 等，鍵名同上。
只會提及這裡明確寫的身分組，不會觸發 `@everyone`。

## 錯誤通知

設定 `ERROR_WEBHOOK_URL` 後，執行出錯時會把錯誤訊息推到那個頻道（建議用只有管理者看得到的頻道）：

```
⚠️ tataru-tc-news 執行錯誤（full，2026-12-03 10:20）
- [news] https://www.ffxiv.com.tw/web/news/news_list.aspx?category=1：HTTP 503
```

- 通知的錯誤包含：列表頁抓取失敗或解析出 0 筆、推播到 Discord 失敗、沒設定 `DISCORD_WEBHOOK_URL`，以及程式本身意外中斷。
- 同樣的錯誤在 `ALERT_COOLDOWN_MINUTES`（預設 60 分鐘）內只通知一次，避免官網掛掉時每 10 分鐘洗一則；錯誤內容改變就馬上通知。
- 出錯之後，下一次完整巡官網沒有錯誤時推一則「✅ 已恢復正常」。
- 上次通知的狀態存在 KV 的 `alert:last`。
- 抓單篇公告內容頁失敗不算錯誤，只寫進 log，因為下一輪會自動重試。

## HTTP 端點

只有 `GET /health`（存活檢查），其他路徑一律回 404。

刻意不提供手動觸發的端點，避免公開網址被人反覆觸發抓取。推播只由 Cron 執行；想預覽會推什麼，在本機跑 `npm run preview`。

## 開發

```powershell
npm test            # 單元測試（含上表四個範例的格式）
npm run typecheck
npm run preview     # 在本機直接抓官網，印出會推的訊息（不送 Discord，不需要 Cloudflare 帳號）
npm run dev         # wrangler dev；把 .dev.vars.example 複製成 .dev.vars 填好再跑
```

`npm run dev` 啟動後，可以打 `http://localhost:8787/__scheduled` 模擬一次 Cron 觸發（模式依當下分鐘數決定）。

### 重新推播／重置

已推播清單存在 KV 的 `seen:news`、`seen:patchnote`，維護追蹤清單在 `tracking:maintain`，錯誤通知狀態在 `alert:last`。刪掉 `seen:*` 的某個鍵，該來源就會回到「第一次執行」狀態：

```powershell
npx wrangler kv key delete --binding STATE --remote "seen:news"
```

## 注意事項

- 官網是 ASP.NET 伺服器端渲染頁面，這裡用字串比對解析；標題整理規則在 `src/format.ts`。官網改版或公告寫法改變時需要跟著調整（`test/parse.test.ts` 的片段也一起更新）。
- Workers 是從 Cloudflare 的節點對官網發請求。如果官網日後擋海外或資料中心 IP，log 會出現 HTTP 錯誤，需要另外處理。
