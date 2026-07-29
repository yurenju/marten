import { keysWithPrefix, readJson, remove, writeJson } from './local'

/**
 * Note content kept locally so that opening a Note again — or opening it on a train —
 * does not need the network.
 *
 * This is a cache, not a store: the Library is the truth, every entry carries the
 * `entry_version` it was fetched at, and a cached copy is never written back on its own.
 * Content is only ever fetched one Note at a time, when it is opened (ADR-0002); the
 * cache is what makes that not feel slow the second time.
 */
const PREFIX = 'note.'

export type CachedNote = {
  readonly path: string
  readonly text: string
  readonly entryVersion: number | null
  readonly contentSha256: string | null
  readonly fetchedAt: number
}

export function readCachedNote(path: string): CachedNote | null {
  return readJson<CachedNote | null>(PREFIX + path, null)
}

export function cacheNote(note: CachedNote): void {
  if (writeJson(PREFIX + note.path, note)) return

  // Out of quota: drop the oldest half and try once more. Losing cached copies costs a
  // refetch, so there is nothing here worth failing a save over.
  const cached = cachedPaths()
    .map((path) => readCachedNote(path))
    .filter((entry): entry is CachedNote => entry !== null)
    .sort((a, b) => a.fetchedAt - b.fetchedAt)

  for (const stale of cached.slice(0, Math.ceil(cached.length / 2))) remove(PREFIX + stale.path)
  writeJson(PREFIX + note.path, note)
}

export function forgetCachedNote(path: string): void {
  remove(PREFIX + path)
}

export function cachedPaths(): string[] {
  return keysWithPrefix(PREFIX).map((key) => key.slice(PREFIX.length))
}

export function cachedContent(): Map<string, string> {
  const out = new Map<string, string>()
  for (const path of cachedPaths()) {
    const note = readCachedNote(path)
    if (note) out.set(path, note.text)
  }
  return out
}
