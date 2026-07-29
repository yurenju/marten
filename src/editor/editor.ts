import { scanBlocks, isSealed, type BlockKind } from '../document/parse'
import { applyPatches, type Patch } from '../document/patch'
import { CompositionGuard } from './composition'
import { markdownOffset, placeCaret, serializeElement, toDom } from './dom'
import { joinBlockTexts, renderBlock, splitTrailing, type RenderNode } from './render'

/**
 * The editor island.
 *
 * Everything below this line is imperative DOM. React mounts the container once and never
 * renders into it again (ADR-0008): contenteditable is a subtree the *browser* mutates,
 * and a reconciliation pass landing mid-composition produces exactly the caret jumps and
 * duplicated characters ADR-0005 exists to prevent. The editor's contents are therefore
 * never derived from React state — the state flows the other way, as a status summary
 * pushed to subscribers.
 *
 * The document model is the one from docs/editor-design.md: the loaded `source` string is
 * the truth, each block remembers which slice of it it came from, and only blocks the
 * user actually touched are ever re-serialised.
 */

type LiveBlock = {
  el: HTMLElement
  kind: BlockKind
  sealed: boolean
  /** The range of base blocks this block stands for, `[from, to)`. */
  from: number
  to: number
  dirty: boolean
}

export type EditorStatus = {
  readonly dirty: boolean
  readonly composing: boolean
  readonly editable: boolean
}

export class Editor {
  private base = ''
  private baseBlocks = scanBlocks('')
  private live: LiveBlock[] = []
  private activeIndex = -1
  private editable = true
  private readonly guard: CompositionGuard
  private readonly listeners = new Set<(status: EditorStatus) => void>()

  constructor(private readonly container: HTMLElement) {
    this.guard = new CompositionGuard(() => this.notify())
    container.classList.add('editor')
    container.spellcheck = false

    container.addEventListener('compositionstart', this.onCompositionStart)
    container.addEventListener('compositionend', this.onCompositionEnd)
    container.addEventListener('beforeinput', this.onBeforeInput)
    container.addEventListener('input', this.onInput)
    container.addEventListener('click', this.onClick)
    document.addEventListener('selectionchange', this.onSelectionChange)
  }

  // --- lifecycle -----------------------------------------------------------

  load(source: string, options: { editable?: boolean } = {}): void {
    this.editable = options.editable ?? this.editable
    this.guard.run(() => {
      this.base = source
      this.baseBlocks = scanBlocks(source)
      this.live = this.baseBlocks.map((block, index) => ({
        el: toDom(renderBlock(block, source)) as HTMLElement,
        kind: block.kind,
        sealed: isSealed(block.kind),
        from: index,
        to: index + 1,
        dirty: false,
      }))
      if (this.live.length === 0) this.live.push(this.emptyParagraph(''))

      this.container.contentEditable = this.editable ? 'true' : 'false'
      this.container.replaceChildren(...this.live.map((block) => block.el))
      this.activeIndex = -1
      this.notify()
    })
  }

  setEditable(editable: boolean): void {
    this.editable = editable
    this.guard.run(() => {
      this.container.contentEditable = editable ? 'true' : 'false'
      this.notify()
    })
  }

  destroy(): void {
    this.container.removeEventListener('compositionstart', this.onCompositionStart)
    this.container.removeEventListener('compositionend', this.onCompositionEnd)
    this.container.removeEventListener('beforeinput', this.onBeforeInput)
    this.container.removeEventListener('input', this.onInput)
    this.container.removeEventListener('click', this.onClick)
    document.removeEventListener('selectionchange', this.onSelectionChange)
    this.guard.destroy()
    this.listeners.clear()
  }

  subscribe(listener: (status: EditorStatus) => void): () => void {
    this.listeners.add(listener)
    listener(this.status())
    return () => this.listeners.delete(listener)
  }

  // --- what the app saves --------------------------------------------------

