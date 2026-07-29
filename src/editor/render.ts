import { parseInline, type InlineNode } from '../document/inline'
import { isSealed, type BlockKind, type ParsedBlock } from '../document/parse'

/**
 * Turning a block of markdown into something renderable, and back.
 *
 * The whole editor rests on one property, which the tests pin down: for every block,
 * `serializeNode(renderBlock(...))` returns the original bytes. Rendering is therefore
 * lossless by construction rather than by discipline, and a block the user never touches
 * does not even go through it — it is sliced out of the source (ADR-0003).
 *
 * Nothing here touches the DOM. `dom.ts` maps these nodes onto elements and reads them
 * back, and `NodeLike` is the shape both sides speak so that serialisation has exactly
 * one implementation.
 */
export type NodeLike = {
  readonly text?: string
  /** Markdown emitted before the children — a delimiter, a list marker, a fence. */
  readonly open?: string
  readonly close?: string
  /** Verbatim markdown that replaces everything below this node. Sealed Blocks use it. */
  readonly raw?: string
  readonly children?: readonly NodeLike[]
}

/** A `NodeLike` with what the DOM layer needs to build an element from it. */
export type RenderNode = {
  readonly text?: string
  readonly open?: string
  readonly close?: string
  readonly raw?: string
  readonly tag?: string
  readonly className?: string
  /** Set on nodes the user must not type inside — Sealed Blocks, wikilinks, checkboxes. */
  readonly atomic?: boolean
  readonly attrs?: Readonly<Record<string, string>>
  readonly children?: readonly RenderNode[]
}

export function serializeNode(node: NodeLike): string {
  if (node.raw !== undefined) return node.raw
  if (node.text !== undefined) return node.text

  let out = node.open ?? ''
  for (const child of node.children ?? []) out += serializeNode(child)
  return out + (node.close ?? '')
}

/** Split a block's trailing newlines and blank lines off its content. */
export function splitTrailing(text: string): { content: string; trailing: string } {
  let end = text.length
  while (end > 0 && /[\r\n \t]/.test(text[end - 1] as string)) end--
  // Only a run that contains a newline is a separator; trailing spaces on a single line
  // belong to the content (a hard break, for instance).
  const trailing = text.slice(end)
  if (!trailing.includes('\n')) return { content: text, trailing: '' }
  return { content: text.slice(0, end), trailing }
}

/**
 * Concatenate the block texts of one run of dirty blocks, making sure the joins are real
 * block boundaries.
 *
 * A block split in two by Enter starts life with no separator, and two paragraphs with
 * only a single newline between them are one paragraph the next time the file is read.
 * Padding is only ever applied *inside* a dirty run and at its edge, so it can never
 * disturb a block the user did not touch.
 */
export function joinBlockTexts(parts: readonly string[], followedByMore: boolean): string {
  let out = ''

  for (const part of parts) {
    const { content, trailing } = splitTrailing(part)
    if (content === '') {
      out += part
      continue
    }
    if (out !== '' && !/\n[ \t]*\n$/.test(out)) out += out.endsWith('\n') ? '\n' : '\n\n'
    out += trailing === '' ? content : part
  }

  if (followedByMore && out !== '' && !/\n[ \t]*\n$/.test(out)) {
    out += out.endsWith('\n') ? '\n' : '\n\n'
  }
  return out
}

export function renderBlock(block: ParsedBlock, source: string): RenderNode {
  const text = source.slice(block.start, block.end)
  if (isSealed(block.kind)) return renderSealed(block.kind, text)

  const { content, trailing } = splitTrailing(text)
  const rendered = renderEditable(block.kind, content)
  return { ...rendered, close: (rendered.close ?? '') + trailing }
}

// --- editable kinds --------------------------------------------------------

function renderEditable(kind: BlockKind, content: string): RenderNode {
  switch (kind) {
    case 'heading':
      return renderHeading(content)
    case 'list':
      return renderList(content)
    case 'code':
      return renderCode(content)
    default:
      return { tag: 'p', className: 'block block-paragraph', children: renderInline(parseInline(content)) }
  }
}

