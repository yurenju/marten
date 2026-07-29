import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DeviceFlowError,
  awaitDeviceToken,
  discover,
  register,
  requestDeviceToken,
  startDeviceAuthorization,
  type AuthorizationServer,
} from './oauth'

type Call = { url: string; init: RequestInit }

/** A fetch stub that replays a queue of responses and records what it was asked for. */
function stubFetch(responses: Response[]): { calls: Call[]; fetch: typeof globalThis.fetch } {
  const calls: Call[] = []
  const queue = [...responses]
  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init })
    const next = queue.shift()
    if (!next) throw new Error(`unexpected request: ${String(input)}`)
    return next
  }) as typeof globalThis.fetch
  return { calls, fetch }
}

const json = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  })

const SERVER: AuthorizationServer = {
  device_authorization_endpoint: 'https://api.wspc.ai/auth/oauth/device',
  token_endpoint: 'https://api.wspc.ai/auth/oauth/token',
  registration_endpoint: 'https://api.wspc.ai/auth/oauth/register',
}

let calls: Call[]

function withResponses(responses: Response[]): void {
  const stub = stubFetch(responses)
  calls = stub.calls
  vi.stubGlobal('fetch', stub.fetch)
}

function bodyOf(call: Call | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body)) as Record<string, unknown>
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

describe('discover', () => {
  it('takes the device endpoint from the metadata document', async () => {
    withResponses([
      json({
        device_authorization_endpoint: 'https://api.wspc.ai/auth/oauth/device',
        token_endpoint: 'https://api.wspc.ai/auth/oauth/token',
        registration_endpoint: 'https://api.wspc.ai/auth/oauth/register',
      }),
    ])

    expect((await discover()).device_authorization_endpoint).toBe('https://api.wspc.ai/auth/oauth/device')
  })

  it('falls back to the live values when the document cannot be fetched', async () => {
    vi.stubGlobal(
      'fetch',
      (() => Promise.reject(new Error('offline'))) as unknown as typeof globalThis.fetch,
    )

    const server = await discover()
    expect(server.device_authorization_endpoint).toBe('https://api.wspc.ai/auth/oauth/device')
    expect(server.token_endpoint).toBe('https://api.wspc.ai/auth/oauth/token')
  })
})

describe('register', () => {
  it('registers for the device_code grant, not a redirect', async () => {
    withResponses([json({ client_id: 'client_01TEST' })])

    expect(await register(SERVER)).toBe('client_01TEST')

    const body = bodyOf(calls[0])
    expect(body.grant_types).toEqual(['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'])
    // No browser redirect is involved, so there is no origin to bind the client to.
    expect(body.redirect_uris).toEqual(['urn:ietf:wg:oauth:2.0:oob'])
    expect(body.token_endpoint_auth_method).toBe('none')
  })

  it('reports a refused registration rather than returning nothing', async () => {
    withResponses([json({ error: 'invalid_client_metadata' }, { status: 400 })])

    await expect(register(SERVER)).rejects.toThrow(/registration failed/)
  })
})

describe('startDeviceAuthorization', () => {
  it('asks for a user code and reports what the user has to do', async () => {
    withResponses([
      json({
        device_code: 'dev-code',
        user_code: 'CKBT-FKRH',
        verification_uri: 'https://app.wspc.ai/device',
        verification_uri_complete: 'https://app.wspc.ai/device?user_code=CKBT-FKRH',
        expires_in: 600,
        interval: 5,
      }),
    ])

    const authorization = await startDeviceAuthorization(SERVER, 'client_01TEST')

    expect(calls[0]?.url).toBe('https://api.wspc.ai/auth/oauth/device')
    expect(bodyOf(calls[0])).toEqual({ client_id: 'client_01TEST', scope: 'wspc:full' })
    expect(authorization).toEqual({
      deviceCode: 'dev-code',
      userCode: 'CKBT-FKRH',
      verificationUri: 'https://app.wspc.ai/device',
      verificationUriComplete: 'https://app.wspc.ai/device?user_code=CKBT-FKRH',
      expiresIn: 600,
      interval: 5,
    })
  })

  it('supplies the defaults RFC 8628 makes optional', async () => {
    withResponses([
      json({
        device_code: 'dev-code',
        user_code: 'CKBT-FKRH',
        verification_uri: 'https://app.wspc.ai/device',
      }),
    ])

    const authorization = await startDeviceAuthorization(SERVER, 'client_01TEST')

    expect(authorization.interval).toBe(5)
    expect(authorization.expiresIn).toBe(600)
    // Without the pre-filled URL the user has to type the code in by hand.
    expect(authorization.verificationUriComplete).toBe('https://app.wspc.ai/device')
  })
})

