import { readJson, remove, writeJson } from '../storage/local'
import {
  authorizeUrl,
  discover,
  exchangeCode,
  refreshTokens,
  register,
  type AuthorizationServer,
} from './oauth'
import { codeChallenge, randomState, randomVerifier } from './pkce'

type Tokens = {
  readonly accessToken: string
  readonly refreshToken: string | null
  /** Epoch milliseconds. */
  readonly expiresAt: number
}

type PendingLogin = { readonly verifier: string; readonly state: string }

const TOKENS_KEY = 'auth.tokens'
const CLIENT_KEY = 'auth.client'
const PENDING_KEY = 'auth.pending'
const LOCK_KEY = 'auth.refreshing'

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

/**
 * The redirect target, and the one string that has to agree with three other places:
 * the bundler's `base`, the service worker scope, and the registered `redirect_uri`
 * (ADR-0006). Hash routing keeps the path clean — the authorization code comes back in
 * the query string, which does not collide with the fragment.
 */
export function redirectUri(): string {
  return new URL(import.meta.env.BASE_URL, location.origin).toString()
}

async function clientId(server: AuthorizationServer): Promise<string> {
  const uri = redirectUri()
  const cached = readJson<{ id: string; redirectUri: string } | null>(CLIENT_KEY, null)
  if (cached && cached.redirectUri === uri) return cached.id

  const id = await register(server, uri)
  writeJson(CLIENT_KEY, { id, redirectUri: uri })
  return id
}

/** Leaves the page: full-page redirect to the authorization server. */
export async function signIn(): Promise<void> {
  const server = await discover()
  const id = await clientId(server)
  const verifier = randomVerifier()
  const state = randomState()

  writeJson(PENDING_KEY, { verifier, state } satisfies PendingLogin)
  location.assign(authorizeUrl(server, { clientId: id, redirectUri: redirectUri(), challenge: await codeChallenge(verifier), state }))
}

export function signOut(): void {
  remove(TOKENS_KEY)
  announce()
}

/**
 * Finish a login if this page load is the redirect back. Returns true if it was.
 *
 * The code and state are stripped from the URL afterwards so a reload — or a stray
 * bookmark — does not replay a spent authorization code.
 */
export async function completeSignIn(): Promise<boolean> {
  const params = new URLSearchParams(location.search)
  const code = params.get('code')
  const state = params.get('state')
  if (code === null) return false

  const pending = readJson<PendingLogin | null>(PENDING_KEY, null)
  remove(PENDING_KEY)
  history.replaceState(null, '', location.pathname + location.hash)

  if (!pending || pending.state !== state) throw new Error('login state did not match; start again')

  const server = await discover()
  const response = await exchangeCode(server, {
    code,
    verifier: pending.verifier,
    clientId: await clientId(server),
    redirectUri: redirectUri(),
  })

  store(response.access_token, response.refresh_token ?? null, response.expires_in)
  return true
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
 * de-duplicates within a tab and the lock that de-duplicates across them (ADR-0006).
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
