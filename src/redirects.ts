/**
 * Redirects on bray's own fetches, followed by bray rather than the platform.
 *
 * Used only where the platform's URL parser may write a host it cannot read
 * back (see url-readback.ts). The platform's fetch is asked for each answer
 * as it is (`redirect: 'manual'`), and each redirect is followed here as the
 * Fetch standard and the platform's fetch follow one, except that a Location
 * whose host the URL parser cannot read back fails the fetch.
 */
import { readBackError } from './url-readback.js'

/** The statuses the Fetch standard follows */
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])
/** The most redirects the Fetch standard follows in one fetch */
const REDIRECT_LIMIT = 20
/** The headers that describe a request's body, which go with it */
const BODY_HEADERS = ['content-encoding', 'content-language', 'content-location', 'content-type']
/** The headers that carry credentials, which are not sent on to another origin */
const CREDENTIAL_HEADERS = ['authorization', 'proxy-authorization', 'cookie', 'host']
/** The methods the Fetch standard writes in upper case, by their lower-case form */
const STANDARD_METHODS: ReadonlyMap<string, string> = new Map(['DELETE', 'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT'].map(method => [method.toLowerCase(), method]))

/** A fetch that failed, as the platform's fetch reports one, with what failed it */
function failed(cause: unknown): TypeError {
  return new TypeError('fetch failed', { cause })
}

/** The method as the Fetch standard compares it: one of its six in upper case, any other as given */
function normalisedMethod(method: string | undefined): string {
  if (method === undefined) return 'GET'
  return STANDARD_METHODS.get(method.toLowerCase()) ?? method
}

/** The headers given, without those named, in any case */
function without(headers: HeadersInit | undefined, names: readonly string[]): Headers | undefined {
  if (headers === undefined) return undefined
  const kept = new Headers(headers)
  for (const name of names) kept.delete(name)
  return kept
}

/**
 * The request sent on after a redirect of the status given, as the Fetch
 * standard sends it: a POST after a 301 or a 302, and anything but a GET or a
 * HEAD after a 303, goes on as a GET with no body and none of the headers that
 * describe one, and a request to another origin goes on without the headers
 * that carry credentials. A 307 or a 308 keeps the method and the body.
 */
function sentOn(request: RequestInit, status: number, toAnotherOrigin: boolean): RequestInit {
  const method = normalisedMethod(request.method)
  let next: RequestInit = request
  if (((status === 301 || status === 302) && method === 'POST') || (status === 303 && method !== 'GET' && method !== 'HEAD')) {
    const { body: _body, ...rest } = request
    next = { ...rest, method: 'GET', headers: without(request.headers, BODY_HEADERS) }
  }
  if (toAnotherOrigin) next = { ...next, headers: without(next.headers, CREDENTIAL_HEADERS) }
  return next
}

/** A redirect's Location, or none where the answer gives none or its headers cannot be read */
function locationOf(response: Response): string | null {
  try {
    const value: unknown = response.headers?.get('location')
    return typeof value === 'string' ? value : null
  } catch {
    return null
  }
}

/** Whether the Location is a valid header value: no space or tab at either end, and no NUL, CR or LF */
function validHeaderValue(value: string): boolean {
  const first = value[0]
  const last = value[value.length - 1]
  return first !== ' ' && first !== '\t' && last !== ' ' && last !== '\t'
    && !value.includes('\n') && !value.includes('\r') && !value.includes('\0')
}

/**
 * The error the platform's fetch fails with on a Location that is not a valid
 * header value, made as the platform makes it.
 */
function notAUrl(location: string): unknown {
  try {
    (location as unknown as { hash: string }).hash = ''
  } catch (error) {
    return error
  }
  return new TypeError(`Cannot create property 'hash' on string '${location}'`)
}

/**
 * A Location as the platform's fetch reads one: one holding a character
 * outside printable ASCII is read as UTF-8 bytes, a byte order mark at its
 * start kept.
 */
function decoded(location: string): string {
  for (let index = 0; index < location.length; index += 1) {
    const code = location.charCodeAt(index)
    if (code < 0x20 || code > 0x7e) return Buffer.from(location, 'latin1').toString('utf8')
  }
  return location
}

/** Lets go of the body of a redirect that is followed, which is not read */
function discard(response: Response): void {
  try {
    response.body?.cancel().catch(() => undefined)
  } catch {
    // A body that cannot be let go of here is left to the platform
  }
}

/**
 * Fetches the URL with the global fetch, which is not left to follow a
 * redirect. Each redirect is followed here as the Fetch standard and the
 * platform's fetch follow one: twenty at most, its Location resolved against
 * the URL that gave it, and sent on with the method, body and headers the
 * standard keeps, the body of each redirect let go of. A Location
 * that is not a valid header value or does not parse, whose host the URL
 * parser cannot read back, or that names a scheme other than http or https,
 * a user name or a password, fails the fetch, as a twenty-first redirect does,
 * with a `TypeError` whose message is `fetch failed`. A redirect with no
 * Location is the answer. Nothing more is sent once the request has been
 * cancelled through its signal.
 */
export async function fetchFollowingRedirects(url: string, init: RequestInit = {}): Promise<Response> {
  let current = url
  let request = init
  let followed = 0
  for (;;) {
    const response = await fetch(current, { ...request, redirect: 'manual' })
    if (!REDIRECT_STATUSES.has(response.status)) return response
    const location = locationOf(response)
    if (location === null) return response
    // From here the redirect is followed or fails the fetch, so its body is not read
    discard(response)
    if (!validHeaderValue(location)) throw failed(notAUrl(location))
    let next: URL
    try {
      next = new URL(decoded(location), current)
    } catch (error) {
      throw failed(error)
    }
    const unread = readBackError(next)
    if (unread !== undefined) throw failed(unread)
    if (next.protocol !== 'http:' && next.protocol !== 'https:') throw failed(new Error('URL scheme must be a HTTP(S) scheme'))
    if (followed === REDIRECT_LIMIT) throw failed(new Error('redirect count exceeded'))
    followed += 1
    if (next.username !== '' || next.password !== '') throw failed(new Error('cross origin not allowed for request mode "cors"'))
    request = sentOn(request, response.status, new URL(current).origin !== next.origin)
    request.signal?.throwIfAborted()
    current = next.href
  }
}
