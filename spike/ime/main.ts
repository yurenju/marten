/**
 * ADR-0005 的 IME spike。暫時的，驗證完連同整個 spike/ 一起刪。
 *
 * 刻意不用 React：ADR-0008 說 React 的 reconciliation 會在組字期間弄壞 contenteditable，
 * 所以如果 spike 用了 React，測出問題時分不清是瀏覽器的鍋還是 React 的鍋——而那正是這個
 * spike 要區分的東西。這裡是裸的 contenteditable 加原生 DOM 操作。
 *
 * 手機上沒有 devtools，所以所有觀測都畫在頁面上。
 */

const editor = document.getElementById('editor') as HTMLDivElement
const logEl = document.getElementById('log') as HTMLDivElement
const countersEl = document.getElementById('counters') as HTMLDivElement
const decorateLive = document.getElementById('decorate-live') as HTMLInputElement
const restoreCaret = document.getElementById('restore-caret') as HTMLInputElement

const INITIAL = ['在這裡打中文。', '在既有文字的**中間**插入才容易出問題。', '`inline code` 與 *斜體* 也一起測。']

const counters = { mismatch: 0, duplicate: 0, aborted: 0, caretJump: 0, compositions: 0 }
const lines: string[] = []

// —— 記錄 ——————————————————————————————————————————————

function log(text: string, kind: 'evt' | 'bad' | '' = ''): void {
  const stamp = new Date().toISOString().slice(11, 23)
  const line = `${stamp} ${text}`
  lines.push(line)

  const row = document.createElement('div')
  row.className = `row ${kind}`.trim()
  row.textContent = line
  logEl.append(row)
  logEl.scrollTop = logEl.scrollHeight
}

function renderCounters(): void {
  const entries: [string, number][] = [
    ['組字次數', counters.compositions],
    ['文字不符', counters.mismatch],
    ['字元重複', counters.duplicate],
    ['未觸發 end', counters.aborted],
    ['游標跳位', counters.caretJump],
  ]
  countersEl.replaceChildren(
    ...entries.map(([label, n]) => {
      const el = document.createElement('span')
      el.className = n > 0 && label !== '組字次數' ? 'counter hit' : 'counter'
      el.textContent = `${label} ${n}`
      return el
    }),
  )
}

// —— 游標 ——————————————————————————————————————————————

function textNodes(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const out: Text[] = []
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) out.push(n as Text)
  return out
}

function getCaretOffset(block: HTMLElement): number | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!block.contains(range.startContainer)) return null

  let offset = 0
  for (const node of textNodes(block)) {
    if (node === range.startContainer) return offset + range.startOffset
    offset += node.data.length
  }
  return offset
}

function setCaretOffset(block: HTMLElement, offset: number): void {
  let remaining = offset
  for (const node of textNodes(block)) {
    if (remaining <= node.data.length) {
      const range = document.createRange()
      range.setStart(node, remaining)
      range.collapse(true)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
      return
    }
    remaining -= node.data.length
  }
}

// —— decoration ————————————————————————————————————————
// 只包語法符號，textContent 必須完全不變。

