# 部署成固定 origin 的靜態 PWA，auth 走 authorization_code + PKCE

部署為固定 origin 上的靜態站，並做成可安裝的 PWA。登入走 OAuth 2.1 authorization_code + PKCE（`S256`）整頁 redirect，以 RFC 7591 動態註冊自己的 origin 為 redirect_uri。不需要自己的 backend。

## Considered Options

**Device flow。** wspc 官方的 llms-todo.txt 只詳細記載這一條，`.well-known` 裡的 authorization_code 沒有對應文件，因此 device flow 可能是踩過的人比較多的路徑；它也不依賴 redirect_uri 註冊，本機與 preview 環境比較省事，而且不會弄丟頁面上的編輯狀態。否決的理由是初次登入要看碼、開另一個分頁核准、再輪詢，在手機上明顯比一鍵登入笨，而它唯一的技術優勢（不弄丟狀態）已經被 ADR-0004 的本機草稿機制抵銷。

**兩條都支援。** 否決：auth 是壞掉就全盤不能用的東西，v1 只維護一條路徑。

## Consequences

- **不需要 backend。** `access-control-allow-origin: *`、`access-control-allow-headers: *`、`access-control-expose-headers: *`（實測），瀏覽器可以直接打 `api.wspc.ai`，也讀得到 `x-drive-content-sha256`、`x-cb-drive` 這些回應標頭。原本規劃的 proxy worker 不需要。
- **PWA 需要真實 origin 與 HTTPS**，這是選固定部署而非單檔 `file://` 的主因——天天用的手機 app 需要能加到主畫面並以獨立視窗執行。
- **access token TTL 15 分鐘，refresh token 每次輪替。** 手機多分頁或分頁被凍結後同時 refresh 會互相作廢，需要單一 refresh 的序列化機制。refresh 失敗就整頁 redirect 重新登入，靠本機草稿保住編輯內容。
- **`wspc:full` 是唯一的 scope**，沒有細粒度授權。這個 token 對 email、calendar、todo、billing 都有 root 權限，卻存在手機瀏覽器裡。這是被接受的風險，但不應該被忘記。
