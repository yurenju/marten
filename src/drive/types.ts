/**
 * The wspc Drive resource model, as inventoried in docs/drive-api.md.
 *
 * Every field the spec does not mark `required` is optional here, even where the API
 * happens to send it today. Two that bite in particular:
 *
 * - `content_sha256` is not guaranteed, so "download only if the hash changed" always
 *   needs a fallback path.
 * - `library.updated_at` is a unix millisecond integer while `entries[].updated_at` is an
 *   ISO 8601 string — in the same response.
 */

export type Library = {
  readonly id: string
  readonly name: string
  readonly version: number
  readonly file_count?: number
  readonly storage_bytes?: number
  /** Unix milliseconds — unlike FileEntry.updated_at, which is ISO 8601. */
  readonly updated_at?: number
}

export type FileEntry = {
  readonly id: string
  readonly path: string
  readonly kind: 'file'
  readonly entry_version: number
  readonly size_bytes: number
  /** ISO 8601. */
  readonly updated_at: string
  readonly current_version_id?: string
  readonly content_sha256?: string
  readonly deleted_at?: string | null
}

export type Manifest = {
  readonly library: Library
  readonly entries: readonly FileEntry[]
  readonly next_cursor?: string | null
  /** Undocumented and absent from the official example — never rely on it. */
  readonly latest_cursor?: string
  readonly resync_required?: boolean
}

export type FileContent = {
  readonly path: string
  readonly text: string
  readonly entryVersion: number | null
  readonly contentSha256: string | null
}

export type FileVersion = {
  readonly version_id: string
  readonly created_at: string
  readonly size_bytes?: number
  readonly content_sha256?: string
}

/** The error codes are consistent across every endpoint (docs/drive-api.md). */
export type DriveErrorCode =
  | 'VALIDATION_ERROR'
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VERSION_CONFLICT'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR'
  | 'NETWORK_ERROR'

export class DriveError extends Error {
  constructor(
    readonly code: DriveErrorCode,
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'DriveError'
  }

  /** A 409 from a write means the other writer got there first (ADR-0003). */
  get isConflict(): boolean {
    return this.code === 'VERSION_CONFLICT'
  }

  get isOffline(): boolean {
    return this.code === 'NETWORK_ERROR'
  }
}
