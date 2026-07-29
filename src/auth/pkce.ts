/**
 * PKCE, S256 only.
 *
 * `code_challenge_methods_supported` on api.wspc.ai is exactly `["S256"]` and
 * `token_endpoint_auth_methods_supported` is exactly `["none"]` (docs/drive-api.md), so
 * marten is a public client with no secret to protect — the verifier is the only thing
 * standing between an intercepted authorization code and a `wspc:full` token.
 */

const UNRESERVED = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'

/** A 64-character verifier, comfortably inside RFC 7636's 43–128 range. */
export function randomVerifier(length = 64): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  let out = ''
  for (const byte of bytes) out += UNRESERVED[byte % UNRESERVED.length]
  return out
}

export async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64Url(new Uint8Array(digest))
}

export function base64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Opaque value tying the redirect back to the request that started it. */
export function randomState(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(16)))
}
