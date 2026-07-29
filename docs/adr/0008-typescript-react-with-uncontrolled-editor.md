# TypeScript + React，但編輯器是不受控的孤島

前端用 TypeScript 與 React。**唯一的例外是編輯器本體**：它是一個 React 掛載一次之後就再也不重繪的節點，內部的 DOM 全部由命令式程式碼直接操作，不經過 reconciliation。

## Consequences

- **這個例外不是偷懶，是必要條件。** ADR-0005 決定從 contenteditable 往上自己寫編輯器，而 contenteditable 的 DOM 是瀏覽器在改——打字與 IME 組字都是。React 只要在組字期間重繪那塊區域，就會產生游標跳位、組字中斷、文字重複，正好是 ADR-0005 列為最大風險的那幾個症狀。ProseMirror 與 Lexical 的 React wrapper 存在的唯一理由，就是把編輯器隔離在 reconciliation 之外。
- 具體做法：編輯器元件以 ref 取得容器節點，`memo` 成永不更新（依賴陣列恆為空），掛載後所有 DOM 變更走命令式 API。**編輯器的內容永遠不是 React state 的衍生物。** 文件狀態（`source` 字串、block 位置、dirty 集合）活在 React 之外，用訂閱的方式把需要的摘要（檔名、儲存狀態、衝突提示）推給 React 去渲染周邊 UI。
- **不要把編輯內容做成受控元件。** 未來任何「把編輯器內容拉進 React state 讓它更好管理」的重構提案，都是在把 ADR-0005 的風險重新引進來。這條是本 ADR 存在的主要理由。
- React 負責的是編輯器以外的一切：檔案樹、搜尋、最近／釘選、設定、衝突提示。那些都是普通的受控 UI，沒有這個限制。
