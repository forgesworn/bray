import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer as createRawServer } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { brayFetch } from '../src/bray-fetch.js'
import { stubUnreadableHost } from './helpers/unreadable-url.js'

// Whether the platform's URL parser may write a host it cannot read back is decided once per platform.
// Here each test says which kind of platform it runs as: one that may, unless it says otherwise
const platform = vi.hoisted(() => ({ mayNotReadBack: true }))
vi.mock('../src/url-readback.js', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  hostsMayNotReadBack: () => platform.mayNotReadBack,
}))

afterEach(() => {
  vi.unstubAllGlobals()
  platform.mayNotReadBack = true
})

interface Call { url: string, init: RequestInit }
type Answer = (call: Call) => unknown

/** A global fetch that answers each call with the next answer given, the last one repeated, and records what it was asked */
function scripted(...answers: Answer[]) {
  const calls: Call[] = []
  const fetch = vi.fn(async (input: unknown, init?: RequestInit) => {
    const call = { url: String(input), init: { ...init } }
    calls.push(call)
    return answers[Math.min(calls.length - 1, answers.length - 1)](call)
  })
  vi.stubGlobal('fetch', fetch)
  return { calls, fetch }
}
const moved = (status: number, location?: string): Answer => () => new Response(null, { status, headers: location === undefined ? {} : { location } })
const done: Answer = () => new Response('done', { status: 200 })
/** A redirect whose Location is read through a headers object of its own, as given */
const locatedAt = (status: number, location: string): Answer => () => ({
  status, ok: false, headers: { get: (name: string) => (name === 'location' ? location : null) }, body: null, text: async () => '',
})
/** A Location as a server writes it in UTF-8, read byte by byte as the platform reads a header */
const asSent = (location: string) => Buffer.from(location, 'utf8').toString('latin1')
const modes = (calls: Call[]) => calls.map(call => call.init.redirect)
/** The error the platform's fetch fails with on a Location that is not a valid header value, made as the platform makes it */
function stringFieldError(value: string): string {
  try {
    (value as unknown as { hash: string }).hash = ''
  } catch (error) {
    return `${(error as Error).name}: ${(error as Error).message}`
  }
  return 'no error'
}
const headerOf = (call: Call, name: string) => new Headers(call.init.headers).get(name)
const outcome = (promise: Promise<Response>) => promise.then(
  async response => ({ status: response.status, body: await response.text() }),
  (error: Error & { cause?: Error }) => ({ error: `${error.name}: ${error.message}`, cause: error.cause === undefined ? undefined : `${error.cause.name}: ${error.cause.message}` }),
)

