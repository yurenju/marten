import { API_BASE } from '../drive/client'

/**
 * OAuth 2.1 device authorization grant (RFC 8628) against api.wspc.ai (ADR-0010).
 *
 * Three things about this provider are easy to get wrong, all confirmed against the live
 * metadata document (docs/drive-api.md):
 *
 * 1. The endpoints live under `/auth/oauth/...`, not `/oauth/...`.
 * 2. Requests are **JSON**, not `application/x-www-form-urlencoded` as in most OAuth
 *    deployments — including the device and token endpoints.
 * 3. The user-facing half of the flow is on `app.wspc.ai`, a different host from the API.
 *    Only the browser ever goes there; marten only ever talks to `api.wspc.ai`.
 */

export type AuthorizationServer = {
  readonly device_authorization_endpoint: string
  readonly token_endpoint: string
  readonly registration_endpoint?: string
}

/**
 * Used when the metadata document cannot be fetched — offline, or a cold start on a
 * flaky mobile connection. These are the live values; discovery still runs first so a
 * server-side change is picked up without a release.
 */
const FALLBACK: AuthorizationServer = {
  device_authorization_endpoint: `${API_BASE}/auth/oauth/device`,
  token_endpoint: `${API_BASE}/auth/oauth/token`,
  registration_endpoint: `${API_BASE}/auth/oauth/register`,
}

/** The only scope wspc offers. It grants root over email, calendar, todo and billing. */
export const SCOPE = 'wspc:full'

/** RFC 8628 defaults, for a server that omits them. */
const DEFAULT_INTERVAL_SECONDS = 5
const DEFAULT_EXPIRES_IN_SECONDS = 600

/** What `slow_down` costs, per RFC 8628 §3.5. */
const SLOW_DOWN_STEP_MS = 5000

export async function discover(): Promise<AuthorizationServer> {
  try {
    const response = await fetch(`${API_BASE}/.well-known/oauth-authorization-server`)
    if (!response.ok) return FALLBACK
    const metadata = (await response.json()) as Partial<AuthorizationServer>
    return {
      device_authorization_endpoint:
        metadata.device_authorization_endpoint ?? FALLBACK.device_authorization_endpoint,
      token_endpoint: metadata.token_endpoint ?? FALLBACK.token_endpoint,
      registration_endpoint: metadata.registration_endpoint ?? FALLBACK.registration_endpoint,
    }
  } catch {
    return FALLBACK
  }
}

/**
 * RFC 7591 dynamic registration.
 *
 * Unlike the redirect-based grant this replaced, the resulting client is bound to nothing
 * about this deployment: no redirect_uri, so no origin, so no base path. The `oob` URI is
 * the placeholder RFC 8628 clients register when they have no redirect at all (ADR-0010).
 */
export async function register(server: AuthorizationServer): Promise<string> {
  const endpoint = server.registration_endpoint ?? FALLBACK.registration_endpoint
  const response = await fetch(endpoint as string, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'marten',
      redirect_uris: ['urn:ietf:wg:oauth:2.0:oob'],
      grant_types: ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'],
      token_endpoint_auth_method: 'none',
      scope: SCOPE,
    }),
  })
  if (!response.ok) {
    throw new Error(`client registration failed: ${response.status} ${await response.text()}`)
  }
  const body = (await response.json()) as { client_id?: string }
  if (typeof body.client_id !== 'string') throw new Error('client registration returned no client_id')
  return body.client_id
}

export type DeviceAuthorization = {
  /** The secret half — polled for, never shown. */
  readonly deviceCode: string
  /** The half the user reads off this screen and checks against the approval page. */
  readonly userCode: string
  readonly verificationUri: string
  /** The same page with `user_code` pre-filled, so a phone user need not retype it. */
  readonly verificationUriComplete: string
  readonly expiresIn: number
  readonly interval: number
}

export async function startDeviceAuthorization(
  server: AuthorizationServer,
  clientId: string,
): Promise<DeviceAuthorization> {
  const response = await fetch(server.device_authorization_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, scope: SCOPE }),
  })
  if (!response.ok) {
    throw new Error(`device authorization failed: ${response.status} ${await response.text()}`)
  }

  const body = (await response.json()) as {
    device_code?: string
    user_code?: string
    verification_uri?: string
    verification_uri_complete?: string
    expires_in?: number
    interval?: number
  }
  if (typeof body.device_code !== 'string' || typeof body.user_code !== 'string') {
    throw new Error('device authorization returned no code')
  }

  const verificationUri = body.verification_uri ?? ''
  return {
    deviceCode: body.device_code,
    userCode: body.user_code,
    verificationUri,
    verificationUriComplete: body.verification_uri_complete ?? verificationUri,
    expiresIn: body.expires_in ?? DEFAULT_EXPIRES_IN_SECONDS,
    interval: body.interval ?? DEFAULT_INTERVAL_SECONDS,
  }
}