function renderHeading(content: string): RenderNode {
  const marker = /^\s{0,3}#{1,6}[ \t]*/.exec(content)?.[0] ?? '# '
  const level = (marker.match(/#/g) ?? ['#']).length
  return {
    tag: `h${level}`,
    className: 'block block-heading',
    open: marker,
    children: renderInline(parseInline(content.slice(marker.length))),
  }
}

const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?/

function renderList(content: string): RenderNode {
  const lines = content.split('\n')
  const ordered = /^\s*\d/.test(lines[0] ?? '')

  const children = lines.map((line, index): RenderNode => {
    const match = ITEM.exec(line)
    const marker = match?.[0] ?? ''
    const checkbox = match?.[4]
    const rest = line.slice(marker.length)

    return {
      tag: 'li',
      className: 'block-item',
      // The marker is not typed into: it is the list's syntax, restored verbatim.
      open: marker,
      close: index === lines.length - 1 ? '' : '\n',
      attrs: { indent: String((match?.[1] ?? '').length) },
      children: [
        ...(checkbox === undefined
          ? []
          : [
              {
                tag: 'input',
                className: 'task-checkbox',
                atomic: true,
                raw: '',
                attrs: { checked: /[xX]/.test(checkbox) ? 'true' : 'false' },
              } satisfies RenderNode,
            ]),
        ...renderInline(parseInline(rest)),
      ],
    }
  })

  return { tag: ordered ? 'ol' : 'ul', className: 'block block-list', children }
}

function renderCode(content: string): RenderNode {
  const firstBreak = content.indexOf('\n')
  const open = firstBreak < 0 ? content : content.slice(0, firstBreak + 1)

  const lastBreak = content.lastIndexOf('\n')
  const lastLine = lastBreak < 0 ? '' : content.slice(lastBreak + 1)
  const closed = lastBreak >= open.length - 1 && /^ {0,3}(`{3,}|~{3,})\s*$/.test(lastLine)

  const body = closed ? content.slice(open.length, lastBreak + 1) : content.slice(open.length)

  return {
    tag: 'pre',
    className: 'block block-code',
    open,
    close: closed ? lastLine : '',
    attrs: { language: open.replace(/^\s*(`{3,}|~{3,})/, '').trim() },
    children: [{ tag: 'code', text: body }],
  }
}

// --- inline ----------------------------------------------------------------

function renderInline(nodes: readonly InlineNode[]): RenderNode[] {
  return nodes.map((node): RenderNode => {
    switch (node.type) {
      case 'text':
        return { text: node.text }
      case 'escape':
        return { tag: 'span', className: 'md-escape', open: '\\', children: [{ text: node.char }] }
      case 'break':
        return { tag: 'br', raw: node.open }
      case 'code':
        return {
          tag: 'code',
          className: 'md-code',
          open: node.open,
          close: node.close,
          children: [{ text: node.text }],
        }
      case 'wikilink':
        // Obsidian's syntax, rendered as a chip and handed back byte for byte. There is
        // nothing inside it for the editor to be clever about.
        return {
          tag: 'span',
          className: 'md-wikilink',
          atomic: true,
          raw: node.open + node.close,
          children: [{ text: node.label !== '' ? node.label : node.target }],
        }
      case 'link':
      case 'image':
        return {
          tag: node.type === 'image' ? 'span' : 'a',
          className: node.type === 'image' ? 'md-image' : 'md-link',
          open: node.open,
          close: node.close,
          attrs: { href: node.href },
          children: renderInline(node.children),
        }
      default:
        return {
          tag: node.type === 'strong' ? 'strong' : node.type === 'strike' ? 's' : 'em',
          className: `md-${node.type}`,
          open: node.open,
          close: node.close,
          children: renderInline(node.children),
        }
    }
  })
}

// --- sealed kinds ----------------------------------------------------------

/**
 * A Sealed Block is rendered for reading and never re-serialised: `raw` short-circuits
 * serialisation, so the preview below it can be as elaborate as it likes without putting
 * a single byte at risk. Tables are fully rendered and still Sealed — "sealed" is about
 * writability, not about comprehension (CONTEXT.md).
 */
function renderSealed(kind: BlockKind, text: string): RenderNode {
  const { content } = splitTrailing(text)
  return {
    tag: 'div',
    className: `block block-sealed block-${kind}`,
    atomic: true,
    raw: text,
    attrs: { kind },
    children: sealedPreview(kind, content),
  }
}

function sealedPreview(kind: BlockKind, content: string): RenderNode[] {
  switch (kind) {
    case 'thematicBreak':
      return [{ tag: 'hr' }]
    case 'table':
      return [renderTable(content)]
    case 'blockquote':
      return [
        {
          tag: 'blockquote',
          children: [{ text: content.replace(/^[ \t]{0,3}>[ \t]?/gm, '') }],
        },
      ]
    case 'setextHeading':
      return [{ tag: 'h2', children: [{ text: content.split('\n')[0] ?? '' }] }]
    case 'frontmatter':
      return [{ tag: 'div', className: 'frontmatter', children: [{ text: content }] }]
    case 'blank':
      return []
    default:
      // Raw HTML included: shown as source, never injected. It is Sealed anyway.
      return [{ tag: 'pre', children: [{ text: content }] }]
  }
}

function renderTable(content: string): RenderNode {
  const rows = content
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()))

  const isDelimiter = (cells: string[]): boolean => cells.every((cell) => /^:?-+:?$/.test(cell))
  const [head, ...rest] = rows
  const body = rest.filter((cells) => !isDelimiter(cells))

  return {
    tag: 'table',
    children: [
      { tag: 'thead', children: [{ tag: 'tr', children: (head ?? []).map((cell) => ({ tag: 'th', children: [{ text: cell }] })) }] },
      {
        tag: 'tbody',
        children: body.map((cells) => ({
          tag: 'tr',
          children: cells.map((cell) => ({ tag: 'td', children: [{ text: cell }] })),
        })),
      },
    ],
  }
}
