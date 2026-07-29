import type { Page, Route } from '@playwright/test'

/**
 * A stand-in for the Drive API, so the browser tests can exercise the real app — its
 * loading, saving and conflict paths — without an account or a network.
 *
 * It also records every write, which is how the fidelity tests assert on the exact bytes
 * that would have reached the Library.
 */
export const LIBRARY_ID = 'lib_01TESTTESTTESTTESTTEST'

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  // Without this the entry version and hash are unreadable from JS, and the whole
  // optimistic-locking strategy stops working (docs/drive-api.md).
  'access-control-expose-headers': '*',
}

export type StubFile = { text: string; entryVersion: number; updatedAt?: string }

/** What the stubbed device flow hands out, so a test can assert on the exact strings. */
export const DEVICE = {
  userCode: 'CKBT-FKRH',
  verificationUri: 'https://app.wspc.ai/device',
  verificationUriComplete: 'https://app.wspc.ai/device?user_code=CKBT-FKRH',
}

export type DriveStub = {
  files: Map<string, StubFile>
  writes: { path: string; text: string; expected: string | null }[]
  /** Set to make the next write answer 409, as a second writer would. */
  conflictOnce: (theirs: string) => void
  /**
   * Fail every request the way a lost connection does. `context.setOffline` would kill
   * the document load too, and what needs testing is the app's behaviour after the app is
   * already running.
   */
  setOffline: (offline: boolean) => void
  /** Approve the pending device login, as the user would on `app.wspc.ai`. */
  approveDevice: () => void
}

export type StubOptions = {
  /**
   * Default true: seed a session so a test can get straight to the Drive behaviour it is
   * about. Set false to exercise the device flow itself (ADR-0010).
   */
  signedIn?: boolean
}

export async function stubDrive(
  page: Page,
  initial: Record<string, string>,
  options: StubOptions = {},
): Promise<DriveStub> {
  const signedIn = options.signedIn ?? true
  const files = new Map<string, StubFile>(
    Object.entries(initial).map(([path, text]) => [path, { text, entryVersion: 1 }]),
  )
  const stub: DriveStub = {
    files,
    writes: [],
    conflictOnce: (theirs: string) => {
      pendingConflict = theirs
    },
    setOffline: (value: boolean) => {
      offline = value
    },
    approveDevice: () => {
      approved = true
    },
  }
  let pendingConflict: string | null = null
  let offline = false
  let approved = false

  await page.addInitScript(
    ([libraryId, seedSession]) => {
      if (seedSession === 'yes') {
        localStorage.setItem(
          'marten.auth.tokens',
          JSON.stringify({
            accessToken: 'test-token',
            refreshToken: 'test-refresh',
            expiresAt: Date.now() + 3_600_000,
          }),
        )
      }
      localStorage.setItem('marten.library', JSON.stringify(libraryId))
    },
    [LIBRARY_ID, signedIn ? 'yes' : 'no'],
  )

  await page.route('https://api.wspc.ai/**', async (route: Route) => {
    if (offline) {
      await route.abort('failed')
      return
    }

    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()

    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS })
      return
    }

    const json = (body: unknown, status = 200): Promise<void> =>
      route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) })

    // --- auth (ADR-0010) ---------------------------------------------------
    // The approval itself happens on app.wspc.ai, which no test ever loads; `approveDevice`
    // stands in for the user tapping the button there.

    if (url.pathname === '/.well-known/oauth-authorization-server') {
      await json({
        device_authorization_endpoint: 'https://api.wspc.ai/auth/oauth/device',
        token_endpoint: 'https://api.wspc.ai/auth/oauth/token',
        registration_endpoint: 'https://api.wspc.ai/auth/oauth/register',
      })
      return
    }

    if (url.pathname === '/auth/oauth/register') {
      await json({ client_id: 'client_01TESTTESTTESTTESTTEST' })
      return
    }

    if (url.pathname === '/auth/oauth/device') {
      await json({
        device_code: 'test-device-code',
        user_code: DEVICE.userCode,
        verification_uri: DEVICE.verificationUri,
        verification_uri_complete: DEVICE.verificationUriComplete,
        expires_in: 600,
        // The live server says 5; 1 keeps the browser test off a five-second wait.
        interval: 1,
      })
      return
    }

    if (url.pathname === '/auth/oauth/token') {
      if (!approved) {
        await json({ error: 'authorization_pending' }, 400)
        return
      }
      await json({ access_token: 'test-token', refresh_token: 'test-refresh', expires_in: 900 })
      return
    }

    if (url.pathname === '/drive/libraries') {
      await json({ libraries: [{ id: LIBRARY_ID, name: '測試 Library', version: 1, file_count: files.size }] })
      return
    }

    if (url.pathname.endsWith('/manifest')) {
      await json({
        library: { id: LIBRARY_ID, name: '測試 Library', version: 1 },
        entries: [...files.entries()].map(([path, file], index) => ({
          id: `file_${String(index)}`,
          path,
          kind: 'file',
          entry_version: file.entryVersion,
          size_bytes: new TextEncoder().encode(file.text).length,
          updated_at: file.updatedAt ?? `2026-07-${String(10 + index).padStart(2, '0')}T09:00:00Z`,
        })),
        next_cursor: null,
      })
      return
    }

    if (url.pathname.endsWith('/files/content')) {
      const path = url.searchParams.get('path') ?? ''

      if (method === 'GET') {
        const file = files.get(path)
        if (!file) {
          await json({ code: 'NOT_FOUND', message: path }, 404)
          return
        }
        await route.fulfill({
          status: 200,
          headers: {
            ...CORS,
            'content-type': 'application/octet-stream',
            'x-drive-entry-version': String(file.entryVersion),
          },
          body: file.text,
        })
        return
      }

      const text = request.postData() ?? ''
      stub.writes.push({ path, text, expected: url.searchParams.get('expected_entry_version') })

      if (pendingConflict !== null) {
        files.set(path, { text: pendingConflict, entryVersion: 9 })
        pendingConflict = null
        await json({ code: 'VERSION_CONFLICT', message: 'someone else wrote first' }, 409)
        return
      }

      const version = (files.get(path)?.entryVersion ?? 0) + 1
      files.set(path, { text, entryVersion: version })
      await route.fulfill({
        status: 200,
        headers: { ...CORS, 'x-drive-entry-version': String(version) },
        body: '',
      })
      return
    }

    await json({ code: 'NOT_FOUND', message: url.pathname }, 404)
  })

  return stub
}
