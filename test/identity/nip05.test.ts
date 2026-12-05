import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { handleNip05Lookup, handleNip05Verify, handleNip05Relays, verifyNip05 } from '../../src/identity/nip05.js'

// Whether the platform's URL parser may write a host it cannot read back is decided once per platform.
// The tests that name a kind of platform run as that kind; the rest run as one that may
const platform = vi.hoisted(() => ({ mayNotReadBack: true }))
vi.mock('../../src/url-readback.js', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  hostsMayNotReadBack: () => platform.mayNotReadBack,
}))

const VALID_RESPONSE = JSON.stringify({
  names: { bob: 'abc123def456abc123def456abc123def456abc123def456abc123def456abc1' },
  relays: { abc123def456abc123def456abc123def456abc123def456abc123def456abc1: ['wss://relay.example.com'] },
})

const NO_RELAYS_RESPONSE = JSON.stringify({
  names: { alice: 'def456abc123def456abc123def456abc123def456abc123def456abc123def4' },
})

afterEach(() => {
  vi.unstubAllGlobals()
  platform.mayNotReadBack = true
})

describe('handleNip05Lookup', () => {
  it('resolves identifier to pubkey and relay hints', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: () => VALID_RESPONSE }))
    const result = await handleNip05Lookup('bob@example.com')
    expect(result.pubkey).toBe('abc123def456abc123def456abc123def456abc123def456abc123def456abc1')
    expect(result.relays).toEqual(['wss://relay.example.com'])
    expect(result.identifier).toBe('bob@example.com')
  })

  it('returns no relays when not present', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: () => NO_RELAYS_RESPONSE }))
    const result = await handleNip05Lookup('alice@example.com')
    expect(result.pubkey).toBe('def456abc123def456abc123def456abc123def456abc123def456abc123def4')
    expect(result.relays).toBeUndefined()
  })

  it('throws on invalid identifier format', async () => {
    await expect(handleNip05Lookup('noatsign')).rejects.toThrow(/user@domain/)
  })

  it.each([
    ['path', 'bob@example.com/'],
    ['query', 'bob@example.com?'],
    ['fragment', 'bob@example.com#'],
    ['port', 'bob@example.com:443'],
    ['escaped hostname', 'bob@ex%61mple.com'],
    ['whitespace', 'bob@exam\tple.com'],
    ['extra separator', 'bob@example.com@'],
  ])('requires a bare host before fetching the document: %s', async (_part, identifier) => {
    const fetch = vi.fn().mockRejectedValue(new Error('unexpected NIP-05 request'))
    vi.stubGlobal('fetch', fetch)

    await expect(handleNip05Lookup(identifier)).rejects.toThrow(/Invalid NIP-05/)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('throws when name not found', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: () => JSON.stringify({ names: {} }) }))
    await expect(handleNip05Lookup('ghost@example.com')).rejects.toThrow(/No pubkey/)
  })

  it('throws on HTTP error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, statusText: 'Not Found' }))
    await expect(handleNip05Lookup('bob@gone.com')).rejects.toThrow(/404/)
  })

  it('throws on oversized response', async () => {
    const big = 'x'.repeat(256 * 1024 + 1)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: () => big }))
    await expect(handleNip05Lookup('bob@big.com')).rejects.toThrow(/too large/)
  })

  it('rejects private network URLs', async () => {
    await expect(handleNip05Lookup('bob@127.0.0.1')).rejects.toThrow(/private/)
  })
})

describe('handleNip05Verify', () => {
  it('returns verified true when pubkey matches', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: () => VALID_RESPONSE }))
    const result = await handleNip05Verify(
      'abc123def456abc123def456abc123def456abc123def456abc123def456abc1',
      'bob@example.com',
    )
    expect(result.verified).toBe(true)
  })

  it('returns verified false when pubkey does not match', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: () => VALID_RESPONSE }))
    const result = await handleNip05Verify('wrong_pubkey_value_here_padded_to_64_chars_0000000000000000000000', 'bob@example.com')
    expect(result.verified).toBe(false)
  })

  it('returns verified false on network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
    const result = await handleNip05Verify('abc123', 'bob@offline.com')
    expect(result.verified).toBe(false)
  })
})

describe('handleNip05Relays', () => {
  it('returns relay map when present', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: () => VALID_RESPONSE }))
    const result = await handleNip05Relays('bob@example.com')
    expect(result.relays).toHaveProperty('abc123def456abc123def456abc123def456abc123def456abc123def456abc1')
  })

  it('returns empty object when no relays field', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: () => NO_RELAYS_RESPONSE }))
    const result = await handleNip05Relays('alice@example.com')
    expect(result.relays).toEqual({})
  })
})

describe('verifyNip05 (shared helper)', () => {
  it('returns true for matching pubkey', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: () => VALID_RESPONSE }))
    const ok = await verifyNip05('abc123def456abc123def456abc123def456abc123def456abc123def456abc1', 'bob@example.com')
    expect(ok).toBe(true)
  })

  it('returns false for non-matching pubkey', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: () => VALID_RESPONSE }))
    const ok = await verifyNip05('0000000000000000000000000000000000000000000000000000000000000000', 'bob@example.com')
    expect(ok).toBe(false)
  })
})

