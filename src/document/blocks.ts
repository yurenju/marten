/**
 * Block 是 source 字串的一段連續區間。
 *
 * 最重要的不變式：**blocks 必須完整鋪滿 source，中間不能有洞**。
 * 第一個 block 從 0 開始，最後一個到 source.length 結束，且每個 block 的 end
 * 等於下一個的 start。段落之間的空行屬於前一個 block。
 *
 * 這條不變式的理由見 docs/editor-design.md：markdown parser 回報的節點位置不涵蓋
 * block 之間的空白，若直接把節點區間接起來，段落間隔會被吃掉——而且是每次存檔都發生。
 */
export type Block = {
  readonly start: number
  readonly end: number
  readonly dirty: boolean
}

const BLANK_LINES = /\n(?:[ \t]*\n)+/g

/**
 * 把 source 切成完整鋪滿它的 blocks。
 *
 * 目前以空行為界，是暫時的實作——之後會換成 markdown parser 的節點邊界。
 * 換掉的時候，blocks.test.ts 裡的不變式測試必須繼續通過。
 */
export function splitBlocks(source: string): Block[] {
  if (source === '') return []

  const blocks: Block[] = []
  let pos = 0

  BLANK_LINES.lastIndex = 0
  for (let m = BLANK_LINES.exec(source); m !== null; m = BLANK_LINES.exec(source)) {
    const end = m.index + m[0].length
    blocks.push({ start: pos, end, dirty: false })
    pos = end
  }

  if (pos < source.length) blocks.push({ start: pos, end: source.length, dirty: false })

  return blocks
}

/**
 * 把 blocks 接回一個字串。乾淨的 block 直接從 source 剪貼，因此位元組必然相同；
 * 只有 dirty 的 block 才由 render 產生新內容。
 */
export function joinBlocks(
  blocks: readonly Block[],
  source: string,
  render: (block: Block, index: number) => string,
): string {
  return blocks.map((b, i) => (b.dirty ? render(b, i) : source.slice(b.start, b.end))).join('')
}

/** blocks 是否完整鋪滿 source，中間沒有洞也沒有重疊。 */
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
