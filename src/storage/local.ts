/**
 * Typed localStorage.
 *
 * Everything here is best-effort on purpose. iOS Safari clears script-writable storage
 * for sites unused for seven days unless they are installed as a PWA, and Private
 * Browsing can make writes throw outright. Nothing marten keeps here may be the only
 * copy of anything the user cares about — which is exactly why pins live in the Library
 * instead (ADR-0007).
 */

const PREFIX = 'marten.'

export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

/** Returns false when the write was refused — quota, private mode, or no storage at all. */
export function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function remove(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key)
  } catch {
    // Nothing to do; the caller's state is already correct in memory.
  }
}

export function keysWithPrefix(prefix: string): string[] {
  const out: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(PREFIX + prefix)) out.push(key.slice(PREFIX.length))
    }
  } catch {
    return []
  }
  return out
}
