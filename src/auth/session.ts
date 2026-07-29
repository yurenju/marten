import { readJson, remove, writeJson } from '../storage/local'
import {
  DeviceFlowError,
  awaitDeviceToken,
  discover,
  refreshTokens,
  register,
  startDeviceAuthorization,
  type AuthorizationServer,
} from './oauth'

type Tokens = {
  readonly accessToken: string
  readonly refreshToken: string | null
  /** Epoch milliseconds. */
  readonly expiresAt: number
}

/**
 * The registration is cached, but only for the grant it was made under. A client
 * registered for the redirect-based grant marten used before ADR-0010 cannot start a
 * device flow, and a stale one in localStorage would otherwise fail every login on an
 * upgraded install with no way for the user to clear it.
 */
type Registration = { readonly id: string; readonly grant: 'device_code' }

const TOKENS_KEY = 'auth.tokens'
const CLIENT_KEY = 'auth.client'
const LOCK_KEY = 'auth.refreshing'
/** Left behind by the redirect flow ADR-0010 replaced. */
const LEGACY_PENDING_KEY = 'auth.pending'

/** Access tokens last 15 minutes; refresh a minute early rather than on a 401. */
const EARLY_REFRESH_MS = 60_000
const LOCK_TIMEOUT_MS = 15_000

const listeners = new Set<() => void>()

export function onSessionChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function announce(): void {
  for (const listener of listeners) listener()
}

function tokens(): Tokens | null {
  return readJson<Tokens | null>(TOKENS_KEY, null)
}

export function isSignedIn(): boolean {
  return tokens() !== null
}

async function clientId(server: AuthorizationServer): Promise<string> {
  const cached = readJson<Registration | null>(CLIENT_KEY, null)
  if (cached?.grant === 'device_code') return cached.id

  const id = await register(server)
  writeJson(CLIENT_KEY, { id, grant: 'device_code' } satisfies Registration)
  return id
}

/**
 * A login in progress: what to show the user, and a promise for the part they do on
 * another screen.
 *
 * The two halves are deliberately separate. The user code has to be on screen *while*
 * polling happens — that is the whole shape of a device flow — so the call that starts
 * the login cannot be the call that waits for it.
 */
export type DeviceLogin = {
  /** Show this. The user checks it against the code on the approval page. */
  readonly userCode: string
  readonly verificationUri: string
  /** The approval page with the code already filled in. */
  readonly verificationUriComplete: string
  /** Epoch milliseconds; after this the code is dead and the flow has to restart. */
  readonly expiresAt: number
  /** Resolves once tokens are stored. Rejects with a DeviceFlowError otherwise. */
  readonly approved: Promise<void>
  cancel(): void
}

/**
 * Start a device login. Nothing about this navigates away from the page — the editor,
 * any draft, and the scroll position all survive it (ADR-0010).
 */
export async function beginDeviceLogin(): Promise<DeviceLogin> {
  remove(LEGACY_PENDING_KEY)

  const server = await discover()
  const id = await clientId(server)
  const authorization = await startDeviceAuthorization(server, id)
  const expiresAt = Date.now() + authorization.expiresIn * 1000

  const controller = new AbortController()
  const approved = awaitDeviceToken(
    server,
    { deviceCode: authorization.deviceCode, clientId: id, interval: authorization.interval, expiresAt },
    { signal: controller.signal },
  ).then((response) => {
    store(response.access_token, response.refresh_token ?? null, response.expires_in)
  })

  return {
    userCode: authorization.userCode,
    verificationUri: authorization.verificationUri,
    verificationUriComplete: authorization.verificationUriComplete,
    expiresAt,
    approved,
    cancel: () => controller.abort(),
  }
}

export function signOut(): void {
  remove(TOKENS_KEY)
  announce()
}

function store(accessToken: string, refreshToken: string | null, expiresIn = 900): void {
  writeJson(TOKENS_KEY, {
    accessToken,
    refreshToken,
    expiresAt: Date.now() + expiresIn * 1000,
  } satisfies Tokens)
  announce()
}

let inFlight: Promise<string> | null = null

/**
 * A valid access token, refreshing first if the current one is about to expire.
 *
 * Refresh tokens rotate — using one invalidates it immediately — so two concurrent
 * refreshes destroy each other's credentials and log the user out. Phones make that
 * likely: several tabs, all frozen and thawed together. Hence the promise that
 * de-duplicates within a tab and the lock that de-duplicates across them (ADR-0010).
 */
export async function accessToken(): Promise<string> {
  const current = tokens()
  if (!current) throw new Error('not signed in')
  if (Date.now() < current.expiresAt - EARLY_REFRESH_MS) return current.accessToken
  if (current.refreshToken === null) throw new Error('session expired')

  inFlight ??= refreshOnce(current.refreshToken).finally(() => {
    inFlight = null
  })
  return inFlight
}

async function refreshOnce(refreshToken: string): Promise<string> {
  const borrowed = await waitForAnotherTab()
  if (borrowed !== null) return borrowed

  writeJson(LOCK_KEY, { at: Date.now() })
  try {
    const server = await discover()
    const response = await refreshTokens(server, {
      refreshToken,
      clientId: await clientId(server),
    })
    store(response.access_token, response.refresh_token ?? refreshToken, response.expires_in)
    return response.access_token
  } catch (cause) {
    // A dead refresh token cannot be recovered from in place. Drop the session; the UI
    // sends the user through login again, and the local draft keeps their edits.
    signOut()
    throw cause
  } finally {
    remove(LOCK_KEY)
  }
}

/** If another tab is mid-refresh, wait for the token it stores rather than racing it. */
async function waitForAnotherTab(): Promise<string | null> {
  const lock = readJson<{ at: number } | null>(LOCK_KEY, null)
  if (!lock || Date.now() - lock.at > LOCK_TIMEOUT_MS) return null

  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    const fresh = tokens()
    if (fresh && Date.now() < fresh.expiresAt - EARLY_REFRESH_MS) return fresh.accessToken
    if (readJson<unknown>(LOCK_KEY, null) === null) return null
  }
  return null
}

export { DeviceFlowError }