function decorate(text: string): string {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return escaped.replace(/(\*\*|`|\*)/g, '<span class="mark">$1</span>')
}

function redraw(block: HTMLElement): void {
  const caret = restoreCaret.checked ? getCaretOffset(block) : null
  block.innerHTML = decorate(block.textContent ?? '')
  if (caret !== null) setCaretOffset(block, caret)
}

// —— 組字狀態 ————————————————————————————————————————

type Composing = {
  block: HTMLElement
  textAtStart: string
  caretAtStart: number
  timer: number
}

let composing: Composing | null = null

function blockOf(node: Node | null): HTMLElement | null {
  let n: Node | null = node
  while (n && n !== editor) {
    if (n instanceof HTMLElement && n.classList.contains('block')) return n
    n = n.parentNode
  }
  return null
}

function activeBlock(): HTMLElement | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  return blockOf(sel.getRangeAt(0).startContainer)
}

function occurrences(haystack: string, needle: string): number {
  if (needle === '') return 0
  return haystack.split(needle).length - 1
}

editor.addEventListener('compositionstart', () => {
  const block = activeBlock()
  if (!block) {
    log('compositionstart：找不到所屬 block', 'bad')
    return
  }
  if (composing) {
    counters.aborted++
    log('compositionstart：上一次組字沒有 compositionend 就又開始了', 'bad')
    clearTimeout(composing.timer)
  }

  const caret = getCaretOffset(block) ?? 0
  composing = {
    block,
    textAtStart: block.textContent ?? '',
    caretAtStart: caret,
    timer: window.setTimeout(() => {
      counters.aborted++
      log('compositionend 超過 15 秒未觸發（若只是停頓可忽略）', 'bad')
      renderCounters()
      composing = null
    }, 15_000),
  }
  log(`compositionstart  caret=${caret}  text="${composing.textAtStart}"`, 'evt')
})

editor.addEventListener('compositionupdate', (e) => {
  log(`compositionupdate data="${(e as CompositionEvent).data}"`, 'evt')
})

editor.addEventListener('compositionend', (e) => {
  const data = (e as CompositionEvent).data ?? ''
  if (!composing) {
    log(`compositionend 但沒有對應的 compositionstart  data="${data}"`, 'bad')
    return
  }
  clearTimeout(composing.timer)
  counters.compositions++

  const { block, textAtStart, caretAtStart } = composing
  composing = null

  const actual = block.textContent ?? ''
  const expected = textAtStart.slice(0, caretAtStart) + data + textAtStart.slice(caretAtStart)

  log(`compositionend    data="${data}"`, 'evt')

  if (actual !== expected) {
    counters.mismatch++
    log(`  文字不符\n    預期 "${expected}"\n    實際 "${actual}"`, 'bad')

    if (data && occurrences(actual, data) > occurrences(expected, data)) {
      counters.duplicate++
      log(`  字元重複："${data}" 出現了 ${occurrences(actual, data)} 次`, 'bad')
    }
  }

  const caretNow = getCaretOffset(block)
  const caretExpected = caretAtStart + data.length
  if (caretNow !== null && caretNow !== caretExpected) {
    counters.caretJump++
    log(`  游標跳位：預期 ${caretExpected}，實際 ${caretNow}`, 'bad')
  }

  // 真實編輯器會在 compositionend 之後重算一次（ADR-0005 §「block 粒度」）。
  redraw(block)
  if (caretNow !== null) setCaretOffset(block, caretNow)

  renderCounters()
})

editor.addEventListener('beforeinput', (e) => {
  log(`beforeinput  type=${(e as InputEvent).inputType}  data="${(e as InputEvent).data ?? ''}"`, 'evt')
})

editor.addEventListener('input', (e) => {
  const ie = e as InputEvent
  log(`input        type=${ie.inputType}  composing=${composing !== null}`, 'evt')

  // 這是關鍵條件：真實編輯器會在每次輸入後重繪 decoration。
  // 如果在組字期間這麼做，多數行動瀏覽器會壞掉——這正是要量的東西。
  if (composing && !decorateLive.checked) return
  const block = composing?.block ?? activeBlock()
  if (block) redraw(block)
})

// —— 啟動 ——————————————————————————————————————————————

editor.replaceChildren(
  ...INITIAL.map((text) => {
    const div = document.createElement('div')
    div.className = 'block'
    div.innerHTML = decorate(text)
    return div
  }),
)

document.getElementById('clear')?.addEventListener('click', () => {
  lines.length = 0
  logEl.replaceChildren()
  for (const k of Object.keys(counters) as (keyof typeof counters)[]) counters[k] = 0
  renderCounters()
})

document.getElementById('copy')?.addEventListener('click', () => {
  const header = [
    `UA: ${navigator.userAgent}`,
    `螢幕: ${window.innerWidth}x${window.innerHeight} dpr=${window.devicePixelRatio}`,
    `組字期間重繪: ${decorateLive.checked}  還原游標: ${restoreCaret.checked}`,
    `統計: ${JSON.stringify(counters)}`,
    '',
  ].join('\n')
  void navigator.clipboard.writeText(header + lines.join('\n'))
  log('已複製到剪貼簿')
})

log(`UA: ${navigator.userAgent}`)
renderCounters()
