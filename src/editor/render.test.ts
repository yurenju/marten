import { describe, expect, it } from 'vitest'
import { scanBlocks } from '../document/parse'
import { joinBlockTexts, renderBlock, serializeNode, splitTrailing } from './render'

/**
 * A note of the kind marten actually holds: Chinese prose, an Obsidian wikilink, a task
 * list, a table, frontmatter. Byte fidelity has to hold for multi-byte characters, so an
 * English fixture would test the wrong thing.
 */
const NOTE = [
  '---',
  'tags: [讀書, 2026]',
  '---',
  '',
  '# 一本書的筆記',
  '',
  '作者在 *第三章* 提到 **兩個重點**，跟 [[另一篇筆記|之前那篇]] 講的一樣。',
  '參見 [原文](https://example.com/a_b "出處")。',
  '',
  '## 待辦',
  '',
  '- [ ] 讀第四章',
  '- [x] 做筆記',
  '  - 補上引文',
  '',
  '1. 第一步',
  '2. 第二步',
  '',
  '> 引用一段話。',
  '> 第二行。',
  '',
  '| 章節 | 進度 |',
  '| --- | --- |',
  '| 第三章 | 完成 |',
  '',
  '```js',
  'const a = 1',
  '',
  'const b = 2',
  '```',
  '',
  '---',
  '',
  '結尾段落，帶著 `inline code` 與 ~~刪除線~~。',
  '',
].join('\n')

const roundTrip = (source: string): string =>
  scanBlocks(source)
    .map((block) => serializeNode(renderBlock(block, source)))
    .join('')

describe('splitTrailing', () => {
  it('separates the blank-line run that follows a block', () => {
    expect(splitTrailing('段落。\n\n\n')).toEqual({ content: '段落。', trailing: '\n\n\n' })
  })

  it('leaves a block with no trailing newline alone', () => {
    expect(splitTrailing('段落。')).toEqual({ content: '段落。', trailing: '' })
  })

  it('keeps a trailing hard break with the content', () => {
    expect(splitTrailing('一行  \n下一行')).toEqual({ content: '一行  \n下一行', trailing: '' })
  })
})

describe('joinBlockTexts', () => {
  it('leaves an untouched separator exactly as it was', () => {
    expect(joinBlockTexts(['第一段。\n\n\n', '第二段。\n'], false)).toBe('第一段。\n\n\n第二段。\n')
  })

  it('gives a freshly split block the blank line it does not have yet', () => {
    // Enter splits one paragraph into two halves with no separator between them; without
    // this they read back as a single paragraph.
    expect(joinBlockTexts(['第一', '段。\n\n'], false)).toBe('第一\n\n段。\n\n')
  })

  it('pads a single newline up to a blank line', () => {
    expect(joinBlockTexts(['第一段。\n', 'X'], false)).toBe('第一段。\n\nX')
  })

  it('leaves no trailing blank line at the end of the file', () => {
    expect(joinBlockTexts(['最後一段。'], false)).toBe('最後一段。')
  })

  it('does end with a blank line when something follows the run', () => {
    expect(joinBlockTexts(['最後一段。'], true)).toBe('最後一段。\n\n')
  })

  it('drops an empty block instead of emitting a stray blank line', () => {
    expect(joinBlockTexts(['第一段。\n\n', '', '第三段。\n'], false)).toBe('第一段。\n\n第三段。\n')
  })
})

describe('renderBlock', () => {
  // This is the property the whole editor stands on. If it ever fails, saving a note
  // corrupts the blocks the user rendered but never touched.
  it('round-trips every block of a real note byte for byte', () => {
    expect(roundTrip(NOTE)).toBe(NOTE)
  })

  it.for(
    Object.entries({
      'heading with no blank line after': '# 標題\n段落。\n',
      'paragraph with no trailing newline': '就這一段。',
      'unterminated fence': '```\n沒有收尾\n',
      'empty fenced block': '```\n```\n',
      'nested list': '- 一\n  - 一之一\n    - 更深\n',
      'ordered list with parenthesis markers': '1) 一\n2) 二\n',
      'tab-indented list': '- 一\n\t- 一之一\n',
      'hard break inside a paragraph': '第一行  \n第二行\n',
      'escaped markup': '\\*不是斜體\\* 和 \\_也不是\\_\n',
      'literal asterisks': '2 * 3 * 4 = 24\n',
      'setext heading': '標題\n===\n\n段落。\n',
      'indented code': '    程式碼\n    第二行\n',
      'raw html': '<div class="x">\n  內容\n</div>\n',
      'consecutive blank lines': '第一段。\n\n\n\n第二段。\n',
      'no frontmatter, just a rule': '---\n\n段落。\n',
      'crlf line endings': '第一段。\r\n\r\n第二段。\r\n',
    }),
  )('round-trips: %s', ([, source]) => {
    expect(roundTrip(source)).toBe(source)
  })

  it('renders a table as a table, and still seals it', () => {
    const source = '| 章節 | 進度 |\n| --- | --- |\n| 第三章 | 完成 |\n'
    const node = renderBlock(scanBlocks(source)[0]!, source)

    expect(node.atomic).toBe(true)
    expect(serializeNode(node)).toBe(source)
    // Sealed is about writability, not comprehension — the table is fully rendered.
    expect(JSON.stringify(node.children)).toContain('第三章')
  })

  it('does not inject raw HTML, it shows it', () => {
    const source = '<script>alert(1)</script>\n'
    const node = renderBlock(scanBlocks(source)[0]!, source)
    expect(node.children?.[0]?.tag).toBe('pre')
  })

  it('keeps a task list marker in the syntax, not in the text', () => {
    const source = '- [x] 做筆記\n'
    const node = renderBlock(scanBlocks(source)[0]!, source)
    const item = node.children?.[0]

    expect(item?.open).toBe('- [x] ')
    expect(serializeNode(node)).toBe(source)
  })
})
