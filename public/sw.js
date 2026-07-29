/**
 * The service worker exists to make marten installable and to make it start offline —
 * not to cache Drive.
 *
 * Notes are never cached here. What is readable offline is decided by the app (recently
 * opened and pinned Notes are prefetched into local storage, ADR-0004), and a stale copy
 * of a Note served invisibly from an HTTP cache would undermine the version checks the
 * whole save strategy depends on. So: `api.wspc.ai` is never touched by this file.
 *
 * The scope is the GitHub Pages base path and cannot reach above it (ADR-0006).
 */
const VERSION = 'marten-v1'
const SHELL = new URL('./', self.registration.scope).pathname

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.add(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // Every route is the same document — marten routes on the hash, because GitHub Pages
  // has no rewrites and would answer a deep path with a real 404 (ADR-0006).
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match(SHELL).then((cached) => cached ?? Response.error())),
    )
    return
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const fresh = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(VERSION).then((cache) => cache.put(request, copy))
          }
          return response
        })
        .catch(() => cached ?? Response.error())
      return cached ?? fresh
    }),
  )
})
