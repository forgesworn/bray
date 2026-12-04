/**
 * bray's fetch: every fetch bray makes that may follow a redirect goes
 * through here. It calls the global `fetch`, so the Tor routing set by
 * `configureHttpClient` (http-client.ts) applies to it. It loads nothing but
 * the redirect and read-back modules, so a handler that fetches does not load
 * the undici package or change the process's global dispatcher.
 */
import { fetchFollowingRedirects } from './redirects.js'
import { hostsMayNotReadBack } from './url-readback.js'

/**
 * Where the platform's URL parser reads back every host it writes, this is
 * the global `fetch` called with the URL and the request exactly as given.
 * Where the parser may write a host it cannot read back, a redirect is not
 * left to the platform: bray follows it itself (see redirects.ts) and fails
 * the fetch on a Location whose host does not read back. A request that asks
 * for `redirect: 'manual'` or `'error'` is handed to the platform as given
 * everywhere, as the platform follows no redirect for it.
 */
export function brayFetch(url: string, init?: RequestInit): Promise<Response> {
  const redirect = init?.redirect
  if ((redirect !== undefined && redirect !== 'follow') || !hostsMayNotReadBack()) return fetch(url, init)
  return fetchFollowingRedirects(url, init)
}
