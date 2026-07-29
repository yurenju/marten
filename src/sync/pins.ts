import { DriveError } from '../drive/types'
import type { NoteStore } from './save'

/**
 * Pins live in the Library, not in local storage (ADR-0007).
 *
 * They are one of the two main ways into a Note, and they are hand-curated — losing them
 * to iOS Safari's seven-day storage eviction would lose real work. `.marten/` is hidden
 * by the dotfile convention on both sides, so Obsidian ignores it for free.
 *
 * This is the only non-Note data marten writes into the user's vault. Deliberately the
 * only one.
 */
export const PINS_PATH = '.marten/pins.json'

type PinsFile = { version: number; pins: string[] }

export function parsePins(text: string): string[] {
  try {
    const parsed = JSON.parse(text) as Partial<PinsFile>
    if (!Array.isArray(parsed.pins)) return []
    return parsed.pins.filter((path): path is string => typeof path === 'string')
  } catch {
    // A hand-edited or half-synced file must not take the app down; an empty pin list
    // is recoverable, a crash on startup is not.
    return []
  }
}

export function serializePins(paths: readonly string[]): string {
  return `${JSON.stringify({ version: 1, pins: [...paths] }, null, 2)}\n`
}

export type Pins = {
  readonly paths: readonly string[]
  /** null when the file does not exist yet. */
  readonly entryVersion: number | null
}

export async function loadPins(store: NoteStore): Promise<Pins> {
  try {
    const file = await store.read(PINS_PATH)
    return { paths: parsePins(file.text), entryVersion: file.entryVersion }
  } catch (error) {
    if (error instanceof DriveError && error.code === 'NOT_FOUND') {
      return { paths: [], entryVersion: null }
    }
    throw error
  }
}

export async function savePins(store: NoteStore, pins: Pins): Promise<Pins> {
  const result = await store.write(PINS_PATH, serializePins(pins.paths), pins.entryVersion)
  return { paths: pins.paths, entryVersion: result.entryVersion }
}

export function togglePin(paths: readonly string[], path: string): string[] {
  return paths.includes(path) ? paths.filter((p) => p !== path) : [...paths, path]
}
