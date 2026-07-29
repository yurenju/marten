import { deriveFileName, timestampFileName, uniquePath } from '../library/filename'
import { keysWithPrefix, readJson, remove, writeJson } from '../storage/local'
import type { NoteStore } from './save'

/**
 * Offline behaviour (ADR-0004): a new Note can be written offline, an existing one
 * cannot.
 *
 * The asymmetry is the point. Editing an existing File means racing a second writer, and
 * the whole merge apparatus exists for that race — none of which can run without the
 * network. A brand new path has no base, no other version, and cannot 409. Quick capture
 * on a train is the highest-value thing this app does on a phone, and an app that goes
 * read-only offline fails exactly when it is needed most.
 *
 * So the local queue has one state, "pending create". It is not a general dirty queue,
 * and it must not grow into one.
 */
export type PendingCreate = {
  readonly id: string
  /** The folder it was started in; the file name is derived from the content, later. */
  readonly folder: string
  readonly source: string
  readonly createdAt: number
}

/**
 * Where a queued Note lands once there is a network again.
 *
 * The name comes from the first line rather than a counter, because path is the only
 * thing v1 can search (ADR-0002). Pure, because this is the decision worth testing —
 * flushing itself is just a loop.
 */
export function pathForPendingCreate(create: PendingCreate, taken: ReadonlySet<string>): string {
  const folder = create.folder === '' ? '' : `${create.folder.replace(/\/+$/, '')}/`
  const name = deriveFileName(create.source) ?? timestampFileName(new Date(create.createdAt))
  return uniquePath(`${folder}${name}.md`, taken)
}

const QUEUE_KEY = 'pending-creates'

export function pendingCreates(): PendingCreate[] {
  return readJson<PendingCreate[]>(QUEUE_KEY, [])
}

export function queueCreate(create: PendingCreate): void {
  writeJson(QUEUE_KEY, [...pendingCreates(), create])
}

export function updatePendingCreate(id: string, source: string): void {
  writeJson(
    QUEUE_KEY,
    pendingCreates().map((create) => (create.id === id ? { ...create, source } : create)),
  )
}

export function dropPendingCreate(id: string): void {
  writeJson(QUEUE_KEY, pendingCreates().filter((create) => create.id !== id))
}

/**
 * Flush the queue once, on reconnect. Names that were taken while offline get a suffix
 * rather than overwriting anything.
 */
export async function flushPendingCreates(
  store: NoteStore,
  taken: ReadonlySet<string>,
): Promise<{ created: string[]; failed: PendingCreate[] }> {
  const created: string[] = []
  const failed: PendingCreate[] = []
  const claimed = new Set(taken)

  for (const create of pendingCreates()) {
    // A Note that was started and never written into is not a Note.
    if (create.source.trim() === '') {
      dropPendingCreate(create.id)
      continue
    }

    const path = pathForPendingCreate(create, claimed)
    try {
      await store.write(path, create.source, null)
      claimed.add(path)
      created.push(path)
      dropPendingCreate(create.id)
    } catch {
      // Left in the queue for the next reconnect. There is no retry schedule and no
      // background worker: the queue is flushed when the app is open and online.
      failed.push(create)
    }
  }

  return { created, failed }
}

/**
 * Local drafts, which are a different mechanism from the pending-create queue and exist
 * for a different reason: a phone can kill a backgrounded tab at any moment, and the
 * user's in-progress edit should survive that whether or not it can be saved yet.
 *
 * A draft is never sampled during IME composition — `source` would contain a half-formed
 * Zhuyin string (ADR-0005).
 */
const DRAFT_PREFIX = 'draft.'

export type Draft = {
  readonly path: string
  readonly source: string
  readonly base: string
  readonly baseEntryVersion: number | null
  readonly savedAt: number
}

export function readDraft(path: string): Draft | null {
  return readJson<Draft | null>(DRAFT_PREFIX + path, null)
}

export function writeDraft(draft: Draft): void {
  writeJson(DRAFT_PREFIX + draft.path, draft)
}

export function clearDraft(path: string): void {
  remove(DRAFT_PREFIX + path)
}

export function draftPaths(): string[] {
  return keysWithPrefix(DRAFT_PREFIX).map((key) => key.slice(DRAFT_PREFIX.length))
}
