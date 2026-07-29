import type { FileEntry } from '../drive/types'
import { baseName, isDeleted, isNote } from './tree'

/**
 * Path-first search (ADR-0002).
 *
 * Plain substring matching over the manifest's paths: it covers 100% of the Files, works
 * offline, needs no index, and — the reason it exists — has no tokeniser to get CJK
 * wrong. The server's `/search` splits on whitespace and punctuation only, so a run of
 * Han characters becomes a single token and `使用者` matches nothing while `使用` matches
 * three (docs/drive-api.md).
 *
 * The known gap: "I remember writing it but not what I called it" is unanswerable in v1.
 * That is accepted, and it is why new Notes get their name from their first line.
 */
export type SearchHit = {
  readonly entry: FileEntry
  /** Offset of the match within `entry.path`, for highlighting. */
  readonly matchStart: number
  readonly matchEnd: number
}

export function searchNotes(entries: readonly FileEntry[], query: string, limit = 50): SearchHit[] {
  const needle = query.normalize('NFC').trim().toLowerCase()
  if (needle === '') return []

  const scored: { hit: SearchHit; score: number }[] = []

  for (const entry of entries) {
    if (isDeleted(entry) || !isNote(entry.path)) continue

    const path = entry.path.normalize('NFC')
    const at = path.toLowerCase().indexOf(needle)
    if (at < 0) continue

    // A hit in the file name beats a hit in a folder name: the file name is what the
    // user chose for this Note, the folder is shared by everything under it.
    const nameStart = path.length - baseName(path).length
    const score = at >= nameStart ? (at === nameStart ? 0 : 1) : 2

    scored.push({ score, hit: { entry, matchStart: at, matchEnd: at + needle.length } })
  }

  return scored
    .sort((a, b) => a.score - b.score || a.hit.entry.path.localeCompare(b.hit.entry.path))
    .slice(0, limit)
    .map((s) => s.hit)
}

/**
 * Full-text matching over Notes whose content is already cached. A bonus on top of the
 * path search — never a substitute for it, since it only sees what has been opened.
 */
export function searchCachedContent(
  cached: ReadonlyMap<string, string>,
  query: string,
  limit = 20,
): { path: string; excerpt: string }[] {
  const needle = query.normalize('NFC').trim().toLowerCase()
  if (needle === '') return []

  const hits: { path: string; excerpt: string }[] = []
  for (const [path, text] of cached) {
    if (!isNote(path)) continue
    const at = text.toLowerCase().indexOf(needle)
    if (at < 0) continue
    hits.push({ path, excerpt: excerptAround(text, at, needle.length) })
    if (hits.length >= limit) break
  }
  return hits
}

function excerptAround(text: string, at: number, length: number, context = 20): string {
  const from = Math.max(0, at - context)
  const to = Math.min(text.length, at + length + context)
  return (from > 0 ? '…' : '') + text.slice(from, to).replace(/\s+/g, ' ') + (to < text.length ? '…' : '')
}
