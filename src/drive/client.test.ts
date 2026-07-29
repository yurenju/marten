import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DriveClient } from './client'
import { DriveError } from './types'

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

const LIBRARY = 'lib_01JABCDEF'

let client: DriveClient
let calls: Call[]

function withResponses(responses: Response[]): void {
  const stub = stubFetch(responses)
  calls = stub.calls
  vi.stubGlobal('fetch', stub.fetch)
  client = new DriveClient({
    accessToken: async () => 'token-123',
    // No real waiting in unit tests; the retry schedule itself is asserted below.
    sleep: async () => {},
  })
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

describe('DriveClient requests', () => {
  it('sends the bearer token', async () => {
    withResponses([json({ library: {}, entries: [], next_cursor: null })])
    await client.manifest(LIBRARY)

    const headers = new Headers(calls[0]?.init.headers)
    expect(headers.get('authorization')).toBe('Bearer token-123')
  })

  it('carries the x-cb-drive bookmark forward once it has seen one', async () => {
    // The backend is D1 with replica lag: read a manifest after a write without the
    // bookmark and you can get the state from before the write (docs/drive-api.md).
    withResponses([
      json({ library: {}, entries: [], next_cursor: null }, { headers: { 'x-cb-drive': 'cb-1' } }),
      json({ library: {}, entries: [], next_cursor: null }),
    ])

    await client.manifest(LIBRARY)
    expect(new Headers(calls[0]?.init.headers).get('x-cb-drive')).toBe(null)

    await client.manifest(LIBRARY)
    expect(new Headers(calls[1]?.init.headers).get('x-cb-drive')).toBe('cb-1')
  })

  it('follows next_cursor until the manifest is exhausted', async () => {
    withResponses([
      json({ library: {}, entries: [{ path: 'a.md' }], next_cursor: 'c1' }),
      json({ library: {}, entries: [{ path: 'b.md' }], next_cursor: null }),
    ])

    const manifest = await client.manifest(LIBRARY)
    expect(manifest.entries.map((e) => e.path)).toEqual(['a.md', 'b.md'])
    expect(calls[1]?.url).toContain('cursor=c1')
  })

  it('retries a 429 and reports the wait it was told to take', async () => {
    const waits: number[] = []
    withResponses([
      json({ error: 'RATE_LIMITED' }, { status: 429, headers: { 'retry-after': '2' } }),
      json({ library: {}, entries: [], next_cursor: null }),
    ])
    client = new DriveClient({
      accessToken: async () => 'token-123',
      sleep: async (ms) => {
        waits.push(ms)
      },
    })

    await client.manifest(LIBRARY)
    expect(waits).toEqual([2000])
  })

  it('retries a 503 from a content upload — the only endpoint that returns one', async () => {
    withResponses([
      new Response('', { status: 503 }),
      new Response('', { status: 200, headers: { 'x-drive-entry-version': '4' } }),
    ])

    const result = await client.writeFile(LIBRARY, '筆記.md', '內容\n', 3)
    expect(result.entryVersion).toBe(4)
    expect(calls).toHaveLength(2)
  })

  it('gives up rather than retrying forever', async () => {
    withResponses(
      Array.from({ length: 4 }, () => json({ code: 'RATE_LIMITED' }, { status: 429 })),
    )
    await expect(client.manifest(LIBRARY)).rejects.toBeInstanceOf(DriveError)
    expect(calls).toHaveLength(4)
  })

  it('turns a 409 into a conflict a caller can branch on', async () => {
    withResponses([json({ code: 'VERSION_CONFLICT' }, { status: 409 })])

    const error = await client.writeFile(LIBRARY, '筆記.md', '內容\n', 1).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(DriveError)
    expect((error as DriveError).isConflict).toBe(true)
  })

  it('reports a failed connection as offline rather than as a server error', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
    client = new DriveClient({ accessToken: async () => 't', sleep: async () => {} })

    const error = await client.manifest(LIBRARY).catch((e: unknown) => e)
    expect((error as DriveError).isOffline).toBe(true)
  })
})

describe('DriveClient file content', () => {
  it('reads the entry version and hash out of the response headers', async () => {
    // These are only readable because CORS exposes them (`expose-headers: *`); without
    // that the whole sha256 comparison strategy is dead (docs/drive-api.md).
    withResponses([
      new Response('# 標題\n', {
        status: 200,
        headers: { 'x-drive-entry-version': '7', 'x-drive-content-sha256': 'abc123' },
      }),
    ])

    const file = await client.readFile(LIBRARY, '筆記.md')
    expect(file).toEqual({
      path: '筆記.md',
      text: '# 標題\n',
      entryVersion: 7,
      contentSha256: 'abc123',
    })
    expect(calls[0]?.url).toContain(`path=${encodeURIComponent('筆記.md')}`)
  })

  it('sends the expected entry version as a query parameter, not in the body', async () => {
    // PUT is the odd one out: optimistic locking is a query param here and a body field
    // elsewhere, and `files/edit` has no locking at all (docs/drive-api.md, ADR-0003).
    withResponses([new Response('', { status: 200 })])
    await client.writeFile(LIBRARY, '筆記.md', '內容\n', 3)

    expect(calls[0]?.url).toContain('expected_entry_version=3')
    expect(calls[0]?.init.method).toBe('PUT')
  })

  it('uploads UTF-8 bytes', async () => {
    withResponses([new Response('', { status: 200 })])
    await client.writeFile(LIBRARY, '筆記.md', '中文\n', null)

    const body = calls[0]?.init.body as Uint8Array
    expect(new TextDecoder().decode(body)).toBe('中文\n')
    expect(body.byteLength).toBe(7)
  })
})
