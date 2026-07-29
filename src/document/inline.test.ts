import { describe, expect, it } from 'vitest'
import { parseInline, serializeInline } from './inline'

const roundTrip = (markdown: string): string => serializeInline(parseInline(markdown))

describe('parseInline', () => {
  it('returns a single text node when there is no markup', () => {
    expect(parseInline('一段普通的中文。')).toEqual([{ type: 'text', text: '一段普通的中文。' }])
  })

  it('keeps the exact delimiters it saw, not a normalised form', () => {
    // *斜體* and _斜體_ mean the same thing; the bytes do not. See docs/editor-design.md.
    expect(parseInline('_斜體_')).toEqual([
      { type: 'emphasis', open: '_', close: '_', children: [{ type: 'text', text: '斜體' }] },
    ])
    expect(parseInline('*斜體*')).toEqual([
      { type: 'emphasis', open: '*', close: '*', children: [{ type: 'text', text: '斜體' }] },
    ])
  })

  it('parses code spans without looking inside them', () => {
    expect(parseInline('`**not bold**`')).toEqual([
      { type: 'code', open: '`', close: '`', text: '**not bold**' },
    ])
  })

  it('parses links, keeping the destination as written', () => {
    expect(parseInline('見 [說明](https://example.com/a_b)')).toEqual([
      { type: 'text', text: '見 ' },
      {
        type: 'link',
        open: '[',
        close: '](https://example.com/a_b)',
        href: 'https://example.com/a_b',
        children: [{ type: 'text', text: '說明' }],
      },
    ])
  })

  it('treats a wikilink as one opaque unit', () => {
    // marten does not resolve wikilinks; it must not mangle them either (ADR-0001).
    expect(parseInline('見 [[另一篇筆記|別名]]')).toEqual([
      { type: 'text', text: '見 ' },
      { type: 'wikilink', open: '[[另一篇筆記|別名]]', close: '', target: '另一篇筆記', label: '別名' },
    ])
  })

  it('leaves an unmatched delimiter as literal text', () => {
    expect(parseInline('2 * 3 * 4 = 24')).toEqual([{ type: 'text', text: '2 * 3 * 4 = 24' }])
    expect(parseInline('未閉合的 **粗體')).toEqual([{ type: 'text', text: '未閉合的 **粗體' }])
  })
})

describe('serializeInline round-trips', () => {
  const CASES: Record<string, string> = {
    plain: '一段普通的中文。',
    'asterisk emphasis': '這是 *斜體* 文字。',
    'underscore emphasis': '這是 _斜體_ 文字。',
    strong: '這是 **粗體** 文字。',
    'strong inside text': '前**中**後',
    strikethrough: '這是 ~~刪除線~~ 文字。',
    'code span': '用 `npm run test` 執行。',
    'code span with backticks': '``含有 ` 的程式碼``',
    'inline link': '見 [說明](https://example.com)',
    'link with title': '見 [說明](https://example.com "標題")',
    image: '![替代文字](image.png)',
    wikilink: '見 [[另一篇筆記]]',
    'wikilink with alias': '見 [[另一篇筆記|別名]]',
    'embedded wikilink': '![[圖片.png]]',
    'nested strong in emphasis': '*斜體裡的 **粗體** 文字*',
    'literal asterisks': '2 * 3 * 4 = 24',
    'unmatched strong': '未閉合的 **粗體',
    'escaped asterisk': '\\*不是斜體\\*',
    'trailing hard break': '一行結束  \n下一行',
    'html entity': '&amp; 不該被解讀',
    'raw html span': '這裡有 <br> 標籤',
    empty: '',
  }

  it.for(Object.entries(CASES))('%s', ([, markdown]) => {
    expect(roundTrip(markdown)).toBe(markdown)
  })
})
