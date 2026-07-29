import {
  DriveError,
  type DriveErrorCode,
  type FileContent,
  type FileEntry,
  type FileVersion,
  type Library,
  type Manifest,
} from './types'

export const API_BASE = 'https://api.wspc.ai'

/**
 * Where the bookmark lives between page loads. `x-cb-drive` is a read-after-write
 * consistency token for a D1 backend with replica lag, and **every** endpoint takes it —
 * so it is a global that outlives any single request, not a per-call option. Drop it and
 * a manifest fetched right after a save can come back describing the state before the
 * save (docs/drive-api.md).
 */
export type BookmarkStore = {
  read(): string | null
  write(bookmark: string): void
}

export function memoryBookmarkStore(): BookmarkStore {
  let bookmark: string | null = null
  return { read: () => bookmark, write: (value) => void (bookmark = value) }
}

export type DriveClientOptions = {
  accessToken(): Promise<string>
  bookmarks?: BookmarkStore
  baseUrl?: string
  sleep?(ms: number): Promise<void>
}

const MAX_ATTEMPTS = 4

const STATUS_CODES: Record<number, DriveErrorCode> = {
  400: 'VALIDATION_ERROR',
  401: 'AUTH_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'VERSION_CONFLICT',
  429: 'RATE_LIMITED',
}

export class DriveClient {
  private readonly baseUrl: string
  private readonly bookmarks: BookmarkStore
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly options: DriveClientOptions) {
    this.baseUrl = options.baseUrl ?? API_BASE
    this.bookmarks = options.bookmarks ?? memoryBookmarkStore()
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  // --- libraries -----------------------------------------------------------

  async listLibraries(): Promise<Library[]> {
    const body = await this.json<{ libraries?: Library[]; items?: Library[] }>('GET', '/drive/libraries')
    return body.libraries ?? body.items ?? []
  }

  async createLibrary(name: string): Promise<Library> {
    return this.json<Library>('POST', '/drive/libraries', { body: { name } })
  }

  // --- manifest ------------------------------------------------------------

  /**
   * The whole manifest, following `next_cursor` to the end.
   *
   * Only the manifest is synced up front, never the content — a Note is fetched when it
   * is opened (ADR-0002).
   */
  async manifest(
    libraryId: string,
    options: { pathPrefix?: string; includeDeleted?: boolean; sinceCursor?: string } = {},
  ): Promise<{ library: Library; entries: FileEntry[]; latestCursor?: string }> {
    const entries: FileEntry[] = []
    let cursor: string | undefined
    let library = {} as Library
    let latestCursor: string | undefined

    do {
      const page = await this.json<Manifest>('GET', `/drive/libraries/${libraryId}/manifest`, {
        query: {
          limit: '500',
          cursor,
          path_prefix: options.pathPrefix,
          include_deleted: options.includeDeleted ? 'true' : undefined,
          since_cursor: options.sinceCursor,
        },
      })
      library = page.library ?? library
      entries.push(...(page.entries ?? []))
      // `latest_cursor` is not in the response's `required` set and is missing from the
      // official example, so it is treated as a bonus, never as a guarantee.
      latestCursor = page.latest_cursor ?? latestCursor
      cursor = page.next_cursor ?? undefined
    } while (cursor)

    return { library, entries, latestCursor }
  }

  // --- file content --------------------------------------------------------

  async readFile(libraryId: string, path: string, versionId?: string): Promise<FileContent> {
    const response = await this.request('GET', `/drive/libraries/${libraryId}/files/content`, {
      query: { path, version_id: versionId },
    })
    return {
      path,
      text: await response.text(),
      entryVersion: numberHeader(response, 'x-drive-entry-version'),
      contentSha256: response.headers.get('x-drive-content-sha256'),
    }
  }

  /**
   * Whole-file overwrite with optimistic locking (ADR-0003).
   *
   * `POST files/edit` would send less over the wire, but it has no
   * `expected_entry_version` at all — it would overwrite the other writer silently — and
   * its `old_string` must be unique in the file, which these notes routinely violate.
   *
   * Note that `expected_entry_version` rides in the query string here while every other
   * endpoint takes it in the body. That asymmetry is the API's, not ours.
   */
  async writeFile(
    libraryId: string,
    path: string,
    text: string,
    expectedEntryVersion: number | null,
  ): Promise<{ entryVersion: number | null; contentSha256: string | null }> {
    const response = await this.request('PUT', `/drive/libraries/${libraryId}/files/content`, {
      query: {
        path,
        expected_entry_version: expectedEntryVersion === null ? undefined : String(expectedEntryVersion),
      },
      // Encoded here rather than handed to fetch as a string so the bytes on the wire are
      // unambiguously UTF-8 — the whole app is a promise about bytes.
      rawBody: new TextEncoder().encode(text),
      contentType: 'application/octet-stream',
    })
    return {
      entryVersion: numberHeader(response, 'x-drive-entry-version'),
      contentSha256: response.headers.get('x-drive-content-sha256'),
    }
  }

  async deleteFile(libraryId: string, path: string, expectedEntryVersion: number): Promise<void> {
    // `expected_entry_version` is required here, unlike everywhere else.
    await this.json('POST', `/drive/libraries/${libraryId}/files/delete`, {
      body: { path, expected_entry_version: expectedEntryVersion },
    })
  }

  async moveFile(
    libraryId: string,
    fromPath: string,
    toPath: string,
    expectedEntryVersion?: number,
  ): Promise<void> {
    await this.json('POST', `/drive/libraries/${libraryId}/files/move`, {
      body: { from_path: fromPath, to_path: toPath, expected_entry_version: expectedEntryVersion },
    })
  }

  async history(libraryId: string, path: string): Promise<FileVersion[]> {
    const body = await this.json<{ versions?: FileVersion[]; items?: FileVersion[] }>(
      'GET',
      `/drive/libraries/${libraryId}/files/history`,
      { query: { path } },
    )
    return body.versions ?? body.items ?? []
  }

  async restore(libraryId: string, path: string, versionId: string): Promise<void> {
    await this.json('POST', `/drive/libraries/${libraryId}/files/restore`, {
      body: { path, version_id: versionId },
    })
  }

  // --- transport -----------------------------------------------------------

  private async json<T>(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    const response = await this.request(method, path, options)
    const text = await response.text()
    return (text === '' ? {} : JSON.parse(text)) as T
  }

  private async request(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
    const url = new URL(path, this.baseUrl)
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, value)
    }

    let lastError: DriveError | null = null

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const headers = new Headers({ authorization: `Bearer ${await this.options.accessToken()}` })
      const bookmark = this.bookmarks.read()
      if (bookmark !== null) headers.set('x-cb-drive', bookmark)
      if (options.body !== undefined) headers.set('content-type', 'application/json')
      if (options.contentType !== undefined) headers.set('content-type', options.contentType)

      let response: Response
      try {
        response = await fetch(url.toString(), {
          method,
          headers,
          // The cast is only about the DOM lib's narrow BodyInit; a Uint8Array is a
          // perfectly good fetch body, and it is the one that pins the encoding.
          body: (options.rawBody ??
            (options.body === undefined ? undefined : JSON.stringify(options.body))) as BodyInit | undefined,
        })
      } catch (cause) {
        // fetch only rejects when the request never completed: offline, DNS, CORS.
        throw new DriveError('NETWORK_ERROR', 0, `${method} ${path} could not be sent: ${String(cause)}`)
      }

      const returned = response.headers.get('x-cb-drive')
      if (returned !== null) this.bookmarks.write(returned)

      if (response.ok) return response

      lastError = await toDriveError(method, path, response)

      // 429 is on every endpoint; 503 only on content upload, where it means the write
      // needs retrying rather than reporting.
      const retriable = response.status === 429 || response.status === 503
      if (!retriable || attempt === MAX_ATTEMPTS) throw lastError

      await this.sleep(retryDelay(response, attempt))
    }

    throw lastError ?? new DriveError('INTERNAL_ERROR', 0, `${method} ${path} failed`)
  }
}

