# 部署成固定 origin 的靜態 PWA，auth 走 authorization_code + PKCE

> **登入的部分已被 [ADR-0010](./0010-login-via-device-code-flow.md) 取代。** 底下關於
> authorization_code + PKCE、redirect_uri、以及「base path 綁住三個地方」的記述都不再成立
> ——現在是兩個，因為 device flow 沒有 redirect_uri。其餘（靜態 PWA、GitHub Pages 的約束、
> hash 路由、token TTL 與 refresh 輪替）仍然有效。下面「Considered Options」裡否決 device
> flow 的那段留著不改，它是這個決定為什麼要被推翻的紀錄。

部署成 GitHub Pages 上的純靜態站，並做成可安裝的 PWA。登入走 OAuth 2.1 authorization_code + PKCE（`S256`）整頁 redirect，以 RFC 7591 動態註冊自己的 origin 為 redirect_uri。不需要自己的 backend，也沒有任何建置期以外的伺服器邏輯。

## Considered Options

**Device flow。** wspc 官方的 llms-todo.txt 只詳細記載這一條，`.well-known` 裡的 authorization_code 沒有對應文件，因此 device flow 可能是踩過的人比較多的路徑；它也不依賴 redirect_uri 註冊，本機與 preview 環境比較省事，而且不會弄丟頁面上的編輯狀態。否決的理由是初次登入要看碼、開另一個分頁核准、再輪詢，在手機上明顯比一鍵登入笨，而它唯一的技術優勢（不弄丟狀態）已經被 ADR-0004 的本機草稿機制抵銷。

**兩條都支援。** 否決：auth 是壞掉就全盤不能用的東西，v1 只維護一條路徑。

## Consequences

- **不需要 backend。** `access-control-allow-origin: *`、`access-control-allow-headers: *`、`access-control-expose-headers: *`（實測），瀏覽器可以直接打 `api.wspc.ai`，也讀得到 `x-drive-content-sha256`、`x-cb-drive` 這些回應標頭。原本規劃的 proxy worker 不需要。
- **PWA 需要真實 origin 與 HTTPS**，這是選固定部署而非單檔 `file://` 的主因——天天用的手機 app 需要能加到主畫面並以獨立視窗執行。
- **access token TTL 15 分鐘，refresh token 每次輪替。** 手機多分頁或分頁被凍結後同時 refresh 會互相作廢，需要單一 refresh 的序列化機制。refresh 失敗就整頁 redirect 重新登入，靠本機草稿保住編輯內容。
- **`wspc:full` 是唯一的 scope**，沒有細粒度授權。這個 token 對 email、calendar、todo、billing 都有 root 權限，卻存在手機瀏覽器裡。這是被接受的風險，但不應該被忘記。

### GitHub Pages 帶來的具體約束

- **base path 是 `/marten/`**（除非之後綁自訂網域）。這一條同時綁住三個地方，改動時必須一起改：打包工具的 base、service worker 的註冊路徑與 scope（scope 無法超出 `/marten/`）、以及 OAuth 註冊的 `redirect_uri`（必須是含路徑的完整 URL）。
- **無法設定回應標頭。** GitHub Pages 不讓你加自訂 header，因此 CSP 只能靠 `<meta http-equiv>`（表達力有限，例如 `frame-ancestors` 無效），COOP / COEP 完全無法設定。任何需要 cross-origin isolation 的方案（例如 `SharedArrayBuffer`）在這個部署形態下不可行。
- **路由用 hash。** GitHub Pages 沒有 rewrite 規則，`/marten/notes/foo` 這種路徑會直接回 404。另一個做法是放一份 `404.html` 當 SPA fallback，但那會讓首次載入真的回傳 HTTP 404 狀態碼，與 service worker 的 navigation fallback 交互作用難以除錯，還會有一次閃爍。hash 路由在靜態主機上零設定，也消掉「本機正常、部署後 404」這一整類 bug。marten 是個人筆記 PWA，深層連結分享不是核心情境，這個取捨很划算。OAuth 的 `redirect_uri` 仍是乾淨路徑（`/marten/`），因為授權碼是走 query string 回來的，與 fragment 不衝突。
- **HTTPS 由 GitHub 提供**，PWA 的傳輸層前提自動滿足。
- 需要 `.nojekyll`，否則以 `_` 開頭的檔案與目錄不會被服務。
