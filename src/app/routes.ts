import { useSyncExternalStore } from 'react'

/**
 * Hash routing (ADR-0006).
 *
 * GitHub Pages has no rewrite rules, so `/marten/notes/foo` answers with a real 404.
 * A `404.html` fallback would work but makes the first load return an actual 404 status,
 * which interacts badly with the service worker's navigation fallback. On the hash there
 * is nothing to configure and a whole class of "works locally, 404 in production" bugs
 * simply does not exist. Deep-link sharing is not a core case for a personal notebook.
 */
export type Route =
  | { readonly name: 'home' }
  | { readonly name: 'browse'; readonly folder: string }
  | { readonly name: 'note'; readonly path: string }
  | { readonly name: 'draft'; readonly id: string }
  | { readonly name: 'settings' }

export function parseRoute(hash: string): Route {
  const [head, ...rest] = hash.replace(/^#\/?/, '').split('/')
  const tail = decodeURIComponent(rest.join('/'))

  switch (head) {
    case 'browse':
      return { name: 'browse', folder: tail }
    case 'note':
      return tail === '' ? { name: 'home' } : { name: 'note', path: tail }
    case 'draft':
      return { name: 'draft', id: tail }
    case 'settings':
      return { name: 'settings' }
    default:
      return { name: 'home' }
  }
}

export function href(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/'
    case 'browse':
      return `#/browse/${encodeURIComponent(route.folder)}`
    case 'note':
      return `#/note/${encodeURIComponent(route.path)}`
    case 'draft':
      return `#/draft/${encodeURIComponent(route.id)}`
    case 'settings':
      return '#/settings'
  }
}

export function navigate(route: Route, options: { replace?: boolean } = {}): void {
  if (options.replace) history.replaceState(null, '', href(route))
  else location.hash = href(route)
  if (options.replace) window.dispatchEvent(new HashChangeEvent('hashchange'))
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(
    subscribe,
    () => location.hash,
    () => '',
  )
  return parseRoute(hash)
}