  /**
   * Our side of the save, and — because dirty is tracked per block — our side of a merge
   * too. Consecutive dirty blocks become one patch so a split paragraph is described as
   * one replacement rather than two racing ones.
   */
  patches(): Patch[] {
    const patches: Patch[] = []

    for (let i = 0; i < this.live.length; i++) {
      const first = this.live[i] as LiveBlock
      if (!first.dirty) continue

      let last = i
      while (last + 1 < this.live.length && (this.live[last + 1] as LiveBlock).dirty) last++

      const parts = this.live.slice(i, last + 1).map((block) => serializeElement(block.el))
      patches.push({
        from: first.from,
        to: (this.live[last] as LiveBlock).to,
        text: joinBlockTexts(parts, last + 1 < this.live.length),
      })
      i = last
    }

    return patches
  }

  /** The document as it stands: untouched blocks sliced from the source, dirty ones rendered. */
  currentSource(): string {
    return applyPatches(this.base, this.patches())
  }

  baseSource(): string {
    return this.base
  }

  isDirty(): boolean {
    return this.live.some((block) => block.dirty)
  }

  status(): EditorStatus {
    return { dirty: this.isDirty(), composing: this.guard.isComposing, editable: this.editable }
  }

  /**
   * Adopt what was actually written. When the saved bytes are the ones we produced, only
   * the provenance is rebuilt and the DOM is left alone — the user may well be typing.
   * When they are not (a merge brought in the other writer's blocks), reload.
   */
  markSaved(savedSource: string): void {
    if (savedSource !== this.currentSource()) {
      this.load(savedSource)
      return
    }

    this.base = savedSource
    this.baseBlocks = scanBlocks(savedSource)

    let position = 0
    let index = 0
    for (const block of this.live) {
      const length = serializeElement(block.el).length
      block.from = index
      while (index < this.baseBlocks.length && (this.baseBlocks[index] as { start: number }).start < position + length) {
        index++
      }
      block.to = index
      block.dirty = false
      position += length
    }
    this.notify()
  }

  // --- formatting commands -------------------------------------------------

  /** Wrap the selection in a delimiter, in markdown terms rather than DOM terms. */
  wrapSelection(delimiter: string): void {
    const found = this.blockAtSelection()
    const selection = window.getSelection()
    if (!found || found.block.sealed || !selection || selection.rangeCount === 0) return

    const range = selection.getRangeAt(0)
    const element = found.block.el
    const start = markdownOffset(element, range.startContainer, range.startOffset)
    const end = markdownOffset(element, range.endContainer, range.endOffset)
    if (start === end) return

    const markdown = serializeElement(element)
    const wrapped = `${markdown.slice(0, start)}${delimiter}${markdown.slice(start, end)}${delimiter}${markdown.slice(end)}`

    this.replace(found.index, 1, [wrapped])
    this.caretTo(found.index, end + delimiter.length * 2)
  }

  focus(): void {
    this.container.focus()
    const first = this.live.find((block) => !block.sealed)
    if (first) placeCaret(first.el, serializeElement(first.el).length)
  }

  // --- events --------------------------------------------------------------

  private readonly onCompositionStart = (): void => {
    this.guard.begin()
    this.markDirtyAtSelection()
  }

  private readonly onCompositionEnd = (): void => {
    this.markDirtyAtSelection()
    // Recomputing after the composition ends, never during it, is the whole point of
    // keeping dirty at block granularity (ADR-0005).
    this.guard.end()
    this.notify()
  }

  private readonly onInput = (): void => {
    this.markDirtyAtSelection()
    this.notify()
  }

  private readonly onSelectionChange = (): void => {
    const found = this.blockAtSelection()
    const index = found?.index ?? -1
    if (index === this.activeIndex) return

    const left = this.activeIndex
    this.activeIndex = index
    // Re-parsing when the caret leaves a block is what turns typed markdown into
    // formatting. Doing it while the caret is still inside would fight the user, and
    // during composition it would break the composition outright.
    if (left >= 0 && left < this.live.length && (this.live[left] as LiveBlock).dirty) {
      this.guard.run(() => this.reparse(left))
    }
  }

  private readonly onClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') return

    const item = target.closest('li')
    const found = item === null ? null : this.blockContaining(item)
    if (!item || !found) return

