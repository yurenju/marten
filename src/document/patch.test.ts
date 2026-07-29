import { describe, expect, it } from 'vitest'
import { applyPatches, type Patch } from './patch'

const SOURCE = '第一段。\n\n第二段。\n\n第三段。\n'

describe('applyPatches', () => {
  it('returns the source unchanged when nothing is dirty', () => {
    expect(applyPatches(SOURCE, [])).toBe(SOURCE)
  })

  it('replaces one block and leaves every other byte alone', () => {
    const patches: Patch[] = [{ from: 1, to: 2, text: '改過的第二段。\n\n' }]
    expect(applyPatches(SOURCE, patches)).toBe('第一段。\n\n改過的第二段。\n\n第三段。\n')
  })

  it('preserves an unusual blank-line run next to an edited block', () => {
    const source = 'A\n\n\n\nB\n\n\n\nC'
    expect(applyPatches(source, [{ from: 1, to: 2, text: 'B2\n\n\n\n' }])).toBe('A\n\n\n\nB2\n\n\n\nC')
  })

  it('collapses several blocks into one', () => {
    const patches: Patch[] = [{ from: 0, to: 2, text: '第一段。第二段。\n\n' }]
    expect(applyPatches(SOURCE, patches)).toBe('第一段。第二段。\n\n第三段。\n')
  })

  it('deletes a block by patching it to the empty string', () => {
    expect(applyPatches(SOURCE, [{ from: 1, to: 2, text: '' }])).toBe('第一段。\n\n第三段。\n')
  })

  it('inserts before a block with an empty range', () => {
    expect(applyPatches(SOURCE, [{ from: 1, to: 1, text: '插入的一段。\n\n' }])).toBe(
      '第一段。\n\n插入的一段。\n\n第二段。\n\n第三段。\n',
    )
  })

  it('applies several patches at once, in source order', () => {
    const patches: Patch[] = [
      { from: 0, to: 1, text: '新第一段。\n\n' },
      { from: 2, to: 3, text: '新第三段。\n' },
    ]
    expect(applyPatches(SOURCE, patches)).toBe('新第一段。\n\n第二段。\n\n新第三段。\n')
  })

  it('rejects patches that overlap', () => {
    const patches: Patch[] = [
      { from: 0, to: 2, text: 'a' },
      { from: 1, to: 3, text: 'b' },
    ]
    expect(() => applyPatches(SOURCE, patches)).toThrow(/overlap/i)
  })
})
