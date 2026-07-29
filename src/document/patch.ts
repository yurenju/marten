import { blockText, scanBlocks } from './parse'

/**
 * A replacement of the base blocks `[from, to)` with `text`.
 *
 * This is how the editor reports what it changed, and — because the editor tracks dirty
 * at block granularity (ADR-0005) — it is also, verbatim, our side of a three-way merge.
 * ADR-0003 leans on that: marten never has to guess its own diff.
 *
 * `from === to` is an insertion before block `from`. `text === ''` is a deletion.
 */
export type Patch = {
  readonly from: number
  readonly to: number
  readonly text: string
}

/**
 * Rebuild the source with the patches applied, slicing every untouched block straight
 * out of `source`.
 *
 * Untouched bytes are therefore unchanged by construction, not by care — including the
 * blank lines between blocks, which belong to the preceding block and so ride along with
 * it (see docs/editor-design.md for the bug this shape exists to prevent).
 */
export function applyPatches(source: string, patches: readonly Patch[]): string {
  if (patches.length === 0) return source

  const blocks = scanBlocks(source)
  const sorted = [...patches].sort((a, b) => a.from - b.from || a.to - b.to)

  for (let n = 1; n < sorted.length; n++) {
    const previous = sorted[n - 1] as Patch
    const current = sorted[n] as Patch
    if (previous.to > current.from) {
      throw new Error(
        `patches overlap: [${previous.from}, ${previous.to}) and [${current.from}, ${current.to})`,
      )
    }
  }

  let out = ''
  let i = 0
  for (const patch of sorted) {
    while (i < patch.from) {
      out += blockText(source, blocks[i] as { start: number; end: number })
      i++
    }
    out += patch.text
    i = Math.max(i, patch.to)
  }
  while (i < blocks.length) {
    out += blockText(source, blocks[i] as { start: number; end: number })
    i++
  }
  return out
}
