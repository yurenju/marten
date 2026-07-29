import { useMemo } from 'react'
import { startDraft } from '../app/notes'
import { href, navigate } from '../app/routes'
import { useApp } from '../app/store'
import { baseName, listFolder } from '../library/tree'
import { NoteList } from './NoteList'

export function BrowseView({ folder }: { folder: string }): React.JSX.Element {
  const app = useApp()
  const listing = useMemo(() => listFolder(app.entries, folder), [app.entries, folder])

  const segments = folder === '' ? [] : folder.split('/')
  const parent = segments.slice(0, -1).join('/')

  const attachments = listing.files.filter((file) => !file.path.toLowerCase().endsWith('.md'))

  return (
    <div className="view">
      <header className="bar">
        <a className="bar-button" href={folder === '' ? '#/' : href({ name: 'browse', folder: parent })} aria-label="返回">
          ←
        </a>
        <h1 className="bar-title">{folder === '' ? '全部筆記' : baseName(folder)}</h1>
      </header>

      <nav className="crumbs" aria-label="路徑">
        <a href={href({ name: 'browse', folder: '' })}>根目錄</a>
        {segments.map((segment, index) => (
          <a key={segment + String(index)} href={href({ name: 'browse', folder: segments.slice(0, index + 1).join('/') })}>
            {segment}
          </a>
        ))}
      </nav>

      {listing.folders.length > 0 && (
        <ul className="list">
          {listing.folders.map((child) => (
            <li key={child}>
              <a href={href({ name: 'browse', folder: child })}>
                <span className="list-title">📁 {baseName(child)}</span>
              </a>
            </li>
          ))}
        </ul>
      )}

      <NoteList entries={listing.notes} />

      {attachments.length > 0 && (
        <section className="section">
          {/* Not every File is a Note: attachments are shown but not openable here. */}
          <h2>附件</h2>
          <ul className="list">
            {attachments.map((file) => (
              <li key={file.path}>
                <span className="list-title muted">{baseName(file.path)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <button
        type="button"
        className="fab"
        aria-label="在這個資料夾新增筆記"
        onClick={() => navigate({ name: 'draft', id: startDraft(folder).id })}
      >
        ＋
      </button>
    </div>
  )
}
