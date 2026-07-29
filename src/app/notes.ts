import type { Patch } from '../document/patch'
import { DriveError } from '../drive/types'
import { cacheNote, readCachedNote } from '../storage/notecache'
import {
  clearDraft,
  dropPendingCreate,
  pathForPendingCreate,
  pendingCreates,
  queueCreate,
  readDraft,
  updatePendingCreate,
  writeDraft,
  type PendingCreate,
} from '../sync/offline'
import { noteStore, saveNote, type SaveOutcome } from '../sync/save'
import { drive } from './drive'
import { appState } from './store'

/**
 * Loading and saving one Note, with the offline rules from ADR-0004 applied in one place:
 * a cached Note can always be read, a brand new Note can always be written, and an
 * existing Note goes read-only when there is no network — because editing one means
 * racing desktop Obsidian, and none of the machinery for that race works offline.
 */
export type LoadedNote = {
  readonly path: string
  /** The bytes we edit against — the base for any later merge. */
  readonly source: string
  readonly entryVersion: number | null
  readonly editable: boolean
  readonly fromCache: boolean
  /** A local draft newer than the loaded copy, from a tab the OS killed. */
  readonly draft: string | null
  readonly pendingCreateId: string | null
}

function store() {
  const libraryId = appState().libraryId
  if (libraryId === null) throw new Error('no library selected')
  return noteStore(drive, libraryId)
}

export async function loadNote(path: string): Promise<LoadedNote> {
  const draft = readDraft(path)
  const cached = readCachedNote(path)

  try {
    const file = await store().read(path)
    cacheNote({
      path,
      text: file.text,
      entryVersion: file.entryVersion,
      contentSha256: file.contentSha256,
      fetchedAt: Date.now(),
    })
    return {
      path,
      source: file.text,
      entryVersion: file.entryVersion,
      editable: true,
      fromCache: false,
      // A draft only matters if it was taken against the version we just loaded.
      draft: draft && draft.baseEntryVersion === file.entryVersion ? draft.source : null,
      pendingCreateId: null,
    }
  } catch (error) {
    if (!(error instanceof DriveError) || !error.isOffline || cached === null) throw error

    return {
      path,
      source: cached.text,
      entryVersion: cached.entryVersion,
      editable: false,
      fromCache: true,
      draft: draft?.source ?? null,
      pendingCreateId: null,
    }
  }
}

/** The offline-readable set: pinned Notes and the ones most recently modified. */
export async function prefetchForOffline(paths: readonly string[]): Promise<void> {
  for (const path of [...new Set(paths)].slice(0, 20)) {
    if (readCachedNote(path) !== null) continue
    try {
      const file = await store().read(path)
      cacheNote({
        path,
        text: file.text,
        entryVersion: file.entryVersion,
        contentSha256: file.contentSha256,
        fetchedAt: Date.now(),
      })
    } catch {
      // Prefetching is opportunistic by definition.
    }
  }
}

export async function saveExisting(
  path: string,
  base: string,
  patches: readonly Patch[],
  expectedEntryVersion: number | null,
): Promise<SaveOutcome> {
  const outcome = await saveNote(store(), {
    path,
    base,
    patches,
    expectedEntryVersion,
    now: new Date(),
  })

  cacheNote({
    path: outcome.path,
    text: outcome.source,
    entryVersion: outcome.entryVersion,
    contentSha256: null,
    fetchedAt: Date.now(),
  })
  clearDraft(path)
  return outcome
}

// --- new Notes -------------------------------------------------------------

export function startDraft(folder: string): PendingCreate {
  const create: PendingCreate = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    folder,
    source: '',
    createdAt: Date.now(),
  }
  queueCreate(create)
  return create
}

export function findDraft(id: string): PendingCreate | null {
  return pendingCreates().find((create) => create.id === id) ?? null
}

export function keepDraft(id: string, source: string): void {
  updatePendingCreate(id, source)
}

export function discardDraft(id: string): void {
  dropPendingCreate(id)
}

/**
 * Turn a new Note into a File, using the same naming rule the offline queue uses when it
 * flushes — the name comes from the first line, never from a counter (ADR-0002).
 */
export async function createNote(id: string, source: string): Promise<string> {
  const pending = findDraft(id)
  const create: PendingCreate = pending
    ? { ...pending, source }
    : { id, folder: '', source, createdAt: Date.now() }

  const taken = new Set(appState().entries.map((entry) => entry.path))
  const path = pathForPendingCreate(create, taken)

  await store().write(path, source, null)
  dropPendingCreate(id)
  cacheNote({ path, text: source, entryVersion: null, contentSha256: null, fetchedAt: Date.now() })
  return path
}

// --- drafts ----------------------------------------------------------------

export function saveDraft(note: LoadedNote, source: string): void {
  writeDraft({
    path: note.path,
    source,
    base: note.source,
    baseEntryVersion: note.entryVersion,
    savedAt: Date.now(),
  })
}

export { clearDraft }
