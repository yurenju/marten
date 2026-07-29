import { describe, expect, it } from 'vitest'
import { tilesCompletely } from './blocks'
import { isSealed, scanBlocks } from './parse'

/** The block kinds a source scans into, in order — the compact shape used by most cases. */
const kinds = (source: string): string[] => scanBlocks(source).map((b) => b.kind)

/** The literal text of every block, which must concatenate back to the source. */
const texts = (source: string): string[] =>
  scanBlocks(source).map((b) => source.slice(b.start, b.end))

describe('scanBlocks', () => {
  it('classifies an ATX heading as its own block even without a blank line after it', () => {
    expect(kinds('# 標題\n段落。\n')).toEqual(['heading', 'paragraph'])
    expect(texts('# 標題\n段落。\n')).toEqual(['# 標題\n', '段落。\n'])
  })

  it('keeps blank lines with the preceding block', () => {
    expect(texts('第一段。\n\n\n第二段。\n')).toEqual(['第一段。\n\n\n', '第二段。\n'])
  })

  it('gives leading blank lines to the first block', () => {
    expect(texts('\n\n第一段。\n')).toEqual(['\n\n第一段。\n'])
  })

  it('treats an all-blank source as one blank block', () => {
    expect(kinds('\n\n\n')).toEqual(['blank'])
  })

  it('returns no blocks for an empty source', () => {
    expect(scanBlocks('')).toEqual([])
  })

  it('keeps a fenced code block whole, blank lines and all', () => {
    const source = '```js\nconst a = 1\n\nconst b = 2\n```\n\n段落。\n'
    expect(kinds(source)).toEqual(['code', 'paragraph'])
    expect(texts(source)[0]).toBe('```js\nconst a = 1\n\nconst b = 2\n```\n\n')
  })

  it('closes an unterminated fence at the end of the source', () => {
    expect(kinds('```\nno closing fence\n')).toEqual(['code'])
  })

  it('recognises frontmatter only at the very start', () => {
    expect(kinds('---\ntitle: 筆記\n---\n\n段落。\n')).toEqual(['frontmatter', 'paragraph'])
    // The same fence further down is a thematic break, not frontmatter.
    expect(kinds('段落。\n\n---\n\n第二段。\n')).toEqual([
      'paragraph',
      'thematicBreak',
      'paragraph',
    ])
  })

  it('does not read a note that opens with a rule as frontmatter', () => {
    // Without this, everything up to the next `---` would be sealed as frontmatter, and
    // these notes are full of `---` separators.
    expect(kinds('---\n\n第一段。\n\n---\n\n第二段。\n')).toEqual([
      'thematicBreak',
      'paragraph',
      'thematicBreak',
      'paragraph',
    ])
  })

  it('reads a dashed line right after a paragraph as a setext heading, not a thematic break', () => {
    expect(kinds('標題\n---\n\n段落。\n')).toEqual(['setextHeading', 'paragraph'])
  })

  it('recognises tables and keeps them sealed', () => {
    const source = '| Block | v1 |\n| --- | --- |\n| 段落 | editable |\n\n結尾。\n'
    expect(kinds(source)).toEqual(['table', 'paragraph'])
    expect(isSealed('table')).toBe(true)
  })

  it('recognises a flat list, including nested items', () => {
    expect(kinds('- 一\n- 二\n  - 二之一\n')).toEqual(['list'])
    expect(kinds('1. 一\n2. 二\n')).toEqual(['list'])
  })

  it('seals a list whose items wrap onto continuation lines', () => {
    // A wrapped item cannot be re-serialised from the DOM without inventing a wrap point.
    expect(kinds('- 一個很長的項目\n  接續的一行\n')).toEqual(['sealedList'])
  })

  it('seals blockquotes, HTML and indented code in v1', () => {
    expect(kinds('> 引用\n> 第二行\n')).toEqual(['blockquote'])
    expect(kinds('<div>\n  raw\n</div>\n')).toEqual(['html'])
    expect(kinds('    indented code\n')).toEqual(['indentedCode'])
  })

  it('marks every editable kind as not sealed', () => {
    for (const kind of ['paragraph', 'heading', 'list', 'code'] as const) {
      expect(isSealed(kind)).toBe(false)
    }
  })
})

// The tiling invariant is what stops every save from corrupting the file. It has to hold
// for every source, not just the tidy ones.
describe('scanBlocks tiling invariant', () => {
  const SOURCES: Record<string, string> = {
    empty: '',
    blank: '\n\n\n',
    'no trailing newline': '第一段。\n\n第二段。',
    'leading blanks': '\n\n# 標題\n',
    'blank line of spaces': '第一段。\n   \n第二段。\n',
    'unterminated fence': '```\nstill open',
    'frontmatter only': '---\ntitle: 筆記\n---\n',
    'table then heading': '| a | b |\n| - | - |\n| 甲 | 乙 |\n# 標題\n',
    'everything at once': [
      '---',
      'title: 全部',
      '---',
      '',
      '# 標題',
      '段落緊接標題。',
      '',
      '- 清單一',
      '- 清單二',
      '',
      '> 引用',
      '',
      '```sh',
      'echo 你好',
      '```',
      '',
      '| a | b |',
      '| - | - |',
      '| 甲 | 乙 |',
      '',
      '---',
      '',
      '結尾段落。',
      '',
    ].join('\n'),
  }

  it.for(Object.entries(SOURCES))('tiles the source: %s', ([, source]) => {
    expect(tilesCompletely(scanBlocks(source), source)).toBe(true)
  })

  it.for(Object.entries(SOURCES))('concatenates back byte for byte: %s', ([, source]) => {
    expect(texts(source).join('')).toBe(source)
  })
})
