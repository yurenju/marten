import { describe, expect, it } from 'vitest'
import type { Patch } from '../document/patch'
import { DriveError } from '../drive/types'
import { conflictPath, saveNote, type NoteStore } from './save'

const NOW = new Date(2026, 6, 29, 15, 30)
const BASE = '第一段。\n\n第二段。\n\n第三段。\n'
const OURS: Patch[] = [{ from: 1, to: 2, text: '我改的第二段。\n\n' }]

const conflict = (): DriveError => new DriveError('VERSION_CONFLICT', 409, 'someone else wrote first')

/** Records every write so the tests can assert on what actually reached the Library. */
function store(options: {
  onWrite?: (path: string, text: string, expected: number | null) => void
  failFirstWrite?: boolean
  theirs?: string
  theirVersion?: number
}): NoteStore & { writes: { path: string; text: string; expected: number | null }[] } {
  const writes: { path: string; text: string; expected: number | null }[] = []
  let firstWrite = true

  return {
    writes,
    async read(path) {
      return {
        path,
        text: options.theirs ?? BASE,
        entryVersion: options.theirVersion ?? 9,
        contentSha256: null,
      }
    },
    async write(path, text, expected) {
      options.onWrite?.(path, text, expected)
      if (options.failFirstWrite && firstWrite) {
        firstWrite = false
        throw conflict()
      }
      writes.push({ path, text, expected })
      return { entryVersion: (expected ?? 0) + 1, contentSha256: null }
    },
  }
}

describe('saveNote', () => {
  it('writes the whole file with the version it expects', async () => {
    const drive = store({})
    const outcome = await saveNote(drive, {
      path: '筆記.md',
      base: BASE,
      patches: OURS,
      expectedEntryVersion: 3,
      now: NOW,
    })

    expect(outcome).toEqual({
      status: 'saved',
      path: '筆記.md',
      entryVersion: 4,
      source: '第一段。\n\n我改的第二段。\n\n第三段。\n',
    })
    expect(drive.writes).toEqual([
      { path: '筆記.md', text: '第一段。\n\n我改的第二段。\n\n第三段。\n', expected: 3 },
    ])
  })

  it('leaves every byte outside the edited block alone', async () => {
    const base = '# 標題\n\n| a | b |\n| - | - |\n| 甲 | 乙 |\n\n第三段。\n'
    const drive = store({})
    const outcome = await saveNote(drive, {
      path: '筆記.md',
      base,
      patches: [{ from: 2, to: 3, text: '改過的第三段。\n' }],
      expectedEntryVersion: 1,
      now: NOW,
    })

    // The table is a Sealed Block: it round-trips because it is never serialised at all.
    expect(outcome.source).toBe('# 標題\n\n| a | b |\n| - | - |\n| 甲 | 乙 |\n\n改過的第三段。\n')
  })

  it('merges and retries when the conflict is in a different block', async () => {
    const drive = store({
      failFirstWrite: true,
      theirs: '第一段。\n\n第二段。\n\n他們改的第三段。\n',
      theirVersion: 9,
    })

    const outcome = await saveNote(drive, {
      path: '筆記.md',
      base: BASE,
      patches: OURS,
      expectedEntryVersion: 3,
      now: NOW,
    })

    expect(outcome.status).toBe('merged')
    expect(outcome.source).toBe('第一段。\n\n我改的第二段。\n\n他們改的第三段。\n')
    // Retried against the version we just read, not the stale one we started with.
    expect(drive.writes).toEqual([
      { path: '筆記.md', text: '第一段。\n\n我改的第二段。\n\n他們改的第三段。\n', expected: 9 },
    ])
  })

  it('writes a conflict copy and leaves the original alone when both sides hit one block', async () => {
    // ADR-0003: an ambiguous or overlapping merge is refused rather than guessed. The
    // user's own version is never lost, and neither is the other writer's.
    const drive = store({
      failFirstWrite: true,
      theirs: '第一段。\n\n他們改的第二段。\n\n第三段。\n',
    })

    const outcome = await saveNote(drive, {
      path: '筆記/一本書.md',
      base: BASE,
      patches: OURS,
      expectedEntryVersion: 3,
      now: NOW,
    })

    expect(outcome.status).toBe('conflict-copy')
    expect(outcome.path).toBe('筆記/一本書 (conflict 2026-07-29 1530).md')
    expect(drive.writes).toHaveLength(1)
    expect(drive.writes[0]?.path).toBe('筆記/一本書 (conflict 2026-07-29 1530).md')
    expect(drive.writes[0]?.expected).toBe(null)
  })

  it('creates a new Note with no expected version at all', async () => {
    const drive = store({})
    await saveNote(drive, {
      path: '新的.md',
      base: '',
      patches: [{ from: 0, to: 0, text: '新內容。\n' }],
      expectedEntryVersion: null,
      now: NOW,
    })

    expect(drive.writes[0]).toEqual({ path: '新的.md', text: '新內容。\n', expected: null })
  })

  it('does not retry forever when the other writer keeps winning', async () => {
    let attempts = 0
    const drive: NoteStore = {
      read: async (path) => ({ path, text: BASE, entryVersion: 9, contentSha256: null }),
      write: async () => {
        attempts++
        throw conflict()
      },
    }

    const outcome = await saveNote(drive, {
      path: '筆記.md',
      base: BASE,
      patches: OURS,
      expectedEntryVersion: 3,
      now: NOW,
    }).catch(() => ({ status: 'threw' as const }))

    expect(outcome.status).toBe('threw')
    expect(attempts).toBeLessThanOrEqual(4)
  })
})

describe('conflictPath', () => {
  it('names the copy after the original, stamped with the time', () => {
    expect(conflictPath('筆記/一本書.md', NOW)).toBe('筆記/一本書 (conflict 2026-07-29 1530).md')
  })

  it('handles a file with no extension', () => {
    expect(conflictPath('README', NOW)).toBe('README (conflict 2026-07-29 1530)')
  })
})
