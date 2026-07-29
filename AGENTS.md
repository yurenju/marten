# marten

A mobile-first web note-taking app backed by the wspc Drive API, sharing one set of
markdown files with desktop Obsidian.

設計決定記在 [`CONTEXT.md`](./CONTEXT.md)（詞彙）與 [`docs/adr/`](./docs/adr/)（架構決定）。
動手之前先讀那兩處——底下的規則都建立在它們之上。

## 技術選型

- **TypeScript + React。** 唯一的例外是編輯器本體，它是 React 掛載後永不重繪的孤島，詳見 ADR-0008。
- **純靜態網頁。** 沒有 backend、沒有 SSR、沒有建置期以外的伺服器邏輯。這是可行的，因為 `api.wspc.ai` 的 CORS 全開（ADR-0006）。
- **部署在 GitHub Pages。** base path 是 `/marten/`，它同時綁住打包工具的 base 與 service worker 的 scope——改一個就要兩個一起改。登入不再牽涉其中：device code flow 沒有 `redirect_uri`，client 註冊與部署位置無關（ADR-0010）。GitHub Pages 不能設回應標頭，深層連結會 404，細節見 ADR-0006。

## 撰寫語言

**程式碼、註解、HTML、JSON 一律用英文。** 包含識別字、字串常數、測試名稱、log 訊息、
HTML 裡的可見文字，以及 `package.json` 這類設定檔的內容。

**Markdown 文件維持中文**：`README.md`、`AGENTS.md`、`CONTEXT.md`、`docs/` 底下所有文件
（含 ADR）。commit message 也是中文。

**唯一的例外是測試資料。** marten 的語料是中文，位元組保真、字串切分、游標偏移這些
行為必須對多位元組字元成立，所以 fixture 的內容要用中文——用英文 fixture 等於沒測到
真正會出問題的情況。但 fixture 的變數名、測試名稱與註解仍然用英文。

## 開發方式

### TDD

先寫失敗的測試，確認它真的失敗，再實作。

marten 大部分的風險邏輯都是純函式，很適合這個循環：markdown 解析與 block 切分、dirty 邊界判定、存檔時的 splice、三方合併的 block 對齊、檔名 sanitizer、path 搜尋比對。**這些都不需要瀏覽器**，應該跑在 host 上的單元測試層，讓紅綠循環維持在一秒以內。

研究文件 §7 的第 1 項（拿真實筆記做各種編輯操作、assert 未編輯區段的 bytes 完全相同）就是這一層最重要的測試，而且它保護的是使用者放在共用 vault 裡的真實資料。

### 兩層測試

| 層級 | 跑在哪 | 測什麼 |
| --- | --- | --- |
| 單元 | host，原生 | 純函式：解析、dirty 邊界、splice、合併、sanitizer |
| e2e / 整合 | Docker 裡的 Playwright | 編輯器互動、IME、行動裝置版面、視覺 |

**不要用 Playwright 當紅綠循環的驅動**。瀏覽器測試留給那些真的需要瀏覽器的行為。

兩層都跑在 CI（[`.github/workflows/ci.yml`](./.github/workflows/ci.yml)），PR 與 main 都會觸發。e2e 用 [`e2e/drive-stub.ts`](./e2e/drive-stub.ts) 假造 Drive API，所以 CI 不需要帳號、不需要對 `api.wspc.ai` 連線。

### 跑 Playwright

本機 **不能** 執行 `npx playwright install`——`cdn.playwright.dev` 被出口白名單擋掉（tinyproxy 回 403）。改用本機既有的官方 image，容器內完全不需要對外網路。包裝在 [`scripts/playwright.sh`](./scripts/playwright.sh) 裡：

```bash
npm run test:e2e
```

參數會原樣傳給 `playwright test`，例如 `npm run test:e2e -- -g "spike"`。

三個會浪費你半小時的坑：

1. **版本必須對齊。** image 內是 `chromium-1228`，對應 `@playwright/test@1.61.1`。npm 預設會裝到更新的版本，而它會去下載一個抓不到的 chromium。套件在 host 裝（npm registry 是通的），瀏覽器用 image 內建的。升級 Playwright 時 image 要一起換——**`.github/workflows/ci.yml` 裡也釘著同一個 image tag，三處要同時改**。
2. **不要加 `--user`。** 這台的 docker 是 rootless 模式，host 的 uid 已經映射成容器內的 root。加了 `--user $(id -u):$(id -g)` 反而會映射到沒有權限的 subuid，直接 `EACCES`。不加的話產出的檔案在 host 上就是正確的擁有者。
3. **容器裡的表單元件字型跟真實手機不同。** `<button>` 這類元件不繼承 body 的 font stack，會掉到一個 CJK 字距不對的 fallback，中文字會重疊。內文渲染正常。所以整頁的 screenshot diff 會有假陽性——視覺回歸要嘛明確指定表單元件的 font-family，要嘛只比對關鍵區域。

## Pull requests

### 畫面改動要附截圖

**只要改動涉及畫面——新功能、版面調整、或修掉一個看得見的 bug——PR 裡就要有截圖。** 修 bug 的話附上前後對照。

截圖用 Playwright 產生，這樣它是可重現的而不是隨手拍的：

```js
await page.screenshot({ path: 'artifacts/<描述性檔名>.png', fullPage: true })
```

行動裝置版面用 `devices['Pixel 5']` 之類的 device descriptor，因為 marten 是 mobile-first——用桌面視窗截出來的圖沒有代表性。

`npm run test:e2e` 會把截圖寫進 `artifacts/`（已 gitignore）。要放進 PR 的那幾張，複製到
`docs/screenshots/` 一起 commit，再用 raw URL 引用：

```
https://raw.githubusercontent.com/yurenju/marten/<commit-sha>/docs/screenshots/<檔名>.png
```

**URL 要釘 commit SHA，不要釘分支名。** 釘分支的話，PR 合併後分支一刪圖就死了；釘 SHA
則永久有效。

（`gh` CLI 無法上傳圖片到 PR 內文，所以不能靠它。把圖 commit 進 repo 的代價是二進位檔
進版控，但換來 PR 內文自給自足、不需要任何人工步驟，對這個專案划算。）

## Agent skills

### Issue tracker

Issues and PRDs live in this repo's GitHub Issues (`yurenju/marten`), via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles, each label string equal to its name. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context — `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
