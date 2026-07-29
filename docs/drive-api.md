# wspc Drive API 盤點

規格來源：`https://api.wspc.ai/drive/openapi.json`（**未列在 `wspc.ai/llms.txt` 裡**，該檔只列了
todo / calendar / email / auth）。標註「實測」的項目是實際打過 API 或讀過原始 schema 確認的，其餘
出自規格文件。

## 資源模型

只有兩層：**Library → File**，沒有第三層。

- `DriveLibrary`：`id`（`lib_<ULID>`）、`name`、`version`、`file_count`、`storage_bytes`，org 範圍隔離
- File entry：`id`、`path`、`kind`、`entry_version`、`current_version_id`、`content_sha256`、`size_bytes`、`updated_at`、`deleted_at`

`kind` 的 enum **只有 `"file"`**，沒有資料夾實體。目錄純粹是 path 前綴。因此樹狀結構在客戶端自己算，
而重新命名資料夾等於逐檔 move。

## Endpoints

| Method | Path | 備註 |
| --- | --- | --- |
| GET | `/drive/libraries` | `limit`、`cursor`、`include_deleted` |
| POST | `/drive/libraries` | `name`（max 120） |
| GET/PATCH/DELETE | `/drive/libraries/{id}` | PATCH/DELETE 需 `expected_version` |
| GET | `/drive/libraries/{id}/manifest` | `limit`、`cursor`、`include_deleted`、`path_prefix`、`since_cursor` |
| GET | `/drive/libraries/{id}/files/content` | query：`path`(必), `expected_entry_version`, `version_id` |
| PUT | `/drive/libraries/{id}/files/content` | 同上 query；body 是 `application/octet-stream` |
| POST | `/drive/libraries/{id}/files/delete` | `path`, `expected_entry_version`（**必填**） |
| POST | `/drive/libraries/{id}/files/move` | `from_path`, `to_path`, `expected_entry_version` |
| POST | `/drive/libraries/{id}/files/edit` | `path`, `old_string`, `new_string`, `replace_all` |
| POST | `/drive/libraries/{id}/files/restore` | `path`, `version_id` |
| GET | `/drive/libraries/{id}/files/history` | `path` |
| GET | `/drive/libraries/{id}/search` | `query`(必), `limit` |

## 樂觀鎖並不統一（實測 schema）

這是最容易寫出資料遺失的地方。`expected_entry_version` 的有無各不相同：

| 操作 | `expected_entry_version` |
| --- | --- |
| `PUT files/content` | 選填，而且是 **query param** 不是 body |
| `POST files/delete` | **必填** |
| `POST files/move` | 選填 |
| `POST files/edit` | **完全沒有這個參數** |
| `POST files/restore` | **完全沒有這個參數** |

`edit` 沒有任何衝突偵測，加上 `old_string` 必須在檔案中唯一，所以 marten 一律走
`PUT files/content` + `expected_entry_version`（見 ADR-0003）。

## `x-cb-drive` 一致性書籤

**每一個** drive endpoint 的 request 與 response 都有這個標頭：

> Optional opaque consistency bookmark returned by a previous drive response. Send it back
> unchanged to continue read-after-write consistency for drive D1 data.

後端是 D1，有 replica lag。**寫入後若不帶著上一個回應的 `x-cb-drive` 去讀 manifest，可能讀到寫入前
的狀態。** 這要當成貫穿所有請求的全域變數，不是選配。

## manifest 的陷阱

回應的 `required` 只有 `library`、`entries`、`next_cursor`。

- **`latest_cursor` 與 `resync_required` 不保證存在**（官方 example 兩者皆無）
- entries 的 `required` 只有 `id, path, kind, entry_version, size_bytes, updated_at`
  ——**`content_sha256` 與 `current_version_id` 也不保證存在**，所以「用 sha256 決定要不要下載」必須有 fallback
- **同一個回應裡兩種時間格式**：`library.updated_at` 是 integer（unix ms），`entries[].updated_at`
  是 string（ISO 8601）
- `since_cursor` / `latest_cursor` / `resync_required` 的語義、cursor 保存期限、`resync_required`
  的觸發條件，規格裡**零文件**，型別全是 `string`。**仍需實測。**

## 搜尋在中文語料上不可用（實測）

`/search` 只吃 `query` 與 `limit`（MCP 層 clamp 到 50），沒有 cursor、排序、path filter、欄位查詢。

更嚴重的是斷詞。實測 `wspc-library`：

| query | 結果 |
| --- | --- |
| `使用` | 3 筆 |
| `使用者` | **0** |
| `開發` | 1 筆 |
| `開發者` | **0** |
| `視角` | **0** |
| `開發者視角的產品缺口` | **1 筆** |

