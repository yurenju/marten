# 自己寫完全 WYSIWYG 編輯器，但先用 IME spike 把關

編輯器不建在現有的編輯器 library 上，從 contenteditable 往上自己寫，目標是完全 WYSIWYG——游標所在行也不露出 markdown 語法符號。文件模型是「source 字串為唯一真相 + block 位置映射 + dirty 標記」，未編輯的 block 直接從原字串剪貼回去。

動工前先做一到兩天的 IME spike 並事先寫下否決條件。spike 失敗就改走 plan B。

## Considered Options

**CodeMirror 6 + decoration 做 live preview。** CM6 的文件模型本來就是「文字為真相 + 位置映射」，與這裡想要的一模一樣，位元組保真與行動裝置 IME 處理都是白拿的，Obsidian 自己就建在它上面。否決的唯一理由是它做不到完全 WYSIWYG——游標所在行會露出語法符號，而那正是 Obsidian 手機版體驗的一部分，也正是這個 app 想要勝過的地方。**這是被指定的 plan B。**

**ProseMirror / Lexical 做完全 WYSIWYG。** 能拿到成熟的 IME 與 selection 處理，也能達成體驗目標。否決的理由是它們的文件模型就是 AST，而 ADR-0001 讓位元組保真成為硬需求——走這條路等於一路逆著 library 的設計把 source 保真從外面黏回去。**因此它不是可行的 plan B**：能被放棄的三樣東西裡，位元組保真被 ADR-0001 鎖死，所以真正的選擇只在「完全 WYSIWYG」與「自己寫」之間，而放棄前者就是 CM6。

## Consequences

- **最大的技術風險是行動瀏覽器上的中文 IME，不是位置映射的數學。** iOS Safari 與 Android Gboard 在組字期間會直接改動 contenteditable 的 DOM：重複字元、組字中斷、游標跳位、`compositionend` 不觸發。「block 粒度、`compositionend` 後重算一次」解決的是 offset 對映，解決不了瀏覽器自己弄壞 DOM。
- spike 要在實機上測：組字中移動游標、組字中觸發重繪、組字中捲動、輸入法自動選字，並且要在一個有 decoration 會重繪的 contenteditable 上測，而不是裸的 textarea。
- 這個 spike 必須排在編輯器開工之前。它是唯一能推翻本 ADR 的證據，晚做等於把已經寫好的程式碼押在未驗證的假設上。
