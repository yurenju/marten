# marten

一個 mobile-first 的 web 筆記軟體，以 wspc Drive 作為儲存層，與桌面版 Obsidian 共用同一批 markdown 檔案。

## Language

**Library**:
wspc Drive 上的一個檔案容器，`lib_<ULID>`，是這個 app 的儲存單位。同一個 Library 在桌面上會被 Obsidian 當成 vault 打開。
_Avoid_: Vault, workspace, 儲存庫

**File**:
Library 裡的一個 entry。Drive 沒有資料夾實體，所以 File 的 `path` 是它唯一的階層資訊。
_Avoid_: Entry, document, 文件

**Block**:
一篇 Note 裡的一個頂層結構單位——一個段落、一個標題、一個清單、一個表格、一段 fenced code。使用者在畫面上點選與編輯的粒度。
_Avoid_: Node, section, 區段

**Sealed Block**:
使用者看得到、但在這個 app 裡改不了的 Block，其位元組保證原封不動地寫回。「封存」指的是可寫性，與看不看得懂無關——表格會被完整渲染出來，但仍然是 Sealed。
_Avoid_: Unknown block, readonly block, 唯讀區塊

**Note**:
使用者自己撰寫、以 markdown 為內容的 File。並非所有 File 都是 Note——`.obsidian/` 底下的設定檔、`.DS_Store`、圖片附件都是 File 而不是 Note。
_Avoid_: 筆記檔, markdown file

**Folder**:
一組共用 path 前綴的 File，由客戶端從 path 推算出來。Drive 上沒有對應的實體，因此 Folder 沒有自己的 id、無法為空、重新命名等於逐檔 move。
_Avoid_: Directory, 目錄
