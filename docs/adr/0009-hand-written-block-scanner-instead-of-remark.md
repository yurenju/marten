# 自己寫 block scanner，不用 remark

[`docs/editor-design.md`](../editor-design.md) 寫的是「用 remark 解析、拿每個節點的
`position.start.offset`」。實作時改成一個手寫的、以行為單位的 scanner
（[`src/document/parse.ts`](../../src/document/parse.ts)），沒有任何 markdown 依賴。

## Considered Options

**remark / mdast。** CommonMark 正確性是現成的，節點也自帶 offset。否決的理由有兩層。第一，
它給不了這個編輯器真正需要的東西：`blocks` 必須是 source 的**完整鋪滿**，而 remark 的 block
node position **不涵蓋 block 之間的空白**——那正是 editor-design.md 用整節篇幅描述、會「每次存
檔都損壞檔案」的那個 bug。用 remark 之後，把間隔補回去、決定歸屬給哪一個 block 的邏輯還是得自己
寫，而那才是難的部分。第二，Sealed Block 讓「完整解析」變得沒有必要：v1 只需要**認出**段落、標
題、清單、fenced code 這四種可編輯的區塊，其餘一律封存，而封存的區塊不需要序列化器。

**micromark 的 token 串流。** 比 mdast 更貼近位元組，但等於是拿一個 low-level lexer 來做行首
比對，複雜度沒有省下來。

## Consequences

- **分類錯了不會壞資料。** 預設封存的方向使得最糟的情況是「一個使用者暫時改不了的區塊」，不是
  一個被寫壞的區塊。這條性質是選這個做法的主要理由，而不是附帶好處。
- **v1 封存的範圍比較大**：巢狀到需要接續行的清單、setext 標題、縮排 code、raw HTML、blockquote
  與表格都是 Sealed。表格會完整渲染，只是不能編輯。
- **位元組保真由測試釘死**，不是靠推理：`src/editor/render.test.ts` 對一篇涵蓋各種語法的中文筆記
  斷言 `serialize(render(block)) === block` 逐位元組相等，`src/document/parse.test.ts` 對每個
  fixture 斷言鋪滿不變式。
- **這扇門沒有關上。** dirty 邊界、splice、三方合併都只依賴 `scanBlocks` 的輸出形狀，不依賴它的
  實作。如果真實語料裡 Sealed 的比例高到礙事，把 remark 換進來**只做分類**是一個局部替換。
- editor-design.md 提到 remark 的段落以本 ADR 為準。
