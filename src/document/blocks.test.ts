import { describe, expect, it } from 'vitest'
import { joinBlocks, splitBlocks, tilesCompletely } from './blocks'

const never = (): string => {
  throw new Error('render must not be called — no block is dirty')
}

// CJK content is deliberate: marten's corpus is Chinese, and byte-level fidelity
// has to hold for multi-byte characters too.
const SOURCES: Record<string, string> = {
  empty: '',
  'single paragraph': '只有一段。',
  'no trailing newline': '第一段。\n\n第二段。',
  'trailing newline': '第一段。\n\n第二段。\n',
  'consecutive blank lines': '第一段。\n\n\n\n第二段。\n',
  'blank line with spaces': '第一段。\n   \n第二段。\n',
  'newlines only': '\n\n\n',
  'mixed markdown': [
    '# 標題',
    '',
    '一段中文，裡面有 `inline code` 和 **粗體**。',
    '',
    '| Block | v1 |',
    '| --- | --- |',
    '| 段落 | editable |',
    '| 表格 | sealed |',
    '',
    '結尾段落。',
    '',
  ].join('\n'),
}

describe('splitBlocks', () => {
  it.for(Object.entries(SOURCES))('tiles the source completely: %s', ([, source]) => {
    expect(tilesCompletely(splitBlocks(source), source)).toBe(true)
  })

  it.for(Object.entries(SOURCES))('round-trips identically when nothing is dirty: %s', ([, source]) => {
    expect(joinBlocks(splitBlocks(source), source, never)).toBe(source)
  })
})

describe('joinBlocks', () => {
  // Regression test for the bug recorded in docs/editor-design.md.
  // A naive implementation concatenates markdown node ranges, which do not cover the
  // blank lines between paragraphs — so every save swallows the separators.
  it('leaves every other byte untouched when one middle block is edited', () => {
    const source = '第一段。\n\n\n第二段。\n\n第三段。\n'
    const blocks = splitBlocks(source)
    expect(blocks).toHaveLength(3)

    const edited = blocks.map((b, i) => (i === 1 ? { ...b, dirty: true } : b))
    const result = joinBlocks(edited, source, () => '改過的第二段。\n\n')

    expect(result).toBe('第一段。\n\n\n改過的第二段。\n\n第三段。\n')
  })

  it('preserves blank-line counts around an edited block', () => {
    const source = 'A\n\n\n\nB\n\n\n\nC'
    const blocks = splitBlocks(source)
    const edited = blocks.map((b, i) => (i === 1 ? { ...b, dirty: true } : b))
    const result = joinBlocks(edited, source, () => 'B2\n\n\n\n')

    // Three blank lines on each side; editing B must not touch them.
    expect(result).toBe('A\n\n\n\nB2\n\n\n\nC')
  })
})

describe('tilesCompletely', () => {
  it('detects a hole between blocks', () => {
    const holed = [
      { start: 0, end: 2, dirty: false },
      { start: 3, end: 6, dirty: false },
    ]
    expect(tilesCompletely(holed, 'abcdef')).toBe(false)
  })

  it('detects blocks that stop short of the end', () => {
    expect(tilesCompletely([{ start: 0, end: 3, dirty: false }], 'abcdef')).toBe(false)
  })
})
