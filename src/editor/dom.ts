import { serializeNode, type NodeLike, type RenderNode } from './render'

/**
 * The bridge between rendered nodes and real DOM.
 *
 * Markdown syntax lives in `data-o` / `data-c` attributes rather than in the text, so the
 * text the user sees and the offsets the browser reports are the same thing, and nothing
 * has to be hidden with CSS and then stepped over by the caret.
 *
 * Reading is deliberately forgiving: contenteditable is a DOM the *browser* edits, and it
 * will leave `<div>`, `<span>` and `<br>` behind that we never created. Anything without
 * our attributes is treated as a transparent wrapper, so its text survives even when its
 * markup does not.
 */

export function toDom(node: RenderNode): Node {
  if (node.tag === undefined) return document.createTextNode(node.text ?? '')

  const el = document.createElement(node.tag)
  if (node.className !== undefined) el.className = node.className
  if (node.open !== undefined && node.open !== '') el.dataset.o = node.open
  if (node.close !== undefined && node.close !== '') el.dataset.c = node.close
  if (node.raw !== undefined) el.dataset.raw = node.raw

  if (node.atomic === true) {
    el.contentEditable = 'false'
    el.dataset.atomic = 'true'
  }

  if (node.tag === 'input') {
    const input = el as HTMLInputElement
    input.type = 'checkbox'
    input.checked = node.attrs?.checked === 'true'
  } else if (node.tag === 'a') {
    el.setAttribute('href', node.attrs?.href ?? '')
    // A tap inside the editor is a caret placement, not a navigation.
    el.setAttribute('rel', 'noreferrer')
  } else {
    for (const [key, value] of Object.entries(node.attrs ?? {})) el.dataset[key] = value
  }

  if (node.text !== undefined) el.append(document.createTextNode(node.text))
  for (const child of node.children ?? []) el.append(toDom(child))
  return el
}

/** The DOM as `NodeLike`, so serialisation has one implementation, not two. */
export function fromDom(node: Node): NodeLike {
  if (node.nodeType === Node.TEXT_NODE) return { text: node.nodeValue ?? '' }
  if (!(node instanceof Element)) return { text: '' }

  const raw = node.getAttribute('data-raw')
  if (raw !== null) return { raw }
  // A <br> the browser inserted (Shift+Enter, or its own idea of an empty line).
  if (node.tagName === 'BR') return { raw: '\n' }

  return {
    open: node.getAttribute('data-o') ?? '',
    close: node.getAttribute('data-c') ?? '',
    children: [...node.childNodes].map(fromDom),
  }
}

/** The markdown for one block element, including its trailing blank lines. */
export function serializeElement(element: Element): string {
  return serializeNode(fromDom(element))
}

/**
 * The caret's position in the block's markdown coordinates.
 *
 * Block granularity is the deliberate limit here (ADR-0005): during IME composition the
 * DOM is the browser's to change and any inline offset map is fiction, so offsets are
 * only ever read outside composition and only relative to one block.
 */
export function markdownOffset(root: Element, container: Node, offset: number): number {
  const result = walk(root, container, offset)
  return result.found ? result.length : serializeElement(root).length
}

function walk(node: Node, target: Node, targetOffset: number): { length: number; found: boolean } {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.nodeValue ?? ''
    if (node === target) return { length: Math.min(targetOffset, text.length), found: true }
    return { length: text.length, found: false }
  }

  if (!(node instanceof Element)) return { length: 0, found: false }

  const raw = node.getAttribute('data-raw')
  if (raw !== null) {
    if (node === target) return { length: targetOffset === 0 ? 0 : raw.length, found: true }
    return { length: raw.length, found: false }
  }
  if (node.tagName === 'BR') return { length: 1, found: false }

  let length = (node.getAttribute('data-o') ?? '').length
  const children = [...node.childNodes]

  for (const [index, child] of children.entries()) {
    if (node === target && index === targetOffset) return { length, found: true }
    const result = walk(child, target, targetOffset)
    length += result.length
    if (result.found) return { length, found: true }
  }

  if (node === target) return { length, found: true }
  return { length: length + (node.getAttribute('data-c') ?? '').length, found: false }
}

/** Put the caret at a markdown offset inside `root`. */
export function placeCaret(root: Element, offset: number): void {
  const range = document.createRange()
  if (!descend(root, { remaining: offset }, range)) {
    range.selectNodeContents(root)
    range.collapse(false)
  }
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function descend(node: Node, state: { remaining: number }, range: Range): boolean {
  if (node.nodeType === Node.TEXT_NODE) {
    const length = (node.nodeValue ?? '').length
    if (state.remaining <= length) {
      range.setStart(node, state.remaining)
      range.collapse(true)
      return true
    }
    state.remaining -= length
    return false
  }

  if (!(node instanceof Element)) return false

  const raw = node.getAttribute('data-raw')
  if (raw !== null || node.tagName === 'BR') {
    const length = raw?.length ?? 1
    if (state.remaining <= length) {
      // Nothing inside an atomic node is a legal caret position; land after it.
      range.setStartAfter(node)
      range.collapse(true)
      return true
    }
    state.remaining -= length
    return false
  }

  state.remaining -= (node.getAttribute('data-o') ?? '').length
  if (state.remaining < 0) {
    range.setStart(node, 0)
    range.collapse(true)
    return true
  }

  for (const child of [...node.childNodes]) {
    if (descend(child, state, range)) return true
  }

  state.remaining -= (node.getAttribute('data-c') ?? '').length
  if (state.remaining < 0) {
    range.setStartAfter(node)
    range.collapse(true)
    return true
  }
  return false
}
