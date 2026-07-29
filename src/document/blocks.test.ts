import { describe, expect, it } from 'vitest'
import { joinBlocks, splitBlocks, tilesCompletely } from './blocks'

const never = (): string => {
  throw new Error('render 不該被呼叫——沒有 block 是 dirty 的')
}

const SOURCES: Record<string, string> = {
  空字串: '',
  單一段落: '只有一段。',
  無結尾換行: '第一段。\n\n第二段。',
  有結尾換行: '第一段。\n\n第二段。\n',
  連續空行: '第一段。\n\n\n\n第二段。\n',
  空行含空白: '第一段。\n   \n第二段。\n',
  只有換行: '\n\n\n',
  中文與表格: [
    '# 標題',
    '',
    '一段中文，裡面有 `inline code` 和 **粗體**。',
    '',
    '| Block | v1 |',
    '| --- | --- |',
    '| 段落 | 可編輯 |',
    '| 表格 | Sealed |',
    '',
    '結尾段落。',
    '',
  ].join('\n'),
}

describe('splitBlocks', () => {
  it.for(Object.entries(SOURCES))('完整鋪滿 source：%s', ([, source]) => {
    expect(tilesCompletely(splitBlocks(source), source)).toBe(true)
  })

  it.for(Object.entries(SOURCES))('沒有 dirty 時 round-trip 是恆等的：%s', ([, source]) => {
    expect(joinBlocks(splitBlocks(source), source, never)).toBe(source)
  })
})

describe('joinBlocks', () => {
  // 這是 docs/editor-design.md 記錄的那個 bug 的回歸測試。
  // 天真的實作會用 markdown 節點的區間直接接起來，而節點區間不涵蓋段落之間的空行，
  // 於是每次存檔都把間隔吃掉。
  it('只改中間一段時，其餘位元組完全不變', () => {
    const source = '第一段。\n\n\n第二段。\n\n第三段。\n'
    const blocks = splitBlocks(source)
    expect(blocks).toHaveLength(3)

    const edited = blocks.map((b, i) => (i === 1 ? { ...b, dirty: true } : b))
    const result = joinBlocks(edited, source, () => '改過的第二段。\n\n')

    expect(result).toBe('第一段。\n\n\n改過的第二段。\n\n第三段。\n')
  })

  it('第一段與第三段之間的空行數量不受中間段落編輯影響', () => {
    const source = 'A\n\n\n\nB\n\n\n\nC'
    const blocks = splitBlocks(source)
    const edited = blocks.map((b, i) => (i === 1 ? { ...b, dirty: true } : b))
    const result = joinBlocks(edited, source, () => 'B2\n\n\n\n')

    // A 之後與 C 之前的空行都是三個 \n（共四個換行字元），編輯 B 不該動到它們。
    expect(result).toBe('A\n\n\n\nB2\n\n\n\nC')
  })
})

describe('tilesCompletely', () => {
  it('偵測到中間的洞', () => {
    const source = 'abcdef'
    const holed = [
      { start: 0, end: 2, dirty: false },
      { start: 3, end: 6, dirty: false },
    ]
    expect(tilesCompletely(holed, source)).toBe(false)
  })

  it('偵測到沒蓋到結尾', () => {
    expect(tilesCompletely([{ start: 0, end: 3, dirty: false }], 'abcdef')).toBe(false)
  })
})