describe('the NIP-05 document fetch, which follows no redirect', () => {
  const ALICE = 'def456abc123def456abc123def456abc123def456abc123def456abc123def4'
  const DOCUMENT = 'https://example.com/.well-known/nostr.json?name=alice'
  /** What a lookup ends with: the pubkey it resolves to, or the message it fails with */
  const lookedUp = (identifier: string) => handleNip05Lookup(identifier).then(result => result.pubkey, (error: Error) => error.message)

  /** A global fetch that has moved the document to another path on the same domain, where it names alice */
  function movedDocument() {
    const calls: Array<{ url: string, init: RequestInit }> = []
    vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
      calls.push({ url: String(input), init: { ...init } })
      return String(input) === DOCUMENT
        ? new Response(null, { status: 302, statusText: 'Found', headers: { location: '/moved.json' } })
        : new Response(NO_RELAYS_RESPONSE, { status: 200 })
    })
    return calls
  }

  it.each([true, false])('reads a moved document as a failed answer, where the URL parser may not read a host back: %s', async (mayNotReadBack) => {
    platform.mayNotReadBack = mayNotReadBack
    const calls = movedDocument()

    expect(await lookedUp('alice@example.com')).toBe('NIP-05 fetch failed: 302 Found')
    expect(await handleNip05Verify(ALICE, 'alice@example.com')).toEqual({ verified: false, identifier: 'alice@example.com', pubkey: ALICE })
    expect(await verifyNip05(ALICE, 'alice@example.com')).toBe(false)
    expect(calls.map(call => [call.url, call.init.redirect])).toEqual([[DOCUMENT, 'manual'], [DOCUMENT, 'manual'], [DOCUMENT, 'manual']])
  })

  it.each([true, false])('resolves a document that is not moved, where the URL parser may not read a host back: %s', async (mayNotReadBack) => {
    platform.mayNotReadBack = mayNotReadBack
    const calls: RequestInit[] = []
    vi.stubGlobal('fetch', async (_input: unknown, init?: RequestInit) => {
      calls.push({ ...init })
      return new Response(NO_RELAYS_RESPONSE, { status: 200 })
    })

    expect((await handleNip05Lookup('alice@example.com')).pubkey).toBe(ALICE)
    expect(calls.map(init => init.redirect)).toEqual(['manual'])
  })

  const REDIRECTS: Array<[number, string]> = [[301, 'Moved Permanently'], [302, 'Found'], [303, 'See Other'], [307, 'Temporary Redirect'], [308, 'Permanent Redirect']]
  const LOCATIONS = ['relative', 'same-host absolute', 'other-host absolute', 'missing'] as const
  const OTHER = '1'.repeat(64)
  const OTHER_DOCUMENT = JSON.stringify({ names: { alice: OTHER } })

  it.each([true, false])('reads every kind of redirect a server on this machine gives as a failed answer, where the URL parser may not read a host back: %s', async (mayNotReadBack) => {
    platform.mayNotReadBack = mayNotReadBack
    const servers: Array<ReturnType<typeof createServer>> = []
    const listen = async (handler: Parameters<typeof createServer>[1]) => {
      const server = createServer(handler)
      servers.push(server)
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
      return `${(server.address() as AddressInfo).port}`
    }
    const seen: string[] = []
    const elsewhere = await listen((request, response) => {
      seen.push(`other ${request.url}`)
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(OTHER_DOCUMENT)
    })
    let redirect: { status: number, location: string | undefined } = { status: 302, location: undefined }
    const home = await listen((request, response) => {
      seen.push(`home ${request.url}`)
      if (request.url?.startsWith('/.well-known/nostr.json')) {
        // The body of the redirect is itself a document that names another key
        response.writeHead(redirect.status, {
          'content-type': 'application/json',
          ...(redirect.location === undefined ? {} : { location: redirect.location }),
        })
        response.end(OTHER_DOCUMENT)
      } else {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(OTHER_DOCUMENT)
      }
    })
    const platformFetch = globalThis.fetch
    // Sends what is for example.com to this server
    vi.stubGlobal('fetch', (input: unknown, init?: RequestInit) => platformFetch(String(input).replace('https://example.com', `http://127.0.0.1:${home}`), init))
    try {
      for (const [status, reason] of REDIRECTS) {
        for (const kind of LOCATIONS) {
          const location = {
            relative: '/moved.json',
            'same-host absolute': `http://127.0.0.1:${home}/moved.json`,
            'other-host absolute': `http://localhost:${elsewhere}/moved.json`,
            missing: undefined,
          }[kind]
          redirect = { status, location }
          seen.length = 0

          expect(await lookedUp('alice@example.com'), `${status} with a ${kind} location`).toBe(`NIP-05 fetch failed: ${status} ${reason}`)
          expect(seen, `${status} with a ${kind} location`).toEqual(['home /.well-known/nostr.json?name=alice'])
        }
      }
    } finally {
      for (const server of servers) {
        server.closeAllConnections()
        await new Promise(resolve => server.close(resolve))
      }
    }
  })
})
