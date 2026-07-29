import { scanBlocks } from './parse'

/**
 * A Block is a contiguous range of the source string.
 *
 * The critical invariant: **blocks must tile the source completely, with no holes**.
 * The first block starts at 0, the last ends at source.length, and every block's `end`
 * equals the next block's `start`. Blank lines between paragraphs belong to the
 * preceding block.
 *
 * Why this matters (see docs/editor-design.md): markdown parsers report node positions
 * that do NOT cover the whitespace between blocks. Concatenating node ranges directly
 * swallows the paragraph separators — on every single save, not just for edited blocks.
 */
export type Block = {
  readonly start: number
  readonly end: number
  readonly dirty: boolean
}

/**
 * Split a source string into blocks that tile it completely.
 *
 * The markdown-aware scanner lives in parse.ts, which also classifies each block; this
 * is the view of it that only cares about the ranges and the tiling invariant.
 */
export function splitBlocks(source: string): Block[] {
  return scanBlocks(source)
}

/**
 * Reassemble blocks into a string. Clean blocks are sliced straight out of the source,
 * so their bytes are necessarily unchanged; only dirty blocks go through `render`.
 */
export function joinBlocks(
  blocks: readonly Block[],
  source: string,
  render: (block: Block, index: number) => string,
): string {
  return blocks.map((b, i) => (b.dirty ? render(b, i) : source.slice(b.start, b.end))).join('')
}

/** Whether the blocks tile the source completely, with no holes and no overlaps. */
export function tilesCompletely(blocks: readonly Block[], source: string): boolean {
  if (blocks.length === 0) return source === ''

  const first = blocks[0]!
  const last = blocks[blocks.length - 1]!
  if (first.start !== 0 || last.end !== source.length) return false

  for (let i = 0; i < blocks.length - 1; i++) {
    if (blocks[i]!.end !== blocks[i + 1]!.start) return false
  }
  return true
}