`開發者視角的產品缺口` 字面上就在語料裡，但它的任何子字串都搜不到，整串貼進去才中；而所有搜得到的
案例，CJK 詞旁邊都緊鄰空格或 ASCII。這是 FTS5 `unicode61` 之類**完全沒有 CJK 斷詞**的分詞器：只切
空白與標點，一整段連續漢字變成單一 token。

wspc 團隊預計修正。但即使修好，這個 endpoint 仍不足以取代本地搜尋（見 ADR-0002）。

## 其他

- **沒有 batch read。** `files/content` 一次一個 path，冷啟動載入 N 篇 = N 次請求。
- **所有 endpoint 都有 429 + `Retry-After`。** `PUT files/content` 是唯一額外有 **503** 的，上傳需要重試。
- **API 對 `path` 沒有任何限制**（`type: string`，無 pattern、無 maxLength）。檔名限制全部來自下游
  ——Library 會同步到 macOS 檔案系統並被 Obsidian 打開，所以照 Obsidian 的禁用集合
  `* " \ / < > : | ?`，另需處理尾端點與空白、長度上限、NFC/NFD 正規化。
- 錯誤碼一致：400 `VALIDATION_ERROR`、401 `AUTH_REQUIRED`、403 `FORBIDDEN`、404 `NOT_FOUND`、
  409 `VERSION_CONFLICT`、429 `RATE_LIMITED`、500 `INTERNAL_ERROR`。

## CORS（實測）

```
access-control-allow-origin: *
access-control-allow-headers: *
access-control-allow-methods: GET,POST,PUT,PATCH,DELETE,OPTIONS
access-control-expose-headers: *
access-control-max-age: 86400
```

全開，不需要 proxy worker。**`expose-headers: *` 是關鍵**——沒有它，`x-drive-content-sha256`、
`x-drive-entry-version`、`x-cb-drive` 在瀏覽器 JS 裡讀不到，整個 sha256 比對策略會失效。

## Auth

`https://api.wspc.ai/.well-known/oauth-authorization-server`（實測）：

```json
{
  "issuer": "https://api.wspc.ai",
  "authorization_endpoint": "https://app.wspc.ai/authorize",
  "token_endpoint": "https://api.wspc.ai/auth/oauth/token",
  "registration_endpoint": "https://api.wspc.ai/auth/oauth/register",
  "device_authorization_endpoint": "https://api.wspc.ai/auth/oauth/device",
  "grant_types_supported": ["authorization_code", "refresh_token",
                            "urn:ietf:params:oauth:grant-type:device_code"],
  "code_challenge_methods_supported": ["S256"],
  "token_endpoint_auth_methods_supported": ["none"],
  "scopes_supported": ["wspc:full"]
}
```

Public client，可以做成純前端。**`wspc:full` 是唯一的 scope**，沒有細粒度授權——這個 token 對
email、calendar、todo、billing 都有 root 權限。

依 wspc 的 `llms-todo.txt`：access token TTL 15 分鐘，refresh token 每次輪替（舊的立即失效）。
OAuth 端點在 `/auth/oauth/...` 而非 `/oauth/...`，且請求為 JSON 而非 form-urlencoded。

### Device code flow（marten 用的那條，ADR-0010）

三個端點，全部是 JSON：

| 步驟 | 請求 | 回應 |
| --- | --- | --- |
| 註冊 | `POST /auth/oauth/register`，`grant_types: ["urn:ietf:params:oauth:grant-type:device_code", "refresh_token"]`、`redirect_uris: ["urn:ietf:wg:oauth:2.0:oob"]`、`token_endpoint_auth_method: "none"` | `201` + `client_id` |
| 發碼 | `POST /auth/oauth/device`，`{ client_id, scope }` | `device_code`、`user_code`、`verification_uri`、`verification_uri_complete`、`expires_in`（實測 600）、`interval`（實測 5） |
| 輪詢 | `POST /auth/oauth/token`，`grant_type: "urn:ietf:params:oauth:grant-type:device_code"` + `device_code` + `client_id` | `200` + token，或 `400` + `error` |

輪詢的 `error` 值：`authorization_pending`（繼續等）、`slow_down`（間隔 +5 秒後繼續）、
`expired_token`、`access_denied`。**用當下的間隔重新排程，不要用固定的 `setInterval`**，否則
`slow_down` 等於沒有作用。

核准頁在 `app.wspc.ai/device`（與 API 不同主機，只有使用者的瀏覽器會去），頁面上會顯示註冊時
給的 `client_name` 與 `user_code` 供比對。撤銷用 `POST /auth/oauth/revoke`，`{ token, client_id }`，
access 與 refresh token 都吃。
