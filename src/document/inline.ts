/**
 * Inline markdown, parsed so it can be written back exactly as it was found.
 *
 * The rule that shapes every type here: **a node stores the delimiters it actually saw**,
 * never a canonical form. `*斜體*` and `_斜體_` mean the same thing to a reader and to an
 * AST, but they are different bytes, and marten shares its files with a second writer
 * (ADR-0001). So `open` and `close` are raw slices of the source, and serialising is
 * concatenation, not code generation.
 *
 * This module is pure — no DOM. The editor renders these nodes into DOM and reads them
 * back out (see editor/render.ts), which keeps the fiddly part testable on the host.
 */
export type InlineNode =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'escape'; readonly char: string }
  | { readonly type: 'break'; readonly open: string }
  | { readonly type: 'code'; readonly open: string; readonly close: string; readonly text: string }
  | {
      readonly type: 'emphasis' | 'strong' | 'strike'
      readonly open: string
      readonly close: string
      readonly children: InlineNode[]
    }
  | {
      readonly type: 'link' | 'image'
      readonly open: string
      readonly close: string
      readonly href: string
      readonly children: InlineNode[]
    }
  | {
      readonly type: 'wikilink'
      readonly open: string
      readonly close: string
      readonly target: string
      readonly label: string
    }

const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/
const ALPHANUMERIC = /[\p{L}\p{N}]/u

export function serializeInline(nodes: readonly InlineNode[]): string {
  let out = ''
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out += node.text
        break
      case 'escape':
        out += `\\${node.char}`
        break
      case 'break':
        out += node.open
        break
      case 'code':
      case 'wikilink':
        out += node.type === 'code' ? node.open + node.text + node.close : node.open + node.close
        break
      default:
        out += node.open + serializeInline(node.children) + node.close
    }
  }
  return out
}

export function parseInline(markdown: string): InlineNode[] {
  const out: InlineNode[] = []
  let buf = ''
  let i = 0

  const flush = (): void => {
    if (buf !== '') {
      out.push({ type: 'text', text: buf })
      buf = ''
    }
  }
  const push = (node: InlineNode, next: number): void => {
    flush()
    out.push(node)
    i = next
  }

  while (i < markdown.length) {
    const ch = markdown[i] as string

    if (ch === '\\') {
      const next = markdown[i + 1]
      if (next !== undefined && PUNCTUATION.test(next)) {
        push({ type: 'escape', char: next }, i + 2)
        continue
      }
    }

    if (ch === '\n') {
      // A line ending inside a block is a break. Two trailing spaces make it a hard
      // break, and those bytes have to survive the round trip.
      const spaces = /[ \t]*$/.exec(buf)?.[0] ?? ''
      buf = buf.slice(0, buf.length - spaces.length)
      push({ type: 'break', open: `${spaces}\n` }, i + 1)
      continue
    }

    if (ch === '`') {
      const span = scanCodeSpan(markdown, i)
      if (span) {
        push({ type: 'code', open: span.fence, close: span.fence, text: span.text }, span.end)
        continue
      }
    }

    if (ch === '[' || (ch === '!' && markdown[i + 1] === '[')) {
      const embed = ch === '!'
      const bracket = embed ? i + 1 : i

      if (markdown[bracket + 1] === '[') {
        const wiki = scanWikilink(markdown, i, bracket)
        if (wiki) {
          push(wiki.node, wiki.end)
          continue
        }
      }

      const link = scanLink(markdown, i, bracket, embed)
      if (link) {
        push(link.node, link.end)
        continue
      }
    }

    const delimiter = delimiterAt(markdown, i)
    if (delimiter) {
      const span = scanDelimited(markdown, i, delimiter.text)
      if (span) {
        push(
          { type: delimiter.type, open: delimiter.text, close: delimiter.text, children: parseInline(span.inner) },
          span.end,
        )
        continue
      }
    }

    buf += ch
    i++
  }

  flush()
  return out
}

// --- scanners --------------------------------------------------------------

function runLength(markdown: string, at: number, char: string): number {
  let n = 0
  while (markdown[at + n] === char) n++
  return n
}

