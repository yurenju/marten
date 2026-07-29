import { useEffect, useState } from 'react'
import { DeviceFlowError, beginDeviceLogin, type DeviceLogin } from './auth/session'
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

/**
 * The device flow's user-facing half (ADR-0010).
 *
 * Nothing here navigates away: the approval page opens in a separate tab, so an unsaved
 * draft in the editor behind this screen survives a re-login. Success is not handled
 * locally — storing the tokens announces a session change and the store moves the app on.
 */
function SignIn(): React.JSX.Element {
  const [login, setLogin] = useState<DeviceLogin | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A login left polling in the background would keep asking for a code the user has
  // already walked away from.
  useEffect(() => () => login?.cancel(), [login])

  async function start(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const started = await beginDeviceLogin()
      setLogin(started)
      started.approved.catch((cause: unknown) => {
        setError(describe(cause))
        setLogin(null)
      })
    } catch (cause) {
      setError(describe(cause))
    } finally {
      setBusy(false)
    }
  }

  if (login !== null) {
    return (
      <div className="view splash">
        <h1>在 wspc 上核准</h1>
        <p>開啟授權頁面，確認上面顯示的是這組驗證碼：</p>
        {/* Shown so the user can check it against the approval page — that comparison is
            what stops a code phished from somewhere else being approved by mistake. */}
        <p className="user-code">{login.userCode}</p>
        <a className="primary" href={login.verificationUriComplete} target="_blank" rel="noopener noreferrer">
          開啟授權頁面
        </a>
        <p className="list-sub">
          或手動開啟 {login.verificationUri}
          <br />
          等待核准中… 驗證碼剩 <Countdown until={login.expiresAt} />
        </p>
        <button
          type="button"
          onClick={() => {
            login.cancel()
            setLogin(null)
          }}
        >
          取消
        </button>
      </div>
    )
  }

  return (
    <div className="view splash">
      <h1>marten</h1>
      <p>手機上的筆記，桌面上還是 Obsidian，同一批 markdown 檔案。</p>
      {error !== null && <p className="banner">{error}</p>}
      <button type="button" className="primary" disabled={busy} onClick={() => void start()}>
        {busy ? '取得驗證碼中…' : '以 wspc 帳號登入'}
      </button>
    </div>
  )
}

function Countdown({ until }: { until: number }): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const left = Math.max(0, Math.round((until - now) / 1000))
  return (
    <time>
      {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
    </time>
  )
}

function describe(error: unknown): string {
  if (error instanceof DeviceFlowError) {
    switch (error.reason) {
      case 'expired_token':
        return '驗證碼已過期，請重新登入'
      case 'access_denied':
        return '授權被拒絕'
      case 'cancelled':
        return '登入已取消'
      default:
        return '登入失敗，請再試一次'
    }
  }
  return error instanceof Error ? error.message : String(error)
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