    // The checkbox is syntax, not content: toggling rewrites the item's marker.
    const marker = item.dataset.o ?? ''
    item.dataset.o = target.checked ? marker.replace('[ ]', '[x]') : marker.replace(/\[[xX]\]/, '[ ]')
    found.block.dirty = true
    this.notify()
  }

  private readonly onBeforeInput = (event: InputEvent): void => {
    if (!this.editable) {
      event.preventDefault()
      return
    }
    // Never intervene while an IME is composing: the browser owns the DOM until it ends.
    if (this.guard.isComposing) return

    const found = this.blockAtSelection()
    if (!found) return

    if (found.block.sealed) {
      event.preventDefault()
      return
    }

    if (event.inputType === 'insertParagraph') {
      event.preventDefault()
      this.onEnter(found.index, found.block)
      return
    }

    if (event.inputType === 'deleteContentBackward' && this.atBlockStart(found.block)) {
      event.preventDefault()
      this.onBackspaceAtStart(found.index, found.block)
    }
  }

  // --- structural operations -----------------------------------------------

  private onEnter(index: number, block: LiveBlock): void {
    const markdown = serializeElement(block.el)
    const caret = this.caretOffset(block)

    if (block.kind === 'code') {
      this.insertText('\n')
      block.dirty = true
      this.notify()
      return
    }

    const { content, trailing } = splitTrailing(markdown)
    const at = Math.min(caret, content.length)

    if (block.kind === 'list') {
      this.splitList(index, content, trailing, at)
      return
    }

    // A paragraph or heading splits in two. Neither half carries a separator yet;
    // joinBlockTexts adds one when the patch is built.
    this.replace(index, 1, [content.slice(0, at), content.slice(at) + trailing])
    this.caretTo(index + 1, 0)
  }

  private splitList(index: number, content: string, trailing: string, at: number): void {
    const before = content.slice(0, at)
    const after = content.slice(at)
    const currentLine = before.slice(before.lastIndexOf('\n') + 1)
    const marker = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/.exec(currentLine)?.[1] ?? '- '

    // Enter on an empty item ends the list rather than adding another empty one.
    if (currentLine === marker.trimEnd() || currentLine.trim() === marker.trim()) {
      const kept = before.slice(0, Math.max(0, before.length - currentLine.length))
      this.replace(index, 1, [kept, '', after + trailing])
      this.caretTo(index + 1, 0)
      return
    }

    const inserted = `\n${marker}`
    this.replace(index, 1, [before + inserted + after + trailing])
    this.caretTo(index, at + inserted.length)
  }

  private onBackspaceAtStart(index: number, block: LiveBlock): void {
    const markdown = serializeElement(block.el)

    // Backspace on a heading's or an item's marker removes the marker, which is what the
    // marker looks like from the user's side: the block's shape, not its text.
    if (block.kind === 'heading') {
      const { content, trailing } = splitTrailing(markdown)
      const marker = /^\s{0,3}#{1,6}[ \t]*/.exec(content)?.[0] ?? ''
      this.replace(index, 1, [content.slice(marker.length) + trailing])
      this.caretTo(index, 0)
      return
    }

    if (block.kind === 'list') {
      this.unmarkCurrentItem(index, block, markdown)
      return
    }

    const previousIndex = index - 1
    const previous = this.live[previousIndex]
    if (!previous || previous.sealed) return

    const previousMarkdown = serializeElement(previous.el)
    const previousContent = splitTrailing(previousMarkdown).content
    const { content, trailing } = splitTrailing(markdown)

    this.replace(previousIndex, 2, [previousContent + content + trailing])
    this.caretTo(previousIndex, previousContent.length)
  }

  private unmarkCurrentItem(index: number, block: LiveBlock, markdown: string): void {
    const { content, trailing } = splitTrailing(markdown)
    const caret = Math.min(this.caretOffset(block), content.length)
    const lineStart = content.lastIndexOf('\n', Math.max(0, caret - 1)) + 1
    const lineEnd = content.indexOf('\n', lineStart) === -1 ? content.length : content.indexOf('\n', lineStart)

    const line = content.slice(lineStart, lineEnd)
    const marker = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/.exec(line)?.[0] ?? ''

    const before = content.slice(0, Math.max(0, lineStart - 1))
    const after = content.slice(Math.min(content.length, lineEnd + 1))

    this.replace(index, 1, [before, line.slice(marker.length), after + trailing])
    this.caretTo(before === '' ? index : index + 1, 0)
  }

  private insertText(text: string): void {
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0) return

    const range = selection.getRangeAt(0)
    range.deleteContents()
    const node = document.createTextNode(text)
    range.insertNode(node)
    range.setStartAfter(node)
    range.collapse(true)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  // --- block bookkeeping ---------------------------------------------------

  /**
   * Swap `count` live blocks for the blocks that `texts` scan into, marking every one of
   * them dirty.
   *
   * The replaced range's provenance moves onto the first new block, so the patch that
   * comes out covers exactly what was replaced. ADR-0005 suggests widening the dirty set
   * by one block either side after a structural edit; that is unnecessary here because
   * the range is explicit rather than inferred, and a wider patch would only make merges
   * conflict more often.
   */
  private replace(index: number, count: number, texts: string[]): void {
    const first = this.live[index]
    const last = this.live[index + count - 1]
    if (!first || !last) return

    const created = texts.flatMap((text) => this.makeBlocks(text))
    if (created.length === 0) created.push(this.emptyParagraph(''))

    created.forEach((block, position) => {
      block.dirty = true
      block.from = position === 0 ? first.from : last.to
      block.to = position === 0 ? last.to : last.to
    })

    for (const block of created) first.el.before(block.el)
    for (const block of this.live.slice(index, index + count)) block.el.remove()
    this.live.splice(index, count, ...created)

    this.activeIndex = -1
    this.notify()
  }

  private makeBlocks(text: string): LiveBlock[] {
    const blocks = scanBlocks(text)
    if (blocks.length === 0) return [this.emptyParagraph('')]
    if (blocks.length === 1 && (blocks[0] as { kind: BlockKind }).kind === 'blank') {
      return [this.emptyParagraph(text)]
    }

    return blocks.map((block) => ({
      el: toDom(renderBlock(block, text)) as HTMLElement,
      kind: block.kind,
      sealed: isSealed(block.kind),
      from: 0,
      to: 0,
      dirty: false,
    }))
  }

  /**
   * An empty paragraph has no markdown of its own — it contributes nothing to the file
   * until it holds text. The `<br>` is there so the browser gives it a caret position,
   * and it is marked as raw-empty so it never becomes a stray newline.
   */
  private emptyParagraph(trailing: string): LiveBlock {
    const node: RenderNode = {
      tag: 'p',
      className: 'block block-paragraph',
      close: trailing,
      children: [{ tag: 'br', raw: '' }],
    }
    return {
      el: toDom(node) as HTMLElement,
      kind: 'paragraph',
      sealed: false,
      from: 0,
      to: 0,
      dirty: false,
    }
  }

  private reparse(index: number): void {
    const block = this.live[index]
    if (!block || block.sealed) return
    this.replace(index, 1, [serializeElement(block.el)])
  }

  // --- selection helpers ---------------------------------------------------

  private blockContaining(node: Node): { block: LiveBlock; index: number } | null {
    for (const [index, block] of this.live.entries()) {
      if (block.el === node || block.el.contains(node)) return { block, index }
    }
    return null
  }

  private blockAtSelection(): { block: LiveBlock; index: number } | null {
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0) return null

    const node = selection.getRangeAt(0).startContainer
    if (!this.container.contains(node)) return null
    return this.blockContaining(node)
  }

  private caretOffset(block: LiveBlock): number {
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0) return 0
    const range = selection.getRangeAt(0)
    return markdownOffset(block.el, range.startContainer, range.startOffset)
  }

  private atBlockStart(block: LiveBlock): boolean {
    const selection = window.getSelection()
    if (!selection?.isCollapsed) return false
    return this.caretOffset(block) <= (block.el.dataset.o ?? '').length
  }

  private caretTo(index: number, offset: number): void {
    const block = this.live[index]
    if (!block) return
    this.container.focus()
    placeCaret(block.el, offset)
    this.activeIndex = index
  }

  private markDirtyAtSelection(): void {
    const found = this.blockAtSelection()
    if (found && !found.block.sealed) found.block.dirty = true
  }

  private notify(): void {
    const status = this.status()
    for (const listener of this.listeners) listener(status)
  }
}
