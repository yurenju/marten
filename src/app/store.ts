import { useSyncExternalStore } from 'react'
import { isSignedIn, onSessionChange, signOut } from '../auth/session'
import { DriveError, type FileEntry, type Library } from '../drive/types'
import { recentNotes } from '../library/tree'
import { loadPins, savePins, togglePin as toggled } from '../sync/pins'
import { noteStore } from '../sync/save'
import { flushPendingCreates } from '../sync/offline'
import { readJson, writeJson } from '../storage/local'
import { drive } from './drive'
import { prefetchForOffline } from './notes'

/**
 * Everything outside the editor is ordinary React state (ADR-0008), so it lives in one
 * small observable store rather than in a context tree. The editor deliberately does not
 * appear here: its contents are never React state.
 */
export type Phase = 'starting' | 'signed-out' | 'no-library' | 'ready' | 'error'

export type AppState = {
  readonly phase: Phase
  readonly error: string | null
  /** A message that has to outlive a navigation — a conflict copy, most importantly. */
  readonly notice: string | null
  readonly libraries: readonly Library[]
  readonly libraryId: string | null
  readonly entries: readonly FileEntry[]
  readonly pins: readonly string[]
  readonly pinsVersion: number | null
  readonly online: boolean
  readonly refreshing: boolean
}

const LIBRARY_KEY = 'library'

let state: AppState = {
  phase: 'starting',
  error: null,
  notice: null,
  libraries: [],
  libraryId: readJson<string | null>(LIBRARY_KEY, null),
  entries: [],
  pins: [],
  pinsVersion: null,
  online: navigator.onLine,
  refreshing: false,
}

const listeners = new Set<() => void>()

function set(patch: Partial<AppState>): void {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

export function useApp(): AppState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
    () => state,
  )
}

export function appState(): AppState {
  return state
}

export function notice(message: string | null): void {
  set({ notice: message })
}

// --- startup ---------------------------------------------------------------

export async function bootstrap(): Promise<void> {
  window.addEventListener('online', () => {
    set({ online: true })
    void refresh()
  })
  window.addEventListener('offline', () => set({ online: false }))
  // The device flow finishes without a page load (ADR-0010), so the session going from
  // absent to present is a transition this store has to react to, not just a startup
  // condition. Moving to `starting` first keeps a token refresh landing mid-open from
  // starting a second one.
  onSessionChange(() => {
    if (!isSignedIn()) {
      set({ phase: 'signed-out' })
    } else if (state.phase === 'signed-out') {
      set({ phase: 'starting' })
      void openLibrary()
    }
  })

  if (!isSignedIn()) {
    set({ phase: 'signed-out' })
    return
  }
  await openLibrary()
}

async function openLibrary(): Promise<void> {
  try {
    const libraries = await drive.listLibraries()
    const chosen = libraries.find((library) => library.id === state.libraryId) ?? libraries[0]

    if (!chosen) {
      set({ phase: 'no-library', libraries })
      return
    }

    writeJson(LIBRARY_KEY, chosen.id)
    set({ libraries, libraryId: chosen.id, phase: 'ready' })
    await refresh()
  } catch (error) {
    // Offline at startup with a Library already chosen is a normal state, not an error:
    // pinned and recent Notes are readable from the cache (ADR-0004).
    if (error instanceof DriveError && error.isOffline && state.libraryId !== null) {
      set({ phase: 'ready', online: false })
      return
    }
    set({ phase: 'error', error: message(error) })
  }
}

export async function chooseLibrary(id: string): Promise<void> {
  writeJson(LIBRARY_KEY, id)
  set({ libraryId: id, entries: [], phase: 'ready' })
  await refresh()
}

export async function createLibrary(name: string): Promise<void> {
  const library = await drive.createLibrary(name)
  await chooseLibrary(library.id)
}

export function leave(): void {
  signOut()
  set({ phase: 'signed-out', entries: [], libraries: [] })
}

// --- manifest --------------------------------------------------------------

export async function refresh(): Promise<void> {
  const libraryId = state.libraryId
  if (libraryId === null || state.refreshing) return

  set({ refreshing: true })
  try {
    const { entries } = await drive.manifest(libraryId)
    set({ entries, online: true, error: null })

    const store = noteStore(drive, libraryId)
    const queued = await flushPendingCreates(store, new Set(entries.map((entry) => entry.path)))
    if (queued.created.length > 0) {
      const refreshed = await drive.manifest(libraryId)
      set({ entries: refreshed.entries })
    }

    const pins = await loadPins(store)
    set({ pins: pins.paths, pinsVersion: pins.entryVersion })

    // Make the offline-readable set deliberate rather than a matter of luck (ADR-0004).
    void prefetchForOffline([...pins.paths, ...recentNotes(state.entries, 10).map((n) => n.path)])
  } catch (error) {
    if (error instanceof DriveError && error.isOffline) set({ online: false })
    else set({ error: message(error) })
  } finally {
    set({ refreshing: false })
  }
}

export async function togglePin(path: string): Promise<void> {
  const libraryId = state.libraryId
  if (libraryId === null) return

  const paths = toggled(state.pins, path)
  set({ pins: paths })
  try {
    const saved = await savePins(noteStore(drive, libraryId), { paths, entryVersion: state.pinsVersion })
    set({ pinsVersion: saved.entryVersion })
  } catch (error) {
    set({ pins: state.pins.includes(path) ? state.pins : paths, error: message(error) })
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
