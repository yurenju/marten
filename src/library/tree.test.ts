import { describe, expect, it } from 'vitest'
import type { FileEntry } from '../drive/types'
import { folderOf, isHidden, isNote, listFolder, recentNotes } from './tree'

const entry = (path: string, updatedAt = '2026-07-01T00:00:00Z'): FileEntry => ({
  id: `file_${path}`,
  path,
  kind: 'file',
  entry_version: 1,
  size_bytes: 10,
  updated_at: updatedAt,
})

const ENTRIES: FileEntry[] = [
  entry('讀書筆記/2026 讀書清單.md'),
  entry('讀書筆記/心得/一本書.md'),
  entry('待辦.md'),
  entry('圖片/截圖.png'),
  entry('.obsidian/workspace.json'),
  entry('.obsidian/plugins/x/main.js'),
  entry('.DS_Store'),
  entry('.marten/pins.json'),
]

describe('isNote', () => {
  it('accepts markdown files', () => {
    expect(isNote('待辦.md')).toBe(true)
    expect(isNote('讀書筆記/心得/一本書.md')).toBe(true)
  })

  it('rejects files that are not the user’s notes', () => {
    // A File is not a Note: config, attachments and OS droppings are all Files.
    expect(isNote('圖片/截圖.png')).toBe(false)
    expect(isNote('.obsidian/workspace.json')).toBe(false)
    expect(isNote('.DS_Store')).toBe(false)
  })

  it('rejects markdown hidden inside a dotfolder', () => {
    expect(isNote('.marten/notes.md')).toBe(false)
  })
})

describe('isHidden', () => {
  it('hides dotfiles and anything under a dotfolder', () => {
    expect(isHidden('.DS_Store')).toBe(true)
    expect(isHidden('.obsidian/plugins/x/main.js')).toBe(true)
    expect(isHidden('讀書筆記/.hidden.md')).toBe(true)
    expect(isHidden('讀書筆記/一本書.md')).toBe(false)
  })
})

describe('folderOf', () => {
  it('returns the parent folder, using "" for the root', () => {
    expect(folderOf('待辦.md')).toBe('')
    expect(folderOf('讀書筆記/心得/一本書.md')).toBe('讀書筆記/心得')
  })
})

describe('listFolder', () => {
  it('derives immediate subfolders from path prefixes', () => {
    // Drive has no folder entity — a Folder is whatever the paths imply (CONTEXT.md).
    const { folders } = listFolder(ENTRIES, '')
    expect(folders).toEqual(['圖片', '讀書筆記'])
  })

  it('lists only the notes directly inside the folder', () => {
    const { notes } = listFolder(ENTRIES, '讀書筆記')
    expect(notes.map((n) => n.path)).toEqual(['讀書筆記/2026 讀書清單.md'])
  })

  it('nests one level at a time', () => {
    expect(listFolder(ENTRIES, '讀書筆記').folders).toEqual(['讀書筆記/心得'])
    expect(listFolder(ENTRIES, '讀書筆記/心得').notes.map((n) => n.path)).toEqual([
      '讀書筆記/心得/一本書.md',
    ])
  })

  it('never surfaces hidden folders', () => {
    expect(listFolder(ENTRIES, '').folders).not.toContain('.obsidian')
    expect(listFolder(ENTRIES, '').notes.map((n) => n.path)).toEqual(['待辦.md'])
  })

  it('lists non-note files too, so attachments are visible', () => {
    expect(listFolder(ENTRIES, '圖片').files.map((f) => f.path)).toEqual(['圖片/截圖.png'])
  })
})

describe('recentNotes', () => {
  // ADR-0007: "recent" means recently modified, straight from the manifest, so a change
  // made in desktop Obsidian this morning is at the top of the phone this afternoon.
  it('sorts by updated_at, newest first', () => {
    const entries = [
      entry('舊.md', '2026-07-01T00:00:00Z'),
      entry('新.md', '2026-07-20T00:00:00Z'),
      entry('中.md', '2026-07-10T00:00:00Z'),
    ]
    expect(recentNotes(entries).map((n) => n.path)).toEqual(['新.md', '中.md', '舊.md'])
  })

  it('keeps .obsidian/workspace.json out of the list', () => {
    // It changes on every desktop window resize; unfiltered it owns the whole list.
    expect(recentNotes(ENTRIES).map((n) => n.path)).not.toContain('.obsidian/workspace.json')
  })

  it('drops deleted entries', () => {
    const entries = [{ ...entry('刪除的.md'), deleted_at: '2026-07-02T00:00:00Z' }, entry('在的.md')]
    expect(recentNotes(entries).map((n) => n.path)).toEqual(['在的.md'])
  })
})
