import { chooseLibrary, createLibrary, leave, useApp } from '../app/store'
import { pendingCreates } from '../sync/offline'
import { cachedPaths } from '../storage/notecache'

export function SettingsView(): React.JSX.Element {
  const app = useApp()
  const pending = pendingCreates()

  return (
    <div className="view">
      <header className="bar">
        <a className="bar-button" href="#/" aria-label="返回">
          ←
        </a>
        <h1 className="bar-title">設定</h1>
      </header>

      <section className="section">
        <h2>Library</h2>
        <ul className="list">
          {app.libraries.map((library) => (
            <li key={library.id}>
              <button
                type="button"
                className={library.id === app.libraryId ? 'row row-selected' : 'row'}
                onClick={() => void chooseLibrary(library.id)}
              >
                <span className="list-title">{library.name}</span>
                <span className="list-sub">
                  {library.id} · {library.file_count ?? '?'} 個檔案
                </span>
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => {
            const name = prompt('新 Library 的名稱')
            if (name !== null && name.trim() !== '') void createLibrary(name.trim())
          }}
        >
          新增 Library
        </button>
      </section>

      <section className="section">
        <h2>離線</h2>
        <p className="empty">
          已快取 {cachedPaths().length} 篇筆記可離線閱讀；
          {pending.length > 0 ? `${String(pending.length)} 篇待建立的新筆記等待連線。` : '沒有待建立的新筆記。'}
        </p>
        <p className="empty">
          離線時可以新增筆記，既有筆記會切成唯讀——它們有第二個寫入者，合併需要連線。
        </p>
      </section>

      <section className="section">
        <h2>帳號</h2>
        {/* The token is `wspc:full`: root over email, calendar, todo and billing, held in
            a phone browser. Accepted (ADR-0006), but worth stating out loud. */}
        <p className="empty">marten 取得的授權範圍是 wspc:full，等同 wspc 帳號的完整權限。</p>
        <button type="button" className="danger" onClick={leave}>
          登出
        </button>
      </section>
    </div>
  )
}
