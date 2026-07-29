# 登入改走 device code flow

登入改用 OAuth 2.1 device authorization grant（RFC 8628），取代 ADR-0006 的 authorization_code + PKCE 整頁 redirect。仍然是 RFC 7591 動態註冊的 public client、仍然沒有 backend，但註冊時不再帶 redirect_uri，改帶 `urn:ietf:wg:oauth:2.0:oob`。使用者在 marten 上看到一組 `user_code`，到 `app.wspc.ai/device` 核准，marten 這邊輪詢 token endpoint 直到拿到 token。

這是 ADR-0006 明確否決過的選項，現在反過來。理由是那份否決建立在一個沒有被驗證的前提上：ADR-0006 自己就記著「`.well-known` 裡的 authorization_code 沒有對應文件」，卻仍然選了它。實際上 redirect 那條路在真的裝置上登不進去。

## 實測

整條路徑對真實的 `api.wspc.ai` 端到端跑過一次（用一個 `@wspc.app` 的測試帳號，在容器裡的 chromium 上核准）：

```
register            201  client_id
POST /auth/oauth/device  200  user_code, interval=5, expires_in=600
poll 1..6           400  authorization_pending
（在 app.wspc.ai/device 按下 Approve）
poll 7              200  Bearer, scope=wspc:full, expires_in=900, refresh_token
GET /drive/libraries     200
refresh_token grant      200
revoke access / refresh  200 / 200
```

核准頁上顯示的是註冊時給的 `client_name`（「marten requests access」）與 `user_code`，這正是使用者要比對的兩樣東西。

**但沒有證明 authorization_code 在伺服器端壞掉。** `POST /auth/oauth/token` 帶 `grant_type=authorization_code` 回的是 `invalid_grant` 而不是 `unsupported_grant_type`，代表 token endpoint 認得這個 grant；以 `https://yurenju.github.io/marten/` 為 redirect_uri 的動態註冊也仍然回 201。壞掉的地方應該在 `app.wspc.ai/authorize` 那一頁，沒有進一步追。這個決定的依據是「device flow 是有文件、而且完整實測過的路徑」，不是「另一條已經確定是死的」。

## Consequences

- **client 不再綁 origin。** 沒有 redirect_uri，註冊出來的 client 與部署位置無關。ADR-0006 那條「base path 同時綁住三個地方」現在只剩兩個：打包工具的 base 與 service worker 的 scope。本機 dev server 與 GitHub Pages 可以共用同一份註冊。
- **登入不再離開頁面。** 授權頁在另一個分頁開，marten 這邊只是輪詢，所以編輯器裡的內容、草稿與捲動位置全都留著。ADR-0006 說 device flow 這個優勢「已被 ADR-0004 的本機草稿機制抵銷」——草稿機制是防止 app 被系統回收的保險，不是讓每次 re-login 都砸掉畫面的藉口，這兩件事本來就不該互相抵銷。
- **代價是手機上多兩步。** 要看碼、開分頁、核准。這比一鍵登入笨，是被接受的成本；換來的是一條真的能登入的路徑。
- **沒有 `code_verifier` 這層綁定。** PKCE 在 device flow 裡沒有對應物，`src/auth/pkce.ts` 因此整個刪掉。擋住錯誤授權的東西變成使用者的眼睛：畫面上的 `user_code` 要跟核准頁上的那組一致。UI 因此把碼放大、等寬、加字距，並且明講「確認上面顯示的是這組驗證碼」。
- **舊的 client 註冊必須丟掉。** 升級的安裝在 localStorage 裡會有一份 authorization_code 的註冊，它發不動 device flow。`auth.client` 因此連 grant 一起存，grant 不符就重新註冊——否則使用者會卡在一個自己清不掉的失敗迴圈裡。
- **輪詢的節奏由伺服器決定。** 間隔取 device 回應裡的 `interval`（實測 5 秒），收到 `slow_down` 就 +5 秒，並且每次都用當下的間隔重新排程而不是固定 `setInterval`。`expires_in`（實測 600 秒）換算成 deadline，過了就停，不會對一組死碼一直打。
- **暫時性失敗不算登入失敗。** 輪詢中途的 5xx 或斷線視同「繼續等」，只有授權伺服器明確的 4xx（`access_denied`、`expired_token`、其他）才終止。十分鐘的等待期間手機換基地台是常態，deadline 本身就是這件事的上界。
- **`wspc:full` 仍然是唯一的 scope**，這顆 token 對 email、calendar、todo、billing 都有 root 權限，而且存在手機瀏覽器裡。ADR-0006 記下的這個風險完全沒有改變。
- **access token TTL 15 分鐘、refresh token 每次輪替**，多分頁同時 refresh 會互相作廢的問題與處理方式（單一 in-flight promise + 跨分頁 lock）原封不動地沿用。
