# marten

一個 mobile-first 的 web 筆記軟體，以 wspc Drive 作為儲存層。

桌面上繼續用 Obsidian，手機上用 marten——**同一個 vault、同一批 `.md` 檔案**。marten 取代的是
Obsidian 的手機版，不是 Obsidian。因為有第二個寫入者持續在動同一批檔案，marten 對它沒有編輯過的
位元組保證原封不動。

## 現況

前期研究與架構決定階段，尚未開始實作。

- [`CONTEXT.md`](./CONTEXT.md) — 領域詞彙
- [`docs/adr/`](./docs/adr/) — 架構決定（8 篇）
- [`AGENTS.md`](./AGENTS.md) — 技術選型與開發慣例

## 技術選型

TypeScript + React，純靜態網頁，部署在 GitHub Pages。沒有 backend——`api.wspc.ai` 的 CORS
全開，瀏覽器可以直接打，OAuth 走 authorization_code + PKCE 的 public client。

開發採 TDD。測試分兩層：純函式跑在 host 上，瀏覽器測試跑在 Docker 裡的 Playwright。
細節見 [`AGENTS.md`](./AGENTS.md)。
