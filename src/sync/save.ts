import { mergeBlocks } from '../document/merge'
import { applyPatches, type Patch } from '../document/patch'
import type { DriveClient } from '../drive/client'
import { DriveError, type FileContent } from '../drive/types'

/**
 * The slice of Drive that saving needs. Narrow on purpose: it is what makes the merge
 * path testable without a network, and it is the only surface through which a Note's
 * bytes reach the Library.
 */
export type NoteStore = {
  read(path: string): Promise<FileContent>
  write(
    path: string,
    text: string,
    expectedEntryVersion: number | null,
  ): Promise<{ entryVersion: number | null; contentSha256: string | null }>
}

export function noteStore(client: DriveClient, libraryId: string): NoteStore {
  return {
    read: (path) => client.readFile(libraryId, path),
    write: (path, text, expected) => client.writeFile(libraryId, path, text, expected),
  }
}

export type SaveStatus = 'saved' | 'merged' | 'conflict-copy'

export type SaveOutcome = {
  readonly status: SaveStatus
  /** Where the bytes landed — not the requested path when a conflict copy was written. */
  readonly path: string
  readonly entryVersion: number | null
  readonly source: string
}

export type SaveRequest = {
  readonly path: string
  /** The exact bytes we loaded and edited against — our side's base for the merge. */
  readonly base: string
  readonly patches: readonly Patch[]
  readonly expectedEntryVersion: number | null
  readonly now: Date
}

/** Enough to survive a couple of races, few enough to give up while the user is watching. */
const MAX_ATTEMPTS = 3

/**
 * Save a Note (ADR-0003).
 *
 * Always a whole-file `PUT` with `expected_entry_version`. On a 409 the other writer —
 * desktop Obsidian, most likely — got there first, so we read their version and try a
 * conservative block merge: it succeeds only when their changed blocks and our dirty
 * blocks are disjoint and the alignment is unambiguous. Anything else becomes a conflict
 * copy, leaving the original exactly as they left it.
 *
 * Nothing here has to guess our own diff: the editor's dirty blocks are already it.
 */
export async function saveNote(store: NoteStore, request: SaveRequest): Promise<SaveOutcome> {
  const ours = applyPatches(request.base, request.patches)

  let text = ours
  let expected = request.expectedEntryVersion
  let status: SaveStatus = 'saved'

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const result = await store.write(request.path, text, expected)
      return { status, path: request.path, entryVersion: result.entryVersion, source: text }
    } catch (error) {
      if (!(error instanceof DriveError) || !error.isConflict) throw error

      const theirs = await store.read(request.path)
      const merged = mergeBlocks(request.base, request.patches, theirs.text)
      if (!merged.ok) break

      text = merged.source
      expected = theirs.entryVersion
      status = 'merged'
    }
  }

  // Our version goes to a new path and the original is left untouched. Both versions
  // survive, and Drive's own history is the fallback for either of them.
  const copy = conflictPath(request.path, request.now)
  const result = await store.write(copy, ours, null)
  return { status: 'conflict-copy', path: copy, entryVersion: result.entryVersion, source: ours }
}

/** `筆記/一本書.md` → `筆記/一本書 (conflict 2026-07-29 1530).md`. */
export function conflictPath(path: string, now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`

  const dot = path.lastIndexOf('.')
  const cut = dot > path.lastIndexOf('/') ? dot : path.length
  return `${path.slice(0, cut)} (conflict ${stamp})${path.slice(cut)}`
}
