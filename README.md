# marten

一個 mobile-first 的 web 筆記軟體，以 wspc Drive 作為儲存層。

桌面上繼續用 Obsidian，手機上用 marten——**同一個 vault、同一批 `.md` 檔案**。marten 取代的是
Obsidian 的手機版，不是 Obsidian。因為有第二個寫入者持續在動同一批檔案，marten 對它沒有編輯過的
位元組保證原封不動。

## 現況

v1 已實作：登入、瀏覽、搜尋、編輯、存檔、衝突處理、離線。

- **登入**：OAuth 2.1 device code flow、動態註冊，純前端無 backend。看碼、開授權頁核准，登入過程不會離開頁面
- **導航**：資料夾 drill-down、最近修改、釘選、檔名子字串搜尋（不經分詞器，中文照樣搜得到）
- **編輯**：自己寫的完全 WYSIWYG 編輯器，游標所在行也不露出 markdown 語法符號
- **存檔**：整檔覆寫 + `expected_entry_version`；409 時做保守的 block 三方合併，不確定就寫衝突副本
- **離線**：已開啟與釘選的筆記可讀、可新增筆記，既有筆記切唯讀

還沒有的：全文搜尋（只有下載過的筆記會比對內容）、blockquote 與表格的編輯（渲染但 Sealed）、
版本歷史的 UI。

## 畫面

| 首頁 | 筆記 | 衝突副本 |
| --- | --- | --- |
| ![首頁](docs/screenshots/home.png) | ![筆記](docs/screenshots/note.png) | ![衝突](docs/screenshots/conflict.png) |

## 文件

- [`CONTEXT.md`](./CONTEXT.md) — 領域詞彙
- [`docs/adr/`](./docs/adr/) — 架構決定（10 篇）
- [`docs/editor-design.md`](./docs/editor-design.md) — 編輯器的文件模型
- [`docs/drive-api.md`](./docs/drive-api.md) — Drive API 盤點
- [`AGENTS.md`](./AGENTS.md) — 技術選型與開發慣例

## 開發

```bash
npm install
npm run dev          # http://127.0.0.1:5173/marten/
npm test             # 單元測試，跑在 host 上
npm run test:e2e     # 瀏覽器測試，跑在 Docker 裡的 Playwright
npm run build
```

TypeScript + React，純靜態網頁，部署在 GitHub Pages。沒有 backend——`api.wspc.ai` 的 CORS
全開，瀏覽器可以直接打，OAuth 是走 device code flow 的 public client（ADR-0010）。

開發採 TDD。測試分兩層：解析、合併、序列化這些純函式跑在 host 上（一秒內），編輯器互動與版面跑在
Playwright。瀏覽器測試用 [`e2e/drive-stub.ts`](./e2e/drive-stub.ts) 假造 Drive API，不需要帳號
也不需要網路。細節見 [`AGENTS.md`](./AGENTS.md)。

PWA 圖示由 [`scripts/make-icons.mjs`](./scripts/make-icons.mjs) 產生（`npm run icons`），
repo 裡不放設計工具匯出的檔案。