describe('bray\'s fetch, on a platform whose URL parser may write a host it cannot read back', () => {
  it('asks the platform not to follow a redirect, and follows it itself', async () => {
    const { calls } = scripted(moved(302, '/moved?to=here'), done)

    const result = await outcome(brayFetch('https://one.example/start', { headers: { Accept: 'text/plain' } }))

    expect(result).toEqual({ status: 200, body: 'done' })
    expect(calls.map(call => call.url)).toEqual(['https://one.example/start', 'https://one.example/moved?to=here'])
    expect(modes(calls)).toEqual(['manual', 'manual'])
  })

  it.each<[number, string, string, boolean]>([
    [301, 'POST', 'GET', false],
    [302, 'POST', 'GET', false],
    [303, 'POST', 'GET', false],
    [307, 'POST', 'POST', true],
    [308, 'POST', 'POST', true],
    [301, 'PUT', 'PUT', true],
    [302, 'post', 'GET', false],
    [302, 'Post', 'GET', false],
    [303, 'PUT', 'GET', false],
    [303, 'DELETE', 'GET', false],
    [303, 'patch', 'GET', false],
  ])('sends a request on after a %i given as %s as a %s, keeping its body and content type: %s', async (status, method, sent, keeps) => {
    const { calls } = scripted(moved(status, '/moved'), done)

    await brayFetch('https://one.example/start', { method, body: 'payload', headers: { 'Content-Type': 'application/json' } })

    expect(calls).toHaveLength(2)
    expect(calls[1].init.method?.toUpperCase()).toBe(sent)
    expect(calls[1].init.body).toBe(keeps ? 'payload' : undefined)
    expect(headerOf(calls[1], 'content-type')).toBe(keeps ? 'application/json' : null)
  })

  it.each(['GET', 'HEAD', 'get', 'Head'])('sends a %s on as it is after a 303', async (method) => {
    const { calls } = scripted(moved(303, '/moved'), done)

    await brayFetch('https://one.example/start', { method })

    expect(calls).toHaveLength(2)
    expect(calls[1].init.method).toBe(method)
  })

  it('keeps the headers that carry credentials within one origin, and drops them, in any case, on the way to another', async () => {
    const headers = { Authorization: 'L402 macaroon:preimage', Cookie: 'session=1', 'Proxy-Authorization': 'Basic eA==', Host: 'one.example', Accept: 'application/json' }
    const { calls } = scripted(moved(302, '/same-origin'), moved(302, 'https://other.example/moved'), done)

    await brayFetch('https://one.example/start', { headers })

    expect(calls.map(call => call.url)).toEqual(['https://one.example/start', 'https://one.example/same-origin', 'https://other.example/moved'])
    for (const name of ['authorization', 'cookie', 'proxy-authorization', 'host', 'accept']) {
      expect(headerOf(calls[1], name)).toBe(headerOf(calls[0], name))
    }
    expect(headerOf(calls[2], 'authorization')).toBeNull()
    expect(headerOf(calls[2], 'cookie')).toBeNull()
    expect(headerOf(calls[2], 'proxy-authorization')).toBeNull()
    expect(headerOf(calls[2], 'host')).toBeNull()
    expect(headerOf(calls[2], 'accept')).toBe('application/json')
  })

  it.each(['http://one.example/next', 'https://one.example:8443/next'])('drops the headers that carry credentials on the way to %s, another origin on the same host', async (location) => {
    const { calls } = scripted(moved(302, location), done)

    await brayFetch('https://one.example/start', { headers: { Authorization: 'L402 macaroon:preimage', Accept: 'application/json' } })

    expect(calls.map(call => call.url)).toEqual(['https://one.example/start', location])
    expect(headerOf(calls[1], 'authorization')).toBeNull()
    expect(headerOf(calls[1], 'accept')).toBe('application/json')
  })

  it.each<[number, boolean]>([[301, false], [302, false], [303, false], [307, true], [308, true]])('after a %i, keeps every header that describes a POST\'s body: %s', async (status, keeps) => {
    const headers = { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Language': 'en', 'Content-Location': '/payload', Accept: 'application/json' }
    const { calls } = scripted(moved(status, '/moved'), done)

    await brayFetch('https://one.example/start', { method: 'POST', body: 'payload', headers })

    expect(calls).toHaveLength(2)
    for (const name of ['content-type', 'content-encoding', 'content-language', 'content-location']) {
      expect(headerOf(calls[1], name)).toBe(keeps ? headerOf(calls[0], name) : null)
    }
    expect(headerOf(calls[1], 'accept')).toBe('application/json')
  })

  it('follows a redirect itself for a request that asks for redirect: follow', async () => {
    const { calls } = scripted(moved(302, '/moved'), done)

    expect(await outcome(brayFetch('https://one.example/start', { redirect: 'follow' }))).toEqual({ status: 200, body: 'done' })
    expect(modes(calls)).toEqual(['manual', 'manual'])
  })

  it('follows twenty redirects', async () => {
    const { calls } = scripted(...Array.from({ length: 20 }, (_, hop) => moved(302, `/hop/${hop + 1}`)), done)

    expect(await outcome(brayFetch('https://one.example/start'))).toEqual({ status: 200, body: 'done' })
    expect(calls).toHaveLength(21)
  })

  it('fails the fetch at a twenty-first redirect', async () => {
    const { calls } = scripted(moved(302, '/again'))

    expect(await outcome(brayFetch('https://one.example/start'))).toEqual({ error: 'TypeError: fetch failed', cause: 'Error: redirect count exceeded' })
    expect(calls).toHaveLength(21)
    expect(new Set(modes(calls))).toEqual(new Set(['manual']))
  })

  it('reads a redirect with no Location as the answer', async () => {
    const { calls } = scripted(moved(302), done)

    expect(await outcome(brayFetch('https://one.example/start'))).toEqual({ status: 302, body: '' })
    expect(calls).toHaveLength(1)
  })

  it('reads a 300 as the answer, with its Location unfollowed', async () => {
    const { calls } = scripted(moved(300, '/next'), done)

    expect(await outcome(brayFetch('https://one.example/start'))).toEqual({ status: 300, body: '' })
    expect(calls).toHaveLength(1)
  })

  it('reads an answer that gives no status as the answer', async () => {
    const answer = { ok: true, text: async () => 'loose' }
    const { calls } = scripted(() => answer)

    expect(await brayFetch('https://one.example/start')).toBe(answer)
    expect(calls).toHaveLength(1)
  })

  it.each<[string, string, string]>([
    ['an ftp URL', 'ftp://one.example/file', 'Error: URL scheme must be a HTTP(S) scheme'],
    ['a data URL', 'data:text/plain,hi', 'Error: URL scheme must be a HTTP(S) scheme'],
    ['a javascript URL', 'javascript:void(0)', 'Error: URL scheme must be a HTTP(S) scheme'],
    ['a URL that does not parse', 'https://[one/', 'TypeError: Invalid URL'],
    ['a URL with a user name and password', 'https://user:secret@one.example/', 'Error: cross origin not allowed for request mode "cors"'],
  ])('follows no redirect to %s', async (_name, location, cause) => {
    const { calls } = scripted(moved(302, location), done)

    expect(await outcome(brayFetch('https://one.example/start'))).toEqual({ error: 'TypeError: fetch failed', cause })
    expect(calls).toHaveLength(1)
  })

  it('follows no redirect to a host the URL parser cannot read back', async () => {
    stubUnreadableHost()
    const { calls } = scripted(locatedAt(302, asSent('https://üxn--.example/next')), done)

    expect(await outcome(brayFetch('https://one.example/start'))).toEqual({ error: 'TypeError: fetch failed', cause: 'TypeError: Invalid URL' })
    expect(calls.map(call => call.url)).toEqual(['https://one.example/start'])
  })

  it('follows a redirect to a host written in UTF-8 that the URL parser reads back', async () => {
    stubUnreadableHost()
    const { calls } = scripted(locatedAt(302, asSent('https://bücher.example/next')), done)

    expect(await outcome(brayFetch('https://one.example/start'))).toEqual({ status: 200, body: 'done' })
    expect(calls.map(call => call.url)).toEqual(['https://one.example/start', 'https://xn--bcher-kva.example/next'])
  })

  it.each(['/next ', '/next\t', ' /next', '\t/next', '/ne\nxt', '/ne\rxt', '/next\0'])('fails the fetch on the Location %j, which is not a valid header value, as the platform does', async (location) => {
    const { calls } = scripted(locatedAt(302, location), done)

    expect(await outcome(brayFetch('https://one.example/start'))).toEqual({ error: 'TypeError: fetch failed', cause: stringFieldError(location) })
    expect(calls).toHaveLength(1)
  })

  it('keeps a byte order mark at the start of a Location', async () => {
    const { calls } = scripted(locatedAt(302, '\xef\xbb\xbf/next'), done)

    await brayFetch('https://one.example/start')

    expect(calls.map(call => call.url)).toEqual(['https://one.example/start', 'https://one.example/%EF%BB%BF/next'])
  })

  it('lets go of the body of a redirect it follows', async () => {
    let cancelled = false
    const body = new ReadableStream({ cancel: () => { cancelled = true } })
    scripted(() => new Response(body, { status: 302, headers: { location: '/moved' } }), done)

    const response = await brayFetch('https://one.example/start')
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(response.status).toBe(200)
    expect(cancelled).toBe(true)
  })

  it('lets go of the body of a redirect that fails the fetch', async () => {
    let cancelled = false
    const body = new ReadableStream({ cancel: () => { cancelled = true } })
    scripted(() => new Response(body, { status: 302, headers: { location: 'ftp://one.example/file' } }), done)

    const result = await brayFetch('https://one.example/start').then(response => `status ${response.status}`, (error: Error) => error.message)
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(result).toBe('fetch failed')
    expect(cancelled).toBe(true)
  })

  it('sends nothing more once the request has been cancelled through its signal', async () => {
    const controller = new AbortController()
    const { calls } = scripted(() => {
      controller.abort(new Error('stopped'))
      return new Response(null, { status: 302, headers: { location: '/moved' } })
    }, done)

    expect(await outcome(brayFetch('https://one.example/start', { signal: controller.signal }))).toEqual({ error: 'Error: stopped', cause: undefined })
    expect(calls).toHaveLength(1)
  })

  it.each<RequestRedirect>(['manual', 'error'])('hands a request that asks for redirect: %s to the platform as given', async (redirect) => {
    const init: RequestInit = { redirect, headers: { Accept: 'text/plain' } }
    const { calls, fetch } = scripted(moved(302, '/moved'), done)

    expect(await outcome(brayFetch('https://one.example/start', init))).toEqual({ status: 302, body: '' })
    expect(fetch.mock.calls).toEqual([['https://one.example/start', init]])
    expect(fetch.mock.calls[0][1]).toBe(init)
    expect(calls).toHaveLength(1)
  })
})

describe('bray\'s fetch on a platform whose URL parser reads back every host it writes', () => {
  it('calls the global fetch with the URL and the request exactly as given, and leaves a redirect to it', async () => {
    platform.mayNotReadBack = false
    const init: RequestInit = { method: 'POST', body: 'payload', headers: { Authorization: 'Nostr x' }, signal: AbortSignal.timeout(5_000) }
    const { fetch } = scripted(moved(302, '/moved'), done)

    expect(await outcome(brayFetch('https://one.example/start', init))).toEqual({ status: 302, body: '' })
    expect(fetch.mock.calls).toHaveLength(1)
    expect(fetch.mock.calls[0][0]).toBe('https://one.example/start')
    expect(fetch.mock.calls[0][1]).toBe(init)
  })
})

/** A server on this machine that answers each path with the handler given for it, `*` for the rest */
async function serve(routes: Record<string, (request: IncomingMessage, response: ServerResponse, body: string) => void>) {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const path = (request.url ?? '/').split('?')[0]
      ;(routes[path] ?? routes['*'])(request, response, Buffer.concat(chunks).toString('utf8'))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    base: `http://127.0.0.1:${port}`,
    stop: () => new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
const send = (status: number, headers: Record<string, string> = {}, body = '') => (_request: IncomingMessage, response: ServerResponse) => {
  response.writeHead(status, headers)
  response.end(body)
}
/** What a request arrived as: its method, body and the headers the redirect rules decide on */
const echo = (request: IncomingMessage, response: ServerResponse, body: string) => {
  send(200, { 'content-type': 'application/json' }, JSON.stringify({
    path: request.url,
    method: request.method,
    body,
    contentType: request.headers['content-type'] ?? null,
    authorization: request.headers.authorization ?? null,
    cookie: request.headers.cookie ?? null,
  }))(request, response)
}

describe('redirects from servers on this machine, followed by bray and by the platform', () => {
  let server: Awaited<ReturnType<typeof serve>>
  let other: Awaited<ReturnType<typeof serve>>

  beforeAll(async () => {
    other = await serve({ '*': echo })
    const chain: Record<string, ReturnType<typeof send>> = {}
    for (let hop = 0; hop < 20; hop += 1) chain[`/chain/${hop}`] = send(302, { location: `/chain/${hop + 1}` })
    chain['/chain/20'] = echo
    server = await serve({
      ...chain,
      '/long': send(302, { location: '/chain/0' }),
      '/loop/a': send(302, { location: '/loop/b' }),
      '/loop/b': send(302, { location: '/loop/a' }),
      '/301': send(301, { location: '/echo' }),
      '/302': send(302, { location: '/echo' }),
      '/303': send(303, { location: '/echo' }),
      '/307': send(307, { location: '/echo' }),
      '/308': send(308, { location: '/echo?kept=1#part' }),
      '/nested/relative': send(302, { location: '../echo?q=1' }),
      '/no-location': send(302),
      '/300': send(300, { location: '/echo' }),
      '/empty-location': send(302, { location: '' }),
      '/utf8': send(302, { location: asSent('/echo/sübom.json') }),
      '/to-ftp': send(302, { location: 'ftp://127.0.0.1/file' }),
      '/with-credentials': send(302, { location: 'http://user:secret@127.0.0.1/echo' }),
      '/to-other': send(307, { location: `${other.base}/landed` }),
      '/to-same': send(307, { location: '/echo' }),
      '*': echo,
    })
  })

  afterAll(async () => {
    await server.stop()
    await other.stop()
  })

  const cases: Array<[string, string, RequestInit]> = [
    ['twenty redirects', '/chain/0', {}],
    ['a twenty-first redirect', '/long', {}],
    ['a redirect loop', '/loop/a', {}],
    ['a POST after a 301', '/301', { method: 'POST', body: 'payload', headers: { 'Content-Type': 'application/json' } }],
    ['a POST after a 302', '/302', { method: 'post', body: 'payload', headers: { 'Content-Type': 'application/json' } }],
    ['a PUT after a 303', '/303', { method: 'PUT', body: 'payload', headers: { 'Content-Type': 'application/json' } }],
    ['a HEAD after a 303', '/303', { method: 'HEAD' }],
    ['a POST after a 307', '/307', { method: 'POST', body: 'payload', headers: { 'Content-Type': 'application/json' } }],
    ['a PUT after a 308', '/308', { method: 'PUT', body: 'payload', headers: { 'Content-Type': 'text/plain' } }],
    ['a relative Location', '/nested/relative', {}],
    ['a redirect with no Location', '/no-location', {}],
    ['a 300', '/300', {}],
    ['an empty Location', '/empty-location', {}],
    ['a Location written in UTF-8', '/utf8', {}],
    ['a Location to ftp', '/to-ftp', {}],
    ['a Location with a user name and password', '/with-credentials', {}],
    ['credentials sent to another origin', '/to-other', { method: 'POST', body: 'x', headers: { Authorization: 'Nostr event', Cookie: 'c=1', Accept: 'application/json' } }],
    ['credentials sent within one origin', '/to-same', { method: 'POST', body: 'x', headers: { Authorization: 'Nostr event', Cookie: 'c=1', Accept: 'application/json' } }],
  ]

  it.each(cases)('end the same way: %s', async (_name, path, init) => {
    platform.mayNotReadBack = true
    const byBray = await outcome(brayFetch(`${server.base}${path}`, init))
    platform.mayNotReadBack = false
    const byPlatform = await outcome(brayFetch(`${server.base}${path}`, init))

    expect(byBray).toEqual(byPlatform)
  })

  it('send no credentials to another origin, and keep them within one', async () => {
    const init = { method: 'POST', body: 'x', headers: { Authorization: 'Nostr event', Cookie: 'c=1' } }

    const elsewhere = JSON.parse((await outcome(brayFetch(`${server.base}/to-other`, init)) as { body: string }).body)
    const same = JSON.parse((await outcome(brayFetch(`${server.base}/to-same`, init)) as { body: string }).body)

    expect(elsewhere).toMatchObject({ path: '/landed', method: 'POST', body: 'x', authorization: null, cookie: null })
    expect(same).toMatchObject({ path: '/echo', method: 'POST', body: 'x', authorization: 'Nostr event', cookie: 'c=1' })
  })

  it('follow no redirect to a host the URL parser cannot read back, and ask nothing of it', async () => {
    const seen: string[] = []
    const target = await serve({
      '/start': (request, response) => {
        seen.push(request.url ?? '')
        send(302, { location: asSent('https://üxn--.example/next') })(request, response)
      },
      '*': (request, response) => {
        seen.push(request.url ?? '')
        echo(request, response, '')
      },
    })
    // The platform's own fetch, with what each call asks of it recorded
    const platformFetch = globalThis.fetch
    const asked: unknown[] = []
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
      asked.push(init?.redirect)
      return platformFetch(input, init)
    })
    try {
      stubUnreadableHost()
      expect(await outcome(brayFetch(`${target.base}/start`))).toEqual({ error: 'TypeError: fetch failed', cause: 'TypeError: Invalid URL' })
      expect(asked).toEqual(['manual'])
      expect(seen).toEqual(['/start'])
    } finally {
      await target.stop()
    }
  })
})

