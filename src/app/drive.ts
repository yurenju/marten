import { accessToken } from '../auth/session'
import { DriveClient, type BookmarkStore } from '../drive/client'
import { readJson, writeJson } from '../storage/local'

/**
 * The one Drive client, and the one consistency bookmark.
 *
 * `x-cb-drive` is persisted rather than kept in memory: the read-after-write window it
 * covers outlives a page load. Save a Note, get killed by the OS, come back — the
 * manifest still has to show the version you just wrote (docs/drive-api.md).
 */
const bookmarks: BookmarkStore = {
  read: () => readJson<string | null>('drive.bookmark', null),
  write: (bookmark) => void writeJson('drive.bookmark', bookmark),
}

export const drive = new DriveClient({ accessToken, bookmarks })
