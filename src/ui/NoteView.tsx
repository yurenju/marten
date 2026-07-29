import { useCallback, useEffect, useRef, useState } from 'react'
import { navigate } from '../app/routes'
import {
  createNote,
  discardDraft,
  findDraft,
  keepDraft,
  loadNote,
  saveDraft,
  saveExisting,
  startDraft,
  type LoadedNote,
} from '../app/notes'
import { notice, refresh, togglePin, useApp } from '../app/store'
import { drive } from '../app/drive'
import type { Editor, EditorStatus } from '../editor/editor'
import { noteTitle } from '../library/tree'
import { EditorHost } from './EditorHost'

type SaveState = 'idle' | 'saving' | 'saved' | 'failed'

/** Long enough not to fight the user's typing, short enough to survive a killed tab. */
const AUTOSAVE_MS = 2_000
const DRAFT_MS = 800

export function NoteView({ path, draftId }: { path?: string; draftId?: string }): React.JSX.Element {
  const app = useApp()
  const editor = useRef<Editor | null>(null)
  const note = useRef<LoadedNote | null>(null)

  const [title, setTitle] = useState(path === undefined ? '新筆記' : noteTitle(path))
  const [status, setStatus] = useState<EditorStatus>({ dirty: false, composing: false, editable: false })
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [banner, setBanner] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  // --- loading -------------------------------------------------------------

  const open = useCallback(async () => {
    if (draftId !== undefined) {
      const pending = findDraft(draftId) ?? startDraft('')
      note.current = {
        path: '',
        source: pending.source,
        entryVersion: null,
        // A brand new Note has no other writer to race, so it stays editable offline.
        editable: true,
        fromCache: false,
        draft: null,
        pendingCreateId: pending.id,
      }
      editor.current?.load(pending.source, { editable: true })
      setStatus((current) => ({ ...current, editable: true }))
      return
    }
    if (path === undefined) return

    try {
      const loaded = await loadNote(path)
      note.current = loaded
      setTitle(noteTitle(path))
      editor.current?.load(loaded.draft ?? loaded.source, { editable: loaded.editable })
      setBanner(
        loaded.draft !== null
          ? '已還原上次未存檔的內容。'
          : loaded.fromCache
            ? '離線中，顯示的是快取版本，暫時無法編輯。'
            : null,
      )
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error))
    }
  }, [path, draftId])

  useEffect(() => {
    void open()
  }, [open])

  const onReady = useCallback(
    (instance: Editor) => {
      editor.current = instance
      instance.subscribe(setStatus)
      const loaded = note.current
      if (loaded) instance.load(loaded.draft ?? loaded.source, { editable: loaded.editable })
    },
    [],
  )

  // --- saving --------------------------------------------------------------

  const save = useCallback(async () => {
    const instance = editor.current
    const loaded = note.current
    if (!instance || !loaded || !instance.isDirty() || !loaded.editable) return

    // Never sample the document mid-composition: `source` would contain a half-formed
    // Zhuyin string (ADR-0005).
    if (instance.status().composing) return

    setSaveState('saving')
    try {
      if (loaded.pendingCreateId !== null) {
        await saveNewNote(instance, loaded)
        return
      }

      const outcome = await saveExisting(
        loaded.path,
        instance.baseSource(),
        instance.patches(),
        loaded.entryVersion,
      )

      if (outcome.status === 'conflict-copy') {
        // The notice has to survive the navigation to the copy, so it lives in the store.
        notice('對方也改了同一段，你的版本另存為一份衝突副本，原檔維持對方的版本。')
        navigate({ name: 'note', path: outcome.path })
      } else {
        if (outcome.status === 'merged') setBanner('已合併對方在其他段落的修改。')
        instance.markSaved(outcome.source)
        note.current = { ...loaded, source: outcome.source, entryVersion: outcome.entryVersion }
      }

      setSaveState('saved')
      void refresh()
    } catch (error) {
      setSaveState('failed')
      setFailure(error instanceof Error ? error.message : String(error))
    }
  }, [])

  const saveNewNote = async (instance: Editor, loaded: LoadedNote): Promise<void> => {
    const source = instance.currentSource()
    keepDraft(loaded.pendingCreateId as string, source)

    if (!navigator.onLine) {
      // Queued rather than written: it will be created on the next connection (ADR-0004).
      setSaveState('saved')
      setBanner('離線中，這篇新筆記已存在本機，連線後自動建立。')
      return
    }

    const created = await createNote(loaded.pendingCreateId as string, source)
    setSaveState('saved')
    void refresh()
    navigate({ name: 'note', path: created })
  }

  // Autosave, and a draft on a shorter leash — the draft is what survives the OS killing
  // a backgrounded tab, whether or not the save itself can go through.
  useEffect(() => {
    if (!status.dirty || status.composing) return
    const timer = setTimeout(() => void save(), AUTOSAVE_MS)
    return () => clearTimeout(timer)
  }, [status.dirty, status.composing, save])

  useEffect(() => {
    if (!status.dirty || status.composing) return
    const timer = setTimeout(() => {
      const instance = editor.current
      const loaded = note.current
      if (!instance || !loaded) return
      if (loaded.pendingCreateId !== null) keepDraft(loaded.pendingCreateId, instance.currentSource())
      else saveDraft(loaded, instance.currentSource())
    }, DRAFT_MS)
    return () => clearTimeout(timer)
  }, [status.dirty, status.composing])

  useEffect(() => {
    const onHide = (): void => {
      if (document.visibilityState === 'hidden') void save()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [save])

  // --- actions -------------------------------------------------------------

  const pinned = path !== undefined && app.pins.includes(path)

  const rename = async (): Promise<void> => {
    if (path === undefined || app.libraryId === null) return
    const next = prompt('新的檔名', noteTitle(path))
    if (next === null || next.trim() === '') return

    const folder = path.includes('/') ? `${path.slice(0, path.lastIndexOf('/'))}/` : ''
    const target = `${folder}${next.trim()}.md`
    await drive.moveFile(app.libraryId, path, target, note.current?.entryVersion ?? undefined)
    await refresh()
    navigate({ name: 'note', path: target })
  }

  const remove = async (): Promise<void> => {
    if (path === undefined || app.libraryId === null) return
    if (!confirm(`刪除「${noteTitle(path)}」？`)) return

    // `expected_entry_version` is required on delete — the one endpoint where it is.
    await drive.deleteFile(app.libraryId, path, note.current?.entryVersion ?? 1)
    await refresh()
    navigate({ name: 'home' })
  }

  const discard = (): void => {
    if (draftId !== undefined) discardDraft(draftId)
    navigate({ name: 'home' })
  }

  return (
    <div className="view note-view">
      <header className="bar">
        <a className="bar-button" href="#/" aria-label="返回">
          ←
        </a>
        <h1 className="bar-title">{title}</h1>
        <span className={`save-state save-${saveState}`}>{describe(saveState, status)}</span>
        {path !== undefined && (
          <button
            type="button"
            className="bar-button"
            aria-label={pinned ? '取消釘選' : '釘選'}
            aria-pressed={pinned}
            onClick={() => void togglePin(path)}
          >
            {pinned ? '★' : '☆'}
          </button>
        )}
      </header>

      {(app.notice ?? banner) !== null && (
        <p className="banner" role="status" onClick={() => notice(null)}>
          {app.notice ?? banner}
        </p>
      )}
      {failure !== null && (
        <p className="banner banner-error" role="alert">
          {failure}
        </p>
      )}

      <EditorHost onReady={onReady} />

      <footer className="note-actions">
        <button type="button" onClick={() => void save()} disabled={!status.dirty}>
          儲存
        </button>
        {path !== undefined ? (
          <>
            <button type="button" onClick={() => void rename()}>
              重新命名
            </button>
            <button type="button" className="danger" onClick={() => void remove()}>
              刪除
            </button>
          </>
        ) : (
          <button type="button" className="danger" onClick={discard}>
            丟棄
          </button>
        )}
      </footer>
    </div>
  )
}

function describe(state: SaveState, status: EditorStatus): string {
  if (status.composing) return '組字中'
  if (!status.editable) return '唯讀'
  if (state === 'saving') return '儲存中…'
  if (state === 'failed') return '儲存失敗'
  return status.dirty ? '未儲存' : '已儲存'
}
