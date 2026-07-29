import { API_BASE } from '../drive/client'

/**
 * OAuth 2.1 authorization_code + PKCE against api.wspc.ai (ADR-0006).
 *
 * Two things about this provider are easy to get wrong, both confirmed against the live
 * metadata document (docs/drive-api.md):
 *
 * 1. The endpoints live under `/auth/oauth/...`, not `/oauth/...`.
 * 2. Requests are **JSON**, not `application/x-www-form-urlencoded` as in most OAuth
 *    deployments.
 */

export type AuthorizationServer = {
  readonly authorization_endpoint: string
  readonly token_endpoint: string
  readonly registration_endpoint?: string
}

/**
 * Used when the metadata document cannot be fetched — offline, or a cold start on a
 * flaky mobile connection. These are the live values; discovery still runs first so a
 * server-side change is picked up without a release.
 */
const FALLBACK: AuthorizationServer = {
  authorization_endpoint: 'https://app.wspc.ai/authorize',
  token_endpoint: `${API_BASE}/auth/oauth/token`,
  registration_endpoint: `${API_BASE}/auth/oauth/register`,
}

/** The only scope wspc offers. It grants root over email, calendar, todo and billing. */
export const SCOPE = 'wspc:full'

export async function discover(): Promise<AuthorizationServer> {
  try {
    const response = await fetch(`${API_BASE}/.well-known/oauth-authorization-server`)
    if (!response.ok) return FALLBACK
    const metadata = (await response.json()) as Partial<AuthorizationServer>
    return {
      authorization_endpoint: metadata.authorization_endpoint ?? FALLBACK.authorization_endpoint,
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
 * The client id is bound to this origin's redirect_uri, which is pinned to the GitHub
 * Pages base path. Changing `base` invalidates the registration along with the service
 * worker scope and the bundler's asset paths — the three move together (ADR-0006).
 */
export async function register(server: AuthorizationServer, redirectUri: string): Promise<string> {
  const endpoint = server.registration_endpoint ?? FALLBACK.registration_endpoint
  const response = await fetch(endpoint as string, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'marten',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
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

export type TokenResponse = {
  readonly access_token: string
  readonly refresh_token?: string
  readonly expires_in?: number
}

async function postToken(server: AuthorizationServer, body: Record<string, string>): Promise<TokenResponse> {
  const response = await fetch(server.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw new Error(`token request failed: ${response.status} ${await response.text()}`)
  }
  return (await response.json()) as TokenResponse
}

export function exchangeCode(
  server: AuthorizationServer,
  params: { code: string; verifier: string; clientId: string; redirectUri: string },
): Promise<TokenResponse> {
  return postToken(server, {
    grant_type: 'authorization_code',
    code: params.code,
    code_verifier: params.verifier,
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
  })
}

/** Refresh tokens rotate: the old one is dead the moment this resolves (ADR-0006). */
export function refreshTokens(
  server: AuthorizationServer,
  params: { refreshToken: string; clientId: string },
): Promise<TokenResponse> {
  return postToken(server, {
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
    client_id: params.clientId,
  })
}

export function authorizeUrl(
  server: AuthorizationServer,
  params: { clientId: string; redirectUri: string; challenge: string; state: string },
): string {
  const url = new URL(server.authorization_endpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', params.clientId)
  url.searchParams.set('redirect_uri', params.redirectUri)
  url.searchParams.set('scope', SCOPE)
  url.searchParams.set('state', params.state)
  url.searchParams.set('code_challenge', params.challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}
