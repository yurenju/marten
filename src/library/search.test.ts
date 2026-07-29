import { describe, expect, it } from 'vitest'
import type { FileEntry } from '../drive/types'
import { searchNotes } from './search'

const entry = (path: string): FileEntry => ({
  id: `file_${path}`,
  path,
  kind: 'file',
  entry_version: 1,
  size_bytes: 10,
  updated_at: '2026-07-01T00:00:00Z',
})

const ENTRIES = [
  '讀書筆記/2026 讀書清單.md',
  '讀書筆記/心得/開發者視角的產品缺口.md',
  '會議/2026-07-29 產品會議.md',
  '待辦.md',
  '.obsidian/workspace.json',
].map(entry)

const paths = (query: string): string[] => searchNotes(ENTRIES, query).map((r) => r.entry.path)

describe('searchNotes', () => {
  // The server-side search tokenises CJK as one token per run of Han characters, so
  // `使用者` finds nothing while `使用` finds three (docs/drive-api.md). Substring
  // matching on path has no tokeniser to get wrong.
  it('matches a substring in the middle of a Chinese file name', () => {
    expect(paths('視角')).toEqual(['讀書筆記/心得/開發者視角的產品缺口.md'])
  })

  it('matches on the folder part of the path too', () => {
    expect(paths('心得')).toEqual(['讀書筆記/心得/開發者視角的產品缺口.md'])
  })

  it('ranks a file-name match above a folder-only match', () => {
    expect(paths('讀書')).toEqual(['讀書筆記/2026 讀書清單.md', '讀書筆記/心得/開發者視角的產品缺口.md'])
  })

  it('ignores case for ASCII', () => {
    expect(searchNotes([entry('Meeting Notes.md')], 'meeting')).toHaveLength(1)
  })

  it('never returns non-notes', () => {
    expect(paths('workspace')).toEqual([])
  })

  it('returns nothing for an empty query', () => {
    expect(paths('')).toEqual([])
  })

  it('reports where the match landed so the UI can highlight it', () => {
    const [hit] = searchNotes(ENTRIES, '產品會議')
    expect(hit?.matchStart).toBe('會議/2026-07-29 '.length)
    expect(hit?.matchEnd).toBe('會議/2026-07-29 產品會議'.length)
  })
})
