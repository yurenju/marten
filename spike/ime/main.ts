/**
 * IME spike for ADR-0005. Temporary — delete the whole spike/ directory once settled.
 *
 * Deliberately not React: ADR-0008 states that React's reconciliation corrupts
 * contenteditable during composition. If this spike used React, a failure could not be
 * attributed to the browser rather than to React — and telling those apart is the entire
 * point of the spike. This is bare contenteditable plus direct DOM manipulation.
 *
 * Phones have no devtools, so every observation is rendered onto the page.
 */

const editor = document.getElementById('editor') as HTMLDivElement
const logEl = document.getElementById('log') as HTMLDivElement
const countersEl = document.getElementById('counters') as HTMLDivElement
const decorateLive = document.getElementById('decorate-live') as HTMLInputElement
const restoreCaret = document.getElementById('restore-caret') as HTMLInputElement

const INITIAL = [
  'Type Chinese here.',
  'Inserting **in the middle** of existing text is where it breaks.',
  '`inline code` and *emphasis* are worth testing too.',
]

const counters = { compositions: 0, mismatch: 0, duplicate: 0, aborted: 0, caretJump: 0 }
const lines: string[] = []

// --- logging ---------------------------------------------------------------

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
    ['compositions', counters.compositions],
    ['text mismatch', counters.mismatch],
    ['duplicated', counters.duplicate],
    ['no compositionend', counters.aborted],
    ['caret jump', counters.caretJump],
  ]
  countersEl.replaceChildren(
    ...entries.map(([label, n]) => {
      const el = document.createElement('span')
      el.className = n > 0 && label !== 'compositions' ? 'counter hit' : 'counter'
      el.textContent = `${label} ${n}`
      return el
    }),
  )
}

// --- caret -----------------------------------------------------------------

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

// --- decoration ------------------------------------------------------------
// Only syntax markers get wrapped; textContent must be completely unchanged.

function decorate(text: string): string {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return escaped.replace(/(\*\*|`|\*)/g, '<span class="mark">$1</span>')
}

function redraw(block: HTMLElement): void {
  const caret = restoreCaret.checked ? getCaretOffset(block) : null
  block.innerHTML = decorate(block.textContent ?? '')
  if (caret !== null) setCaretOffset(block, caret)
}

// --- composition state -----------------------------------------------------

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
    log('compositionstart: no owning block found', 'bad')
    return
  }
  if (composing) {
    counters.aborted++
    log('compositionstart: previous composition never ended', 'bad')
    clearTimeout(composing.timer)
  }

  const caret = getCaretOffset(block) ?? 0
  composing = {
    block,
    textAtStart: block.textContent ?? '',
    caretAtStart: caret,
    timer: window.setTimeout(() => {
      counters.aborted++
      log('compositionend not fired within 15s (ignore if you simply paused)', 'bad')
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
    log(`compositionend without a matching compositionstart  data="${data}"`, 'bad')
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
    log(`  text mismatch\n    expected "${expected}"\n    actual   "${actual}"`, 'bad')

    if (data && occurrences(actual, data) > occurrences(expected, data)) {
      counters.duplicate++
      log(`  duplicated: "${data}" appears ${occurrences(actual, data)} times`, 'bad')
    }
  }

  const caretNow = getCaretOffset(block)
  const caretExpected = caretAtStart + data.length
  if (caretNow !== null && caretNow !== caretExpected) {
    counters.caretJump++
    log(`  caret jump: expected ${caretExpected}, actual ${caretNow}`, 'bad')
  }

  // A real editor recomputes once after compositionend — see ADR-0005 on block granularity.
  redraw(block)
  if (caretNow !== null) setCaretOffset(block, caretNow)

  renderCounters()
})

editor.addEventListener('beforeinput', (e) => {
  const ie = e as InputEvent
  log(`beforeinput  type=${ie.inputType}  data="${ie.data ?? ''}"`, 'evt')
})

editor.addEventListener('input', (e) => {
  const ie = e as InputEvent
  log(`input        type=${ie.inputType}  composing=${composing !== null}`, 'evt')

  // This is the decisive condition. A real editor redraws decorations after every input;
  // doing that during composition is what breaks most mobile browsers, and measuring it
  // is the whole point.
  if (composing && !decorateLive.checked) return
  const block = composing?.block ?? activeBlock()
  if (block) redraw(block)
})

// --- bootstrap -------------------------------------------------------------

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
    `viewport: ${window.innerWidth}x${window.innerHeight} dpr=${window.devicePixelRatio}`,
    `redrawDuringComposition=${decorateLive.checked} restoreCaret=${restoreCaret.checked}`,
    `counters: ${JSON.stringify(counters)}`,
    '',
  ].join('\n')
  void navigator.clipboard.writeText(header + lines.join('\n'))
  log('copied to clipboard')
})

log(`UA: ${navigator.userAgent}`)
renderCounters()
