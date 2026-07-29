/**
 * The composition guard (ADR-0005).
 *
 * **Nothing may write to the editor's DOM while an IME composition is open.** This is not
 * a rule about decorations; it is a rule about the DOM. On iOS Safari, replacing the node
 * a composition is happening in makes the browser abandon that composition without firing
 * `compositionend`, commit the half-formed Zhuyin as literal text, and open a new one —
 * every keystroke, until the paragraph is full of 注音符號. The spike measured 30 aborted
 * compositions and 0 successful ones.
 *
 * So the guard is a single global gate every DOM write passes through, rather than a
 * check inside whichever function seemed risky. Anything that would redraw — a save
 * status, a merge result, a scroll-to-caret — queues until the composition ends.
 *
 * Two details the spike paid for:
 *
 * - The state comes from `compositionstart` / `compositionend`, never from `inputType`.
 *   iOS emits `insertFromComposition` *before* `compositionend`, while `composing` is
 *   still true; keying off inputType misses it and reintroduces the bug exactly.
 * - A composition can simply never end — switching apps mid-composition is routine on a
 *   phone. Without a release the gate would be shut forever, so it opens on a timeout and
 *   whenever the page is hidden.
 */
const STUCK_COMPOSITION_MS = 10_000

export class CompositionGuard {
  private composing = false
  private queue: (() => void)[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly onVisibility = (): void => {
    if (document.visibilityState === 'hidden') this.end()
  }

  constructor(private readonly onChange?: (composing: boolean) => void) {
    document.addEventListener('visibilitychange', this.onVisibility)
  }

  get isComposing(): boolean {
    return this.composing
  }

  begin(): void {
    this.composing = true
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.end(), STUCK_COMPOSITION_MS)
    this.onChange?.(true)
  }

  end(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    if (!this.composing) return

    this.composing = false
    const pending = this.queue
    this.queue = []
    for (const task of pending) task()
    this.onChange?.(false)
  }

  /** Run now, or as soon as the composition ends. */
  run(task: () => void): void {
    if (this.composing) this.queue.push(task)
    else task()
  }

  destroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibility)
    if (this.timer !== null) clearTimeout(this.timer)
    this.queue = []
  }
}
