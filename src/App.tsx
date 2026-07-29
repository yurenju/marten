import { useEffect, useState } from 'react'
import { signIn } from './auth/session'
import { bootstrap, chooseLibrary, createLibrary, useApp } from './app/store'
import { useRoute } from './app/routes'
import { BrowseView } from './ui/BrowseView'
import { HomeView } from './ui/HomeView'
import { NoteView } from './ui/NoteView'
import { SettingsView } from './ui/SettingsView'

export function App(): React.JSX.Element {
  const app = useApp()
  const route = useRoute()

  useEffect(() => {
    void bootstrap()
  }, [])

  if (app.phase === 'starting') return <Splash>載入中…</Splash>
  if (app.phase === 'signed-out') return <SignIn />
  if (app.phase === 'error') return <Splash>{app.error ?? '發生錯誤'}</Splash>
  if (app.phase === 'no-library') return <LibraryPicker />

  switch (route.name) {
    case 'note':
      // Keyed by path so switching Notes remounts the editor rather than reusing it.
      return <NoteView key={route.path} path={route.path} />
    case 'draft':
      return <NoteView key={route.id} draftId={route.id} />
    case 'browse':
      return <BrowseView folder={route.folder} />
    case 'settings':
      return <SettingsView />
    default:
      return <HomeView />
  }
}

function Splash({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="view splash">
      <p>{children}</p>
    </div>
  )
}

function SignIn(): React.JSX.Element {
  const [busy, setBusy] = useState(false)

  return (
    <div className="view splash">
      <h1>marten</h1>
      <p>手機上的筆記，桌面上還是 Obsidian，同一批 markdown 檔案。</p>
      <button
        type="button"
        className="primary"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          // Leaves the page: authorization_code + PKCE, full-page redirect (ADR-0006).
          void signIn().catch(() => setBusy(false))
        }}
      >
        以 wspc 帳號登入
      </button>
    </div>
  )
}

function LibraryPicker(): React.JSX.Element {
  const app = useApp()

  return (
    <div className="view splash">
      <h1>選一個 Library</h1>
      {/* A Library is this app's storage unit; the same one opens as a vault in Obsidian. */}
      <ul className="list">
        {app.libraries.map((library) => (
          <li key={library.id}>
            <button type="button" className="row" onClick={() => void chooseLibrary(library.id)}>
              <span className="list-title">{library.name}</span>
              <span className="list-sub">{library.file_count ?? 0} 個檔案</span>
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
        建立新的 Library
      </button>
    </div>
  )
}
