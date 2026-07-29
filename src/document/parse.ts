import type { Block } from './blocks'

/**
 * The block scanner.
 *
 * This is deliberately not a general markdown parser. What the editor needs from it is
 * narrow and unusual: a **complete tiling of the source** (see blocks.ts) plus enough
 * classification to know which blocks may be edited. Everything else is a Sealed Block —
 * rendered, never re-serialised, its bytes sliced straight out of the source. That is
 * what makes byte fidelity cheap (docs/editor-design.md).
 *
 * Sealing by default also means a misclassification is safe: the worst case is a block
 * the user cannot edit yet, never a block written back wrong.
 */
export type BlockKind =
  // Editable in v1 — these are the kinds the editor can re-serialise.
  | 'paragraph'
  | 'heading'
  | 'list'
  | 'code'
  // Sealed.
  | 'frontmatter'
  | 'setextHeading'
  | 'thematicBreak'
  | 'table'
  | 'blockquote'
  | 'html'
  | 'indentedCode'
  | 'sealedList'
  | 'blank'

export type ParsedBlock = Block & { readonly kind: BlockKind }

const EDITABLE: ReadonlySet<BlockKind> = new Set<BlockKind>([
  'paragraph',
  'heading',
  'list',
  'code',
])

export function isSealed(kind: BlockKind): boolean {
  return !EDITABLE.has(kind)
}

export function blockText(source: string, block: { readonly start: number; readonly end: number }): string {
  return source.slice(block.start, block.end)
}

// --- line predicates -------------------------------------------------------

const BLANK = /^[ \t]*$/
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/
const FENCE = /^ {0,3}(`{3,}|~{3,})/
const THEMATIC_BREAK = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/
const BLOCKQUOTE = /^ {0,3}>/
const HTML_START = /^ {0,3}</
const INDENTED = /^(?: {4}|\t)/
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/
const TABLE_DELIMITER = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-*:?[ \t]*)*\|?[ \t]*$/
const DOC_FENCE = /^(?:---|\.\.\.)[ \t]*$/

/** A line starts a new block if a paragraph cannot swallow it. */
function interruptsParagraph(line: string): boolean {
  return (
    ATX_HEADING.test(line) ||
    FENCE.test(line) ||
    THEMATIC_BREAK.test(line) ||
    BLOCKQUOTE.test(line) ||
    LIST_ITEM.test(line) ||
    HTML_START.test(line)
  )
}

function isTableStart(lines: readonly string[], i: number): boolean {
  const head = lines[i] ?? ''
  const next = lines[i + 1]
  if (next === undefined || !head.includes('|')) return false
  return next.includes('-') && next.includes('|') && TABLE_DELIMITER.test(next)
}

// --- the scanner -----------------------------------------------------------

type LineSpan = { readonly start: number; readonly end: number }

function lineSpans(source: string): LineSpan[] {
  const spans: LineSpan[] = []
  let start = 0
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') {
      spans.push({ start, end: i + 1 })
      start = i + 1
    }
  }
  if (start < source.length) spans.push({ start, end: source.length })
  return spans
}

/**
 * Split `source` into classified blocks that tile it completely.
 *
 * Blank lines are appended to the block that precedes them; leading blank lines go to
 * the block that follows. Every byte of `source` ends up in exactly one block.
 */
export function scanBlocks(source: string): ParsedBlock[] {
  if (source === '') return []

  const spans = lineSpans(source)
  const lines = spans.map((s) => source.slice(s.start, s.end).replace(/\r?\n$/, ''))
  const at = (i: number): string => lines[i] ?? ''
  const blank = (i: number): boolean => i < lines.length && BLANK.test(at(i))

  const blocks: ParsedBlock[] = []
  let i = 0
  // Leading blank lines belong to the first block, so the first block starts at 0 even
  // though scanning starts further in.
  while (blank(i)) i++
  let start = 0

  if (i >= lines.length) {
    return [{ start: 0, end: source.length, dirty: false, kind: 'blank' }]
  }

  while (i < lines.length) {
    const { kind, last } = scanOne(lines, i, i === 0)
    let j = last
    while (blank(j + 1)) j++
    const end = j + 1 < spans.length ? (spans[j + 1] as LineSpan).start : source.length

    blocks.push({ start, end, dirty: false, kind })

    start = end
    i = j + 1
  }

  return blocks
}

/** Classify the block starting at line `i` and return the index of its last line. */
function scanOne(
  lines: readonly string[],
  i: number,
  atDocumentStart: boolean,
): { kind: BlockKind; last: number } {
  const at = (n: number): string => lines[n] ?? ''
  const exists = (n: number): boolean => n < lines.length
  const blank = (n: number): boolean => exists(n) && BLANK.test(at(n))
  const line = at(i)

  // Frontmatter is only frontmatter at offset 0; the same fence anywhere else is a
  // thematic break or a setext underline. Requiring a non-blank second line keeps a note
  // that merely opens with a rule from swallowing everything up to the next `---`.
  if (atDocumentStart && DOC_FENCE.test(line) && line.startsWith('---') && !blank(i + 1)) {
    for (let j = i + 1; j < lines.length; j++) {
      if (DOC_FENCE.test(at(j))) return { kind: 'frontmatter', last: j }
    }
  }

  const fence = FENCE.exec(line)
  if (fence) {
    const marker = fence[1] as string
    const char = marker[0] as string
    for (let j = i + 1; j < lines.length; j++) {
      const close = FENCE.exec(at(j))
      const closeMarker = close?.[1]
      if (closeMarker && closeMarker[0] === char && closeMarker.length >= marker.length) {
        return { kind: 'code', last: j }
      }
    }
    // An unterminated fence runs to the end of the file — the same way a parser sees it.
    return { kind: 'code', last: lines.length - 1 }
  }

  if (ATX_HEADING.test(line)) return { kind: 'heading', last: i }
  if (THEMATIC_BREAK.test(line)) return { kind: 'thematicBreak', last: i }

  if (isTableStart(lines, i)) {
    let j = i + 1
    while (exists(j + 1) && !blank(j + 1) && at(j + 1).includes('|')) j++
    return { kind: 'table', last: j }
  }

  if (BLOCKQUOTE.test(line)) {
    let j = i
    while (exists(j + 1) && !blank(j + 1)) j++
    return { kind: 'blockquote', last: j }
  }

  if (INDENTED.test(line)) {
    let j = i
    while (exists(j + 1) && !blank(j + 1) && INDENTED.test(at(j + 1))) j++
    return { kind: 'indentedCode', last: j }
  }

  if (HTML_START.test(line)) {
    let j = i
    while (exists(j + 1) && !blank(j + 1)) j++
    return { kind: 'html', last: j }
  }

  if (LIST_ITEM.test(line)) {
    let j = i
    let wrapped = false
    while (exists(j + 1) && !blank(j + 1)) {
      if (!LIST_ITEM.test(at(j + 1))) wrapped = true
      j++
    }
    // A wrapped item cannot be written back without inventing a wrap point, so a list
    // that has one is Sealed rather than silently reflowed.
    return { kind: wrapped ? 'sealedList' : 'list', last: j }
  }

  let j = i
  while (exists(j + 1) && !blank(j + 1)) {
    const next = at(j + 1)
    // Checked before THEMATIC_BREAK on purpose: `text` followed by `---` is a setext
    // heading, not a paragraph followed by a rule.
    if (SETEXT_UNDERLINE.test(next)) return { kind: 'setextHeading', last: j + 1 }
    if (interruptsParagraph(next)) break
    j++
  }
  return { kind: 'paragraph', last: j }
}
