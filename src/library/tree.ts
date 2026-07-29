import type { FileEntry } from '../drive/types'

/**
 * Folders are derived, not stored.
 *
 * Drive's `kind` enum has exactly one value, `"file"` — there is no folder entity, so a
 * Folder is nothing more than a set of Files sharing a path prefix (CONTEXT.md). That is
 * why a Folder has no id, cannot be empty, and renaming one is a move per File.
 */

/** Hidden by the dotfile convention — `.obsidian/`, `.DS_Store`, and our own `.marten/`. */
export function isHidden(path: string): boolean {
  return path.split('/').some((segment) => segment.startsWith('.'))
}

/** A Note is a markdown File the user wrote. Not every File is a Note (CONTEXT.md). */
export function isNote(path: string): boolean {
  return path.toLowerCase().endsWith('.md') && !isHidden(path)
}

export function folderOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut < 0 ? '' : path.slice(0, cut)
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** The file name without its extension — what the UI shows as a Note's title. */
export function noteTitle(path: string): string {
  return baseName(path).replace(/\.md$/i, '')
}

export function isDeleted(entry: FileEntry): boolean {
  return entry.deleted_at !== undefined && entry.deleted_at !== null
}

export type FolderListing = {
  /** Full paths of the immediate subfolders, sorted. */
  readonly folders: readonly string[]
  /** Notes directly inside this folder, sorted by name. */
  readonly notes: readonly FileEntry[]
  /** Every visible File directly inside this folder, notes included. */
  readonly files: readonly FileEntry[]
}

const collator = new Intl.Collator(['zh-Hant', 'en'], { numeric: true })

export function listFolder(entries: readonly FileEntry[], folder: string): FolderListing {
  const prefix = folder === '' ? '' : `${folder}/`
  const folders = new Set<string>()
  const files: FileEntry[] = []

  for (const entry of entries) {
    if (isDeleted(entry) || isHidden(entry.path) || !entry.path.startsWith(prefix)) continue

    const rest = entry.path.slice(prefix.length)
    const cut = rest.indexOf('/')
    if (cut < 0) files.push(entry)
    else folders.add(prefix + rest.slice(0, cut))
  }

  files.sort((a, b) => collator.compare(a.path, b.path))

  return {
    folders: [...folders].sort(collator.compare),
    notes: files.filter((f) => isNote(f.path)),
    files,
  }
}

/**
 * Notes by last modification, newest first (ADR-0007).
 *
 * Nothing is tracked locally for this: `updated_at` comes free with the manifest and
 * reflects edits made in desktop Obsidian too. Note that this is recently *modified*,
 * not recently opened — reading a Note does not move it.
 */
export function recentNotes(entries: readonly FileEntry[], limit = 30): FileEntry[] {
  return entries
    .filter((entry) => !isDeleted(entry) && isNote(entry.path))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, limit)
}
