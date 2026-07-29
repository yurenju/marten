import { blockText, scanBlocks } from './parse'
import { applyPatches, type Patch } from './patch'

/**
 * Why the merge refused. Both reasons end the same way — a conflict copy (ADR-0003) —
 * but they are worth telling apart when reading logs.
 *
 * `overlapping-edit`: both sides touched the same block.
 * `ambiguous-alignment`: a block we edited is not unique in the base, so lining the two
 * versions up is a guess. These notes are full of identical `---` separators, and a
 * wrong alignment yields a merge that looks plausible and is silently wrong.
 */
export type MergeFailure = 'overlapping-edit' | 'ambiguous-alignment'

export type MergeResult = { readonly ok: true; readonly source: string } | { readonly ok: false; readonly reason: MergeFailure }

/**
 * Conservative block-level three-way merge (ADR-0003).
 *
 * Merges only when our dirty blocks and their changed blocks are disjoint and the
 * alignment is unambiguous. Anything else is refused, and the caller writes a conflict
 * copy rather than risking a silent wrong merge.
 */
export function mergeBlocks(base: string, ours: readonly Patch[], theirs: string): MergeResult {
  const baseTexts = scanBlocks(base).map((b) => blockText(base, b))
  const theirTexts = scanBlocks(theirs).map((b) => blockText(theirs, b))

  const occurrences = new Map<string, number>()
  for (const text of baseTexts) occurrences.set(text, (occurrences.get(text) ?? 0) + 1)

  for (const patch of ours) {
    for (let i = patch.from; i < patch.to; i++) {
      if ((occurrences.get(baseTexts[i] ?? '') ?? 0) > 1) {
        return { ok: false, reason: 'ambiguous-alignment' }
      }
    }
  }

  const theirPatches = diffToPatches(baseTexts, theirTexts)

  for (const ourPatch of ours) {
    for (const theirPatch of theirPatches) {
      if (ourPatch.from < theirPatch.to && theirPatch.from < ourPatch.to) {
        return { ok: false, reason: 'overlapping-edit' }
      }
    }
  }

  return { ok: true, source: applyPatches(base, [...ours, ...theirPatches]) }
}

/**
 * Express `theirs` as patches over `base`, so that both sides of the merge speak the
 * same language and the merge itself is just `applyPatches`.
 */
function diffToPatches(baseTexts: readonly string[], theirTexts: readonly string[]): Patch[] {
  const patches: Patch[] = []
  let i = 0
  let j = 0

  for (const [mi, mj] of longestCommonSubsequence(baseTexts, theirTexts)) {
    if (i < mi || j < mj) {
      patches.push({ from: i, to: mi, text: theirTexts.slice(j, mj).join('') })
    }
    i = mi + 1
    j = mj + 1
  }
  if (i < baseTexts.length || j < theirTexts.length) {
    patches.push({ from: i, to: baseTexts.length, text: theirTexts.slice(j).join('') })
  }
  return patches
}

/** Matched index pairs, in order. Blocks are compared by their exact text. */
function longestCommonSubsequence(a: readonly string[], b: readonly string[]): [number, number][] {
  const lengths: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))

  for (let i = a.length - 1; i >= 0; i--) {
    const row = lengths[i] as number[]
    const nextRow = lengths[i + 1] as number[]
    for (let j = b.length - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? (nextRow[j + 1] as number) + 1 : Math.max(nextRow[j] as number, row[j + 1] as number)
    }
  }

  const pairs: [number, number][] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      pairs.push([i, j])
      i++
      j++
    } else if ((lengths[i + 1] as number[])[j]! >= (lengths[i] as number[])[j + 1]!) {
      i++
    } else {
      j++
    }
  }
  return pairs
}
