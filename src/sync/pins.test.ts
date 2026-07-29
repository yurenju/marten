import { describe, expect, it } from 'vitest'
import { parsePins, serializePins, togglePin } from './pins'

describe('pins file', () => {
  it('round-trips', () => {
    const paths = ['讀書筆記/一本書.md', '待辦.md']
    expect(parsePins(serializePins(paths))).toEqual(paths)
  })

  it('is written as readable JSON, since it sits in the user’s own vault', () => {
    expect(serializePins(['待辦.md'])).toBe('{\n  "version": 1,\n  "pins": [\n    "待辦.md"\n  ]\n}\n')
  })

  it('survives a file that has been hand-edited into nonsense', () => {
    // It is a real file in a real vault, synced to a desktop. It will get edited.
    expect(parsePins('{ not json')).toEqual([])
    expect(parsePins('{"version":1}')).toEqual([])
    expect(parsePins('{"version":1,"pins":[1,"待辦.md",null]}')).toEqual(['待辦.md'])
  })
})

describe('togglePin', () => {
  it('adds a path that is not pinned', () => {
    expect(togglePin(['a.md'], 'b.md')).toEqual(['a.md', 'b.md'])
  })

  it('removes a path that is', () => {
    expect(togglePin(['a.md', 'b.md'], 'a.md')).toEqual(['b.md'])
  })
})
