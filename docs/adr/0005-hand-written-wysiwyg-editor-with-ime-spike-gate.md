# 自己寫完全 WYSIWYG 編輯器，組字期間不得寫入編輯器 DOM

編輯器不建在現有的編輯器 library 上，從 contenteditable 往上自己寫，目標是完全 WYSIWYG——游標所在行也不露出 markdown 語法符號。文件模型是「source 字串為唯一真相 + block 位置映射 + dirty 標記」，未編輯的 block 直接從原字串剪貼回去。

動工前先做的 IME spike 已完成（見下），結論是這條路可行，**但必須遵守一條硬性約束：IME 組字期間不得寫入編輯器的 DOM。**

## Considered Options

**CodeMirror 6 + decoration 做 live preview。** CM6 的文件模型本來就是「文字為真相 + 位置映射」，與這裡想要的一模一樣，位元組保真與行動裝置 IME 處理都是白拿的，Obsidian 自己就建在它上面。否決的唯一理由是它做不到完全 WYSIWYG——游標所在行會露出語法符號，而那正是 Obsidian 手機版體驗的一部分，也正是這個 app 想要勝過的地方。**這仍然是有效的 fallback**，啟用時機見下。

**ProseMirror / Lexical 做完全 WYSIWYG。** 能拿到成熟的 IME 與 selection 處理，也能達成體驗目標。否決的理由是它們的文件模型就是 AST，而 ADR-0001 讓位元組保真成為硬需求——走這條路等於一路逆著 library 的設計把 source 保真從外面黏回去。**因此它不是可行的 fallback**：能被放棄的三樣東西裡，位元組保真被 ADR-0001 鎖死，所以真正的選擇只在「完全 WYSIWYG」與「自己寫」之間，而放棄前者就是 CM6。

## Spike 結果（2026-07-29）

在 `spike/ime/` 上以兩台實機測試，比較「組字期間重繪 decoration」開與關。

| 裝置 | 組字期間重繪 | 結果 |
| --- | --- | --- |
| Pixel（Android Chrome / Gboard） | 開 | 通過 |
| Pixel | 關 | 通過 |
| iPhone（iOS 18.6 Safari / 注音） | **開** | **完全失效**：30 次中斷、0 次成功組字 |
| iPhone | 關 | 通過（4 次組字，四項異常計數皆為 0） |

**iOS 上的失效機制。** 重繪把使用者正在組字的那個節點 `innerHTML` 換掉，Safari 發現組字目標消失，就放棄該次組字、**不觸發 `compositionend`**、把半成品的注音當成一般文字寫進內容，然後開一個新的 composition。每次按鍵重複一次，於是文字被注音符號灌爆：

```
in the middleㄓ**
in the middleㄓㄨㄓ**
in the middleㄓ ㄨㄓㄨㄓ**
in the middleㄓㄨㄡ ㄨㄓㄨ ㄡ ㄨㄓㄨㄡㄓㄨ ㄡㄓㄨㄡㄓ ㄨㄡㄓㄨㄓ ㄨㄓㄨㄓ**
```

Android 在同樣條件下沒事，所以**只測 Android 會得到錯誤的安全感**。

## Consequences

- **組字期間不得寫入編輯器的 DOM。這是架構層級的規則，不是 decoration 的細節。** 壞掉的機制不是 decoration 特有的，而是「正在組字的節點被取代」，因此任何造成同樣結果的動作都算：React 重繪（見 ADR-0008）、插進編輯器 DOM 的存檔狀態或衝突提示、捲動至游標、背景同步觸發的重繪。實作上需要一個全域的「組字中」旗標來擋掉所有對編輯器 DOM 的寫入，而不是在單一函式裡加判斷。
- **守衛必須依 `compositionstart` / `compositionend` 的狀態，不能依 `inputType`。** iOS Safari 送出的提交序列是 `insertCompositionText` → `deleteCompositionText` → `insertFromComposition` → `compositionend`，其中 `insertFromComposition` 發生在 `compositionend` **之前**，`composing` 仍為 true。以 inputType 判斷會漏掉它，於是在組字仍然開著時重繪，同一個 bug 原地復活。
- **需要處理組字永不結束的情況。** iOS 上組字中途切換 app 很常見，`compositionend` 可能永遠不來，旗標會卡死並凍結所有 DOM 更新。需要 `visibilitychange` 或逾時的解除機制。
- **草稿暫存（ADR-0004）在組字期間讀 `source` 會拿到半成品。** 那不寫 DOM，所以不會觸發上述失效，但存進去的內容會包含未完成的注音。草稿應該在組字期間跳過，或改在 `compositionend` 之後取樣。
- **dirty 邊界維持 block 粒度，`compositionend` 之後重算一次。** inline 粒度的位置追蹤在組字期間本來就不可信，現在又多了一個理由：組字期間根本不該碰 DOM。
- **CM6 fallback 維持有效。** 這次是用一個下午的實驗，發現了一件 CM6 早就處理好的事。IME 的邊角不只這一個——選字取消、跨 block 組字、預測列、手寫輸入、外接鍵盤都還沒測。**如果這類問題開始一個接一個冒出來，那是切換到 CM6 的訊號，不是繼續補洞的訊號。**
- spike 的樣本不大（iPhone 上 4 次成功組字），且「組字中途點到別處」「組字中按退格」「預測列選字」這三項尚未在關閉重繪的條件下驗證過。`spike/ime/` 先保留，等編輯器實作到能自己承擔測試時再連同 `e2e/spike-ime.spec.ts` 一併刪除。