type RequestOptions = {
  query?: Record<string, string | undefined>
  body?: unknown
  rawBody?: Uint8Array
  contentType?: string
}

function numberHeader(response: Response, name: string): number | null {
  const raw = response.headers.get(name)
  if (raw === null) return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

function retryDelay(response: Response, attempt: number): number {
  const retryAfter = Number(response.headers.get('retry-after'))
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000
  return 2 ** (attempt - 1) * 500 + Math.floor(Math.random() * 200)
}

async function toDriveError(method: string, path: string, response: Response): Promise<DriveError> {
  const text = await response.text().catch(() => '')
  let code = STATUS_CODES[response.status] ?? 'INTERNAL_ERROR'
  let message = text

  try {
    const body = JSON.parse(text) as { code?: string; message?: string; error?: string | { code?: string; message?: string } }
    const error = typeof body.error === 'object' ? body.error : undefined
    const reported = body.code ?? error?.code ?? (typeof body.error === 'string' ? body.error : undefined)
    if (reported !== undefined && reported in STATUS_LOOKUP) code = reported as DriveErrorCode
    message = body.message ?? error?.message ?? message
  } catch {
    // Not JSON — the status alone tells us enough.
  }

  return new DriveError(code, response.status, `${method} ${path} → ${response.status} ${code}: ${message}`)
}

const STATUS_LOOKUP: Record<DriveErrorCode, true> = {
  VALIDATION_ERROR: true,
  AUTH_REQUIRED: true,
  FORBIDDEN: true,
  NOT_FOUND: true,
  VERSION_CONFLICT: true,
  RATE_LIMITED: true,
  INTERNAL_ERROR: true,
  NETWORK_ERROR: true,
}