function scanCodeSpan(
  markdown: string,
  i: number,
): { end: number; fence: string; text: string } | null {
  const n = runLength(markdown, i, '`')
  let j = i + n
  while (j < markdown.length) {
    if (markdown[j] !== '`') {
      j++
      continue
    }
    const run = runLength(markdown, j, '`')
    if (run === n) {
      return { end: j + n, fence: '`'.repeat(n), text: markdown.slice(i + n, j) }
    }
    j += run
  }
  return null
}

function delimiterAt(
  markdown: string,
  i: number,
): { type: 'strong' | 'emphasis' | 'strike'; text: string } | null {
  if (markdown.startsWith('~~', i)) return { type: 'strike', text: '~~' }
  if (markdown.startsWith('**', i)) return { type: 'strong', text: '**' }
  if (markdown.startsWith('__', i)) return { type: 'strong', text: '__' }
  const ch = markdown[i]
  if (ch === '*' || ch === '_') return { type: 'emphasis', text: ch }
  return null
}

/**
 * Find the closing run for `delim` opened at `i`.
 *
 * Two rules keep this honest without dragging in the full CommonMark emphasis algorithm:
 * a delimiter run of a different length is not a match (so `*` never closes on the `**`
 * in the middle of `*a **b** c*`), and `_` does not bind inside a word (so
 * `snake_case_name` stays literal).
 */
function scanDelimited(markdown: string, i: number, delim: string): { end: number; inner: string } | null {
  const char = delim[0] as string
  if (runLength(markdown, i, char) !== delim.length) return null
  if (char === '_' && ALPHANUMERIC.test(markdown[i - 1] ?? '')) return null

  let j = i + delim.length
  while (j < markdown.length) {
    if (markdown[j] !== char) {
      j++
      continue
    }
    const run = runLength(markdown, j, char)
    if (run !== delim.length) {
      j += run
      continue
    }
    const inner = markdown.slice(i + delim.length, j)
    const after = markdown[j + delim.length] ?? ''
    const closes = inner !== '' && !/^\s/.test(inner) && !/\s$/.test(inner)
    if (closes && !(char === '_' && ALPHANUMERIC.test(after))) {
      return { end: j + delim.length, inner }
    }
    j += run
  }
  return null
}

/** The index just past the `]` that closes the `[` at `open`, or -1. */
function matchBracket(markdown: string, open: number, opener: string, closer: string): number {
  let depth = 0
  for (let j = open; j < markdown.length; j++) {
    const ch = markdown[j]
    if (ch === '\\') {
      j++
      continue
    }
    if (ch === opener) depth++
    else if (ch === closer) {
      depth--
      if (depth === 0) return j
    }
  }
  return -1
}

function scanLink(
  markdown: string,
  start: number,
  bracket: number,
  image: boolean,
): { node: InlineNode; end: number } | null {
  const close = matchBracket(markdown, bracket, '[', ']')
  if (close < 0 || markdown[close + 1] !== '(') return null

  const paren = matchBracket(markdown, close + 1, '(', ')')
  if (paren < 0) return null

  const destination = markdown.slice(close + 2, paren)
  const href = /^\s*(<[^>]*>|\S*)/.exec(destination)?.[1] ?? destination

  return {
    node: {
      type: image ? 'image' : 'link',
      open: markdown.slice(start, bracket + 1),
      close: markdown.slice(close, paren + 1),
      href: href.replace(/^<|>$/g, ''),
      children: parseInline(markdown.slice(bracket + 1, close)),
    },
    end: paren + 1,
  }
}

/**
 * `[[note]]`, `[[note|alias]]` and `![[embed.png]]`.
 *
 * Wikilinks are Obsidian's, not ours (ADR-0001). marten renders them and hands the exact
 * bytes back, so the whole thing is one opaque node with no editable interior.
 */
function scanWikilink(
  markdown: string,
  start: number,
  bracket: number,
): { node: InlineNode; end: number } | null {
  const close = markdown.indexOf(']]', bracket + 2)
  if (close < 0) return null

  const body = markdown.slice(bracket + 2, close)
  if (body.includes('[') || body.includes(']')) return null

  const pipe = body.indexOf('|')
  const end = close + 2
  return {
    node: {
      type: 'wikilink',
      open: markdown.slice(start, end),
      close: '',
      target: pipe < 0 ? body : body.slice(0, pipe),
      label: pipe < 0 ? '' : body.slice(pipe + 1),
    },
    end,
  }
}