/** A server on this machine that writes each answer's bytes as given, so a header can hold what the Headers class would trim */
async function serveRaw(answer: (path: string) => string) {
  const requests: string[] = []
  const sockets = new Set<Socket>()
  const server = createRawServer((socket) => {
    sockets.add(socket)
    let buffered = ''
    socket.on('error', () => {})
    socket.on('data', (chunk) => {
      buffered += chunk.toString('latin1')
      while (buffered.includes('\r\n\r\n')) {
        const head = buffered.slice(0, buffered.indexOf('\r\n\r\n'))
        buffered = buffered.slice(buffered.indexOf('\r\n\r\n') + 4)
        const path = head.split(' ')[1]
        requests.push(path)
        socket.write(Buffer.from(answer(path), 'latin1'))
      }
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    base: `http://127.0.0.1:${port}`,
    requests,
    stop: () => new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy()
      server.close(() => resolve())
    }),
  }
}
const found = (location: string) => `HTTP/1.1 302 Found\r\nlocation: ${location}\r\ncontent-length: 0\r\n\r\n`
const answered = 'HTTP/1.1 200 OK\r\ncontent-length: 4\r\n\r\ndone'

describe('a Location a server on this machine writes byte for byte, followed by bray and by the platform', () => {
  it.each(['/next ', '/next\t'])('fails the fetch both ways on %j, with the same error', async (location) => {
    const outcomes: unknown[] = []
    for (const mayNotReadBack of [true, false]) {
      platform.mayNotReadBack = mayNotReadBack
      const server = await serveRaw(path => (path === '/start' ? found(location) : answered))
      try {
        outcomes.push(await outcome(brayFetch(`${server.base}/start`)))
        expect(server.requests).toEqual(['/start'])
      } finally {
        await server.stop()
      }
    }

    expect(outcomes[0]).toEqual(outcomes[1])
    expect(outcomes[0]).toEqual({ error: 'TypeError: fetch failed', cause: stringFieldError(location) })
  })

  it('keeps a byte order mark at its start both ways', async () => {
    for (const mayNotReadBack of [true, false]) {
      platform.mayNotReadBack = mayNotReadBack
      const server = await serveRaw(path => (path === '/start' ? found('\xef\xbb\xbf/next') : answered))
      try {
        expect(await outcome(brayFetch(`${server.base}/start`))).toEqual({ status: 200, body: 'done' })
        expect(server.requests).toEqual(['/start', '/%EF%BB%BF/next'])
      } finally {
        await server.stop()
      }
    }
  })
})