describe('requestDeviceToken', () => {
  const params = { deviceCode: 'dev-code', clientId: 'client_01TEST' }

  it('sends the device_code grant', async () => {
    withResponses([json({ access_token: 'at', refresh_token: 'rt', expires_in: 900 })])

    const outcome = await requestDeviceToken(SERVER, params)

    expect(bodyOf(calls[0])).toEqual({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: 'dev-code',
      client_id: 'client_01TEST',
    })
    expect(outcome).toEqual({ status: 'ready', tokens: { access_token: 'at', refresh_token: 'rt', expires_in: 900 } })
  })

  it('reads authorization_pending as "keep waiting", not as a failure', async () => {
    withResponses([json({ error: 'authorization_pending' }, { status: 400 })])

    expect(await requestDeviceToken(SERVER, params)).toEqual({ status: 'pending' })
  })

  it('reads slow_down as its own outcome', async () => {
    withResponses([json({ error: 'slow_down' }, { status: 400 })])

    expect(await requestDeviceToken(SERVER, params)).toEqual({ status: 'slow_down' })
  })

  it('raises the terminal errors', async () => {
    withResponses([json({ error: 'access_denied' }, { status: 400 })])
    await expect(requestDeviceToken(SERVER, params)).rejects.toMatchObject({ reason: 'access_denied' })

    withResponses([json({ error: 'expired_token' }, { status: 400 })])
    await expect(requestDeviceToken(SERVER, params)).rejects.toMatchObject({ reason: 'expired_token' })
  })

  it('treats an unrecognised failure as terminal rather than polling forever', async () => {
    withResponses([json({ error: 'invalid_client' }, { status: 400 })])

    await expect(requestDeviceToken(SERVER, params)).rejects.toBeInstanceOf(DeviceFlowError)
  })

  it('keeps waiting through a gateway hiccup instead of failing the login', async () => {
    withResponses([new Response('bad gateway', { status: 502 })])

    expect(await requestDeviceToken(SERVER, params)).toEqual({ status: 'pending' })
  })
})

describe('awaitDeviceToken', () => {
  const params = { deviceCode: 'dev-code', clientId: 'client_01TEST', interval: 5, expiresAt: 600_000 }

  /** Records what the loop waited for instead of actually waiting. */
  function recordingClock(): { waits: number[]; sleep: (ms: number) => Promise<void>; now: () => number } {
    const waits: number[] = []
    let clock = 0
    return {
      waits,
      sleep: (ms: number) => {
        waits.push(ms)
        clock += ms
        return Promise.resolve()
      },
      now: () => clock,
    }
  }

  it('waits one interval before the first poll, then polls at that interval', async () => {
    withResponses([
      json({ error: 'authorization_pending' }, { status: 400 }),
      json({ error: 'authorization_pending' }, { status: 400 }),
      json({ access_token: 'at' }),
    ])
    const clock = recordingClock()

    const tokens = await awaitDeviceToken(SERVER, params, clock)

    expect(tokens.access_token).toBe('at')
    expect(clock.waits).toEqual([5000, 5000, 5000])
  })

  it('adds five seconds to the interval each time the server says slow_down', async () => {
    withResponses([
      json({ error: 'slow_down' }, { status: 400 }),
      json({ error: 'authorization_pending' }, { status: 400 }),
      json({ error: 'slow_down' }, { status: 400 }),
      json({ access_token: 'at' }),
    ])
    const clock = recordingClock()

    await awaitDeviceToken(SERVER, params, clock)

    expect(clock.waits).toEqual([5000, 10_000, 10_000, 15_000])
  })

  it('gives up once the user code has expired instead of polling a dead code', async () => {
    withResponses(
      Array.from({ length: 200 }, () => json({ error: 'authorization_pending' }, { status: 400 })),
    )
    const clock = recordingClock()

    await expect(awaitDeviceToken(SERVER, { ...params, expiresAt: 12_000 }, clock)).rejects.toMatchObject({
      reason: 'expired_token',
    })
    // 5s, 10s, then 15s is past the deadline: two polls, no third.
    expect(clock.waits).toEqual([5000, 5000, 5000])
  })

  it('survives a dropped connection mid-wait', async () => {
    const queue = [json({ access_token: 'at' })]
    let first = true
    vi.stubGlobal('fetch', (async () => {
      if (first) {
        first = false
        throw new TypeError('Failed to fetch')
      }
      return queue.shift() as Response
    }) as unknown as typeof globalThis.fetch)

    const tokens = await awaitDeviceToken(SERVER, params, recordingClock())

    expect(tokens.access_token).toBe('at')
  })

  it('stops when the caller cancels', async () => {
    withResponses([json({ error: 'authorization_pending' }, { status: 400 })])
    const clock = recordingClock()
    const controller = new AbortController()

    const pending = awaitDeviceToken(SERVER, params, { ...clock, signal: controller.signal })
    controller.abort()

    await expect(pending).rejects.toMatchObject({ reason: 'cancelled' })
  })
})
