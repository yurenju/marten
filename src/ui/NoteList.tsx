import { href } from '../app/routes'
import type { FileEntry } from '../drive/types'
import { folderOf, noteTitle } from '../library/tree'

const formatter = new Intl.DateTimeFormat('zh-Hant', { dateStyle: 'short', timeStyle: 'short' })

export function NoteList({ entries }: { entries: readonly FileEntry[] }): React.JSX.Element {
  if (entries.length === 0) return <p className="empty">沒有筆記。</p>

  return (
    <ul className="list">
      {entries.map((entry) => (
        <li key={entry.id || entry.path}>
          <a href={href({ name: 'note', path: entry.path })}>
            <span className="list-title">{noteTitle(entry.path)}</span>
            <span className="list-sub">
              {folderOf(entry.path) || '根目錄'} · {when(entry.updated_at)}
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

function when(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : formatter.format(date)
}