export type TokenResponse = {
  readonly access_token: string
  readonly refresh_token?: string
  readonly expires_in?: number
}

/** Why a device login stopped, for a UI that has to say something useful about it. */
export type DeviceFlowReason = 'expired_token' | 'access_denied' | 'cancelled' | 'failed'

export class DeviceFlowError extends Error {
  constructor(
    readonly reason: DeviceFlowReason,
    message: string,
  ) {
    super(message)
    this.name = 'DeviceFlowError'
  }
}

/** Diagnostics. What the user reads is chosen by the sign-in screen from `reason`. */
const MESSAGES: Record<DeviceFlowReason, string> = {
  expired_token: 'the user code expired',
  access_denied: 'the user denied the request',
  cancelled: 'the login was cancelled',
  failed: 'the authorization server refused the request',
}

function fail(reason: DeviceFlowReason, detail?: string): DeviceFlowError {
  return new DeviceFlowError(reason, detail ? `${MESSAGES[reason]}: ${detail}` : MESSAGES[reason])
}

/**
 * One poll. `pending` and `slow_down` are outcomes rather than errors — they are the
 * normal state of a device flow for as long as the user is still reading the code.
 */
export type PollOutcome =
  | { readonly status: 'ready'; readonly tokens: TokenResponse }
  | { readonly status: 'pending' }
  | { readonly status: 'slow_down' }

export async function requestDeviceToken(
  server: AuthorizationServer,
  params: { deviceCode: string; clientId: string },
): Promise<PollOutcome> {
  const response = await fetch(server.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: params.deviceCode,
      client_id: params.clientId,
    }),
  })

  if (response.ok) return { status: 'ready', tokens: (await response.json()) as TokenResponse }

  // A gateway hiccup partway through a ten-minute wait is not a reason to make the user
  // start over; the deadline in awaitDeviceToken bounds how long this can go on for.
  if (response.status >= 500) return { status: 'pending' }

  const error = await errorCode(response)
  switch (error) {
    case 'authorization_pending':
      return { status: 'pending' }
    case 'slow_down':
      return { status: 'slow_down' }
    case 'expired_token':
      throw fail('expired_token')
    case 'access_denied':
      throw fail('access_denied')
    default:
      throw fail('failed', error)
  }
}

async function errorCode(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown }
    if (typeof body.error === 'string') return body.error
  } catch {
    // Fall through: a body that is not JSON tells us nothing beyond the status.
  }
  return String(response.status)
}

export type PollClock = {
  sleep?(ms: number): Promise<void>
  now?(): number
  signal?: AbortSignal
}

/**
 * Poll until the user approves, denies, or the code expires.
 *
 * The wait is rescheduled from the *current* interval each time rather than run off a
 * fixed timer, because `slow_down` moves it — a fixed `setInterval` would keep hammering
 * at the rate the server just asked us to back off from.
 */
export async function awaitDeviceToken(
  server: AuthorizationServer,
  params: { deviceCode: string; clientId: string; interval: number; expiresAt: number },
  clock: PollClock = {},
): Promise<TokenResponse> {
  const sleep = clock.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const now = clock.now ?? Date.now

  let waitMs = params.interval * 1000
  for (;;) {
    await sleep(waitMs)
    if (clock.signal?.aborted === true) throw fail('cancelled')
    if (now() >= params.expiresAt) throw fail('expired_token')

    let outcome: PollOutcome
    try {
      outcome = await requestDeviceToken(server, params)
    } catch (cause) {
      // Same reasoning as the 5xx case: a dropped connection mid-wait is survivable, a
      // refusal from the authorization server is not.
      if (cause instanceof DeviceFlowError) throw cause
      outcome = { status: 'pending' }
    }

    if (outcome.status === 'ready') return outcome.tokens
    if (outcome.status === 'slow_down') waitMs += SLOW_DOWN_STEP_MS
  }
}

/** Refresh tokens rotate: the old one is dead the moment this resolves (ADR-0010). */
export async function refreshTokens(
  server: AuthorizationServer,
  params: { refreshToken: string; clientId: string },
): Promise<TokenResponse> {
  const response = await fetch(server.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: params.refreshToken,
      client_id: params.clientId,
    }),
  })
  if (!response.ok) {
    throw new Error(`token refresh failed: ${response.status} ${await response.text()}`)
  }
  return (await response.json()) as TokenResponse
}
