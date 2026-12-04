import { vi } from 'vitest'

/** How the URL parser writes the host `üxn--.example` */
export const WRITTEN_HOST = 'xn--xn---zra.example'

/**
 * Makes the global URL parser one that cannot read back the host it writes
 * for `üxn--.example`: it reads `https://üxn--.example/` and writes its host
 * as `xn--xn---zra.example`, but turns that written form away wherever it is
 * given as text, as the input or as the base, as the parser on some platforms
 * does. Every other URL is read as the platform's own parser reads it. Undo
 * with `vi.unstubAllGlobals()`.
 */
export function stubUnreadableHost(): void {
  const PlatformURL = globalThis.URL
  class UrlWithUnreadableHost extends PlatformURL {
    constructor(input: string | URL, base?: string | URL) {
      for (const text of [input, base]) {
        if (text !== undefined && String(text).toLowerCase().includes(`//${WRITTEN_HOST}`)) {
          throw new TypeError('Invalid URL')
        }
      }
      super(input, base)
    }
  }
  vi.stubGlobal('URL', UrlWithUnreadableHost)
}
