import { describe, expect, it } from 'vitest'
import { deriveFileName, sanitizeFileName, uniquePath } from './filename'

describe('sanitizeFileName', () => {
  it('leaves a good Chinese name alone', () => {
    expect(sanitizeFileName('讀書筆記 2026')).toBe('讀書筆記 2026')
  })

  it("strips Obsidian's forbidden characters", () => {
    // The Library syncs to a macOS filesystem and is opened by Obsidian, so its
    // forbidden set is the binding one (docs/drive-api.md).
    expect(sanitizeFileName('a*b"c\\d/e<f>g:h|i?j')).toBe('abcdefghij')
  })

  it('strips control characters', () => {
    expect(sanitizeFileName('前\u0001中\u0007後')).toBe('前中後')
  })

  it('trims trailing dots and spaces, which Windows and syncing clients choke on', () => {
    expect(sanitizeFileName('筆記...  ')).toBe('筆記')
  })

  it('does not let a name start with a dot, which would hide the note', () => {
    expect(sanitizeFileName('.obsidian')).toBe('obsidian')
  })

  it('normalises to NFC so the same name is the same bytes', () => {
    const decomposed = 'A\u0301' // A + combining acute
    expect(sanitizeFileName(decomposed)).toBe('\u00C1')
  })

  it('caps the length without splitting a character in half', () => {
    const name = sanitizeFileName('中'.repeat(200))
    expect(name.length).toBeLessThanOrEqual(120)
    expect(name).toBe('中'.repeat(120))
  })

  it('returns an empty string when nothing usable is left', () => {
    expect(sanitizeFileName('///')).toBe('')
  })
})

describe('deriveFileName', () => {
  // ADR-0002: path is the only search mechanism in v1, so `untitled-3.md` is the same as
  // not existing. The default name has to come from the content.
  it('takes the first heading', () => {
    expect(deriveFileName('# 今天的會議記錄\n\n內文。\n')).toBe('今天的會議記錄')
  })

  it('takes the first line when there is no heading', () => {
    expect(deriveFileName('晚餐要買的東西\n\n- 蔥\n')).toBe('晚餐要買的東西')
  })

  it('skips frontmatter', () => {
    expect(deriveFileName('---\ntags: [a]\n---\n\n# 真正的標題\n')).toBe('真正的標題')
  })

  it('strips inline markup so the name is what the user sees', () => {
    expect(deriveFileName('## **重點**與 `程式碼`\n')).toBe('重點與 程式碼')
  })

  it('takes a wikilink label rather than its target', () => {
    expect(deriveFileName('關於 [[專案 A|那個專案]]\n')).toBe('關於 那個專案')
  })

  it('truncates a long first line at a sensible length', () => {
    expect((deriveFileName('中'.repeat(200)) ?? '').length).toBeLessThanOrEqual(60)
  })

  it('returns null when there is nothing to derive from', () => {
    expect(deriveFileName('')).toBe(null)
    expect(deriveFileName('\n\n   \n')).toBe(null)
    expect(deriveFileName('***\n')).toBe(null)
  })
})

describe('uniquePath', () => {
  it('returns the path unchanged when it is free', () => {
    expect(uniquePath('筆記/新的.md', new Set())).toBe('筆記/新的.md')
  })

  it('adds a numeric suffix before the extension', () => {
    const taken = new Set(['筆記/新的.md'])
    expect(uniquePath('筆記/新的.md', taken)).toBe('筆記/新的 2.md')
  })

  it('keeps counting until it finds a free name', () => {
    const taken = new Set(['a.md', 'a 2.md', 'a 3.md'])
    expect(uniquePath('a.md', taken)).toBe('a 4.md')
  })
})
