import { useEffect, useMemo, useState } from 'react'
import { startDraft } from '../app/notes'
import { href, navigate } from '../app/routes'
import { notice, refresh, useApp } from '../app/store'
import { searchCachedContent, searchNotes } from '../library/search'
import { noteTitle, recentNotes } from '../library/tree'
import { cachedContent } from '../storage/notecache'
import { NoteList } from './NoteList'

export function HomeView(): React.JSX.Element {
  const app = useApp()
  const [query, setQuery] = useState('')

  // Coming back here means the message about the last save has been seen.
  useEffect(() => notice(null), [])

  const hits = useMemo(() => searchNotes(app.entries, query), [app.entries, query])
  const inContent = useMemo(
    () =>
      query.trim() === ''
        ? []
        : searchCachedContent(cachedContent(), query).filter(
            (hit) => !hits.some((path) => path.entry.path === hit.path),
          ),
    [query, hits],
  )

  const recent = useMemo(() => recentNotes(app.entries), [app.entries])
  const pinned = useMemo(
    () => app.entries.filter((entry) => app.pins.includes(entry.path)),
    [app.entries, app.pins],
  )

  const searching = query.trim() !== ''

  return (
    <div className="view">
      <header className="bar">
        <h1 className="bar-title">marten</h1>
        {!app.online && <span className="chip chip-offline">離線</span>}
        <button
          type="button"
          className="bar-button"
          onClick={() => void refresh()}
          disabled={app.refreshing}
          aria-label="重新整理"
        >
          ⟳
        </button>
        <a className="bar-button" href={href({ name: 'settings' })} aria-label="設定">
          ⚙
        </a>
      </header>

      <div className="search">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜尋檔名"
          aria-label="搜尋檔名"
        />
      </div>

      {searching ? (
        <>
          <Section title={`檔名符合（${hits.length}）`}>
            <NoteList entries={hits.map((hit) => hit.entry)} />
          </Section>
          {/*
            Content matching only covers Notes that have been opened before. ADR-0002
            accepts that "I remember writing it but not what I called it" is unanswerable
            in v1; pretending otherwise would be worse than saying so.
          */}
          <Section title={`已下載內容符合（${inContent.length}）`}>
            {inContent.length === 0 ? (
              <p className="empty">只有開啟過的筆記會比對內容。</p>
            ) : (
              <ul className="list">
                {inContent.map((hit) => (
                  <li key={hit.path}>
                    <a href={href({ name: 'note', path: hit.path })}>
                      <span className="list-title">{noteTitle(hit.path)}</span>
                      <span className="list-sub">{hit.excerpt}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      ) : (
        <>
          {pinned.length > 0 && (
            <Section title="釘選">
              <NoteList entries={pinned} />
            </Section>
          )}
          {/* "Recent" means recently modified, straight from the manifest — so an edit
              made in desktop Obsidian this morning is at the top here (ADR-0007). */}
          <Section title="最近修改">
            <NoteList entries={recent} />
          </Section>
          <p className="browse-link">
            <a href={href({ name: 'browse', folder: '' })}>瀏覽全部資料夾 →</a>
          </p>
        </>
      )}

      <button
        type="button"
        className="fab"
        aria-label="新增筆記"
        onClick={() => navigate({ name: 'draft', id: startDraft('').id })}
      >
        ＋
      </button>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section className="section">
      <h2>{title}</h2>
      {children}
    </section>
  )
}
