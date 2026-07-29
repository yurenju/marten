# 編輯器：位元組保真的文件模型

ADR-0005 決定了「自己寫完全 WYSIWYG」，ADR-0008 決定了「編輯器是 React 之外的孤島」。這份文件是
那兩個決定背後的推理，以及實作時的具體約束。

## 問題：markdown 到 AST 是多對一

一般 WYSIWYG 編輯器（ProseMirror、Lexical）的文件模型就是 AST，使用者敲鍵盤改的是編輯器自己的樹，
markdown 是存檔時導出的產物。中間隔了一道 parse / serialize 邊界，而那道邊界會遺失資訊：

```
*斜體*  ─┐
_斜體_  ─┼─> emphasis 節點 ──> 序列化時只能挑一種寫回
*斜 體* ─┘
```

`-` / `*` / `+` 三種項目符號、ATX 與 setext 標題、縮排寬度、行尾兩空白換行 vs 反斜線、reference
link vs inline link——AST 都不記得原本用的是哪一種。

損耗是**表現層**的，內容意義不變，變的是位元組。但對 git diff、對 `content_sha256`、對版本歷史來
說仍是真實傷害。

## 為什麼不能用「正規化語料庫」繞過

一般的解法是讓每個檔案都已經是序列化器的輸出形式，round-trip 就變成恆等變換（Typora 走這條）。

**這條路在 marten 不可行**，因為 ADR-0001：桌面 Obsidian 是持續在寫同一批檔案的第二寫入者。正規化
需要獨佔寫入權，而我們沒有。

參考點：Bear 之所以看起來毫無損耗，是因為它根本不是檔案系統驅動的——筆記存在自己的資料庫，markdown
只是匯入匯出格式，從一開始就沒有「保持位元組穩定」的約束。Obsidian 選了 live preview（游標所在行露
出語法符號，這正是 ADR-0005 的 plan B）。

> **實作註記。** 底下提到 remark 的地方以 [ADR-0009](./adr/0009-hand-written-block-scanner-instead-of-remark.md)
> 為準：實際用的是一個手寫的 block scanner。理由正是這份文件講的那個 tiling 問題——remark 的節點
> position 不涵蓋 block 間的空白，補回去的邏輯才是難的部分，而那部分無論如何都得自己寫。

## 模型：原始字串為真相 + 位置映射

既然 rendering 自己寫，就不接受「AST 即文件模型」這個前提。把關係反過來：

```ts
document = {
  source: string,          // 唯一真相
  blocks: [{ node, start, end, dirty }]
}
```

remark 解析出的每個節點都自帶 `position.start.offset` / `position.end.offset`。渲染時每個 block
由 AST 渲染成 DOM，同時記著它對應到 `source` 的哪一段。存檔時只重新序列化 dirty 的區段，其餘直接從
原字串剪貼。

## blocks 必須完整鋪滿 source

這是最容易寫錯、而且錯了會**每次存檔都損壞檔案**的地方。

天真的寫法是：

```ts
// 錯的
newSource = blocks.map(b =>
  b.dirty ? serialize(b.node) : source.slice(b.start, b.end)
).join('')
```

**remark 的 block node position 不涵蓋 block 之間的空白。** 兩個段落中間的 `\n\n`、清單前後的空
行、檔尾的 trailing newline，都落在任何 node 的 `[start, end)` 之外。上面那段 `join('')` 會把所有
block 間隔吃掉，段落全部黏在一起——而且不只發生在編輯過的區塊，是**每一次存檔都發生**。

修法是要求 `blocks` 是 `source` 的一個完整 tiling，中間不能有洞：把每個 block 的 `end` 延伸到下一個
block 的 `start`（間隔歸給前一個 block），或者顯式地把間隔存成獨立的段落。後者比較笨但好 debug，而且
結構性操作重排 block 時，間隔的歸屬要跟著搬——這其實是 dirty 邊界問題的一部分。

**測試必須涵蓋這一點**：「只改第二段，第一段與第三段之間的空行數量不變」。

## 真正的難點是 dirty 邊界

難的不是 splice，是判斷哪些 block 髒了。

- **單一區塊內的文字編輯**：簡單且精確。佔九成以上的操作。
- **結構性操作**（段落開頭 Backspace 合併、跨區塊拖曳、清單中間 Enter 分裂）：會讓 block 邊界重新洗牌。

實務作法是**保守擴張**——任何結構性操作，把受影響區塊的前後各一個 block 一起標 dirty。犧牲那三個
block 的正規化，換取正確性容易保證。文字編輯那九成維持精確。

## 兩個具體約束

**一、block 粒度就好，不要做到 inline 粒度。**

段落層級的 splice 已解決九成問題。inline 層級的位置追蹤會被 IME 組字打爆：中日文輸入法的
composition event 會在 `compositionend` 之前產生大量中間狀態，inline offset 對映在這期間基本不可
信。block 粒度只要在 `compositionend` 之後重算一次。

注意這解決的是 **offset 對映的數學問題**。行動瀏覽器上更麻煩的是 IME 期間瀏覽器自己會改動
contenteditable 的 DOM（重複字元、組字中斷、游標跳位、`compositionend` 不觸發），那是 ADR-0005 的
spike 要驗的東西，不是這裡的數學能解決的。

**二、Sealed Block 在這個架構下幾乎免費。**

任何不想處理的區塊（frontmatter、mermaid、wikilink、原始 HTML、以及 v1 的表格）標成 Sealed、永遠
不 dirty、渲染成唯讀區塊，位元組自動原封不動，**不需要為它們寫序列化器**。

這也讓開發可以增量進行：第一版只支援段落、標題、清單、程式碼區塊的 WYSIWYG，其餘全部 Sealed。功能
一個一個加，中間任何時刻都不會毀損資料。
