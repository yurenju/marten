import { describe, expect, it } from 'vitest'
import { codeChallenge, randomVerifier } from './pkce'

describe('randomVerifier', () => {
  it('produces a verifier of a legal length from the unreserved character set', () => {
    const verifier = randomVerifier()
    expect(verifier.length).toBeGreaterThanOrEqual(43)
    expect(verifier.length).toBeLessThanOrEqual(128)
    expect(verifier).toMatch(/^[A-Za-z0-9\-._~]+$/)
  })

  it('does not repeat itself', () => {
    const seen = new Set(Array.from({ length: 50 }, () => randomVerifier()))
    expect(seen.size).toBe(50)
  })
})

describe('codeChallenge', () => {
  it('matches the S256 test vector from RFC 7636', async () => {
    // `wspc` advertises S256 as the only code_challenge_method (docs/drive-api.md), so
    // getting this wrong fails the whole login, not just an edge case.
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
    expect(await codeChallenge(verifier)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it('emits base64url, with no padding', async () => {
    const challenge = await codeChallenge(randomVerifier())
    expect(challenge).toMatch(/^[A-Za-z0-9\-_]{43}$/)
  })
})
