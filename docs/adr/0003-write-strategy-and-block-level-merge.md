# 存檔一律整檔覆寫，衝突時做保守的 block 三方合併

存檔一律走 `PUT /drive/libraries/{id}/files/content` 並帶上 `expected_entry_version`。碰到 409 時嘗試 block 層級的三方合併：只有在「我方 dirty 的 block」與「對方變更的 block」完全不相交、且 block 對齊無歧義時才靜默合併並重試；任一條件不成立就把我方版本寫成 conflict copy，原檔不動。

## Considered Options

**用 `POST /files/edit` 做最小化寫入。** 看似很適合「只重寫 dirty 區段」的架構，也省頻寬。兩個獨立的否決理由：它的請求結構裡完全沒有 `expected_entry_version`，衝突時會靜默覆蓋；而且 `old_string` 必須在檔案中唯一，而這批筆記裡有大量重複的短段落與分隔線。

**一律寫 conflict copy，不做合併。** 零邏輯、絕不遺失資料，也是 Obsidian Sync 自己的慣例。否決是因為在這個架構下合併的邊際成本比一般情況低得多（見下），而「改了不同段落卻拿到一個 conflict copy」在共用 vault 的日常裡會頻繁發生。

**一律自動合併，靠版本歷史當後盾。** 否決：錯誤的合併是靜默的，使用者不會逐次檢查提示，等發現時已經不知道要回溯到哪一版。

## Consequences

- **不需要推測我方的變更集。** 編輯器的 `dirty` 標記直接就是我方 diff，因此只需要對 base→theirs 做一次 block 層級的比對，不是完整的 diff3。
- **對齊靠 block 內容雜湊做 LCS，重複內容會產生歧義。** 這批筆記裡有多條完全相同的 `---` 分隔線。歧義的對齊會導出看似合理卻錯位的合併，所以歧義一律視為衝突。
- **版本歷史是通用的復原路徑。** 合併結果寫成新版本後，我方的 base 與對方的版本都仍在 history 裡，`restore` 只需要 `path` + `version_id`。
- 先上線保守版，觀察真實的衝突與退回頻率，再決定要不要放寬到「只問衝突的 block」。
