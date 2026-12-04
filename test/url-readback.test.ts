import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Event as NostrEvent } from 'nostr-tools'
import { validatePublicUrl } from '../src/validation.js'
import { parseRelayTags } from '../src/nip65.js'
import { RelayPool } from '../src/relay-pool.js'
import type { PoolLike } from '../src/relay-pool.js'
import { stubUnreadableHost, WRITTEN_HOST } from './helpers/unreadable-url.js'

/** A relay URL whose host the stubbed URL parser writes in a form it cannot read back */
const UNREADABLE_RELAY = 'wss://üxn--.example'
const READABLE_RELAY = 'wss://relay.example.com'
const EVENT = { id: 'aa'.repeat(32), pubkey: 'bb'.repeat(32), sig: 'cc'.repeat(64), kind: 1, created_at: 1, tags: [], content: '' } as NostrEvent

/** An underlying pool whose every method records that it was asked */
function recordingPool(): PoolLike & { asked: () => string[] } {
  const asked: string[] = []
  const record = <T>(name: string, answer: () => T) => vi.fn((..._args: unknown[]) => { asked.push(name); return answer() })
  return {
    publish: record('publish', () => [Promise.resolve('ok')]),
    querySync: record('querySync', () => Promise.resolve([])),
    subscribeMany: record('subscribeMany', () => ({ close: () => {} })),
    ensureRelay: record('ensureRelay', () => Promise.reject(new Error('not connected'))),
    destroy: vi.fn(),
    asked: () => asked,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the stubbed URL parser', () => {
  beforeEach(() => {
    stubUnreadableHost()
  })

  it('reads the host as written outside and writes it in the form it turns away', () => {
    const url = new URL('https://üxn--.example/path')

    expect(url.hostname).toBe(WRITTEN_HOST)
    expect(() => new URL(url.href)).toThrow(TypeError)
    expect(() => new URL('/next', url.href)).toThrow(TypeError)
    expect(new URL('https://relay.example.com/').href).toBe('https://relay.example.com/')
  })
})

describe('a URL whose host the URL parser cannot read back as written', () => {
  beforeEach(() => {
    stubUnreadableHost()
  })

  it.each(['https://üxn--.example/', UNREADABLE_RELAY, 'https://üxn--.example/.well-known/nostr.json?name=alice'])(
    'is refused as malformed by the public URL check: %s',
    (url) => {
      expect(() => validatePublicUrl(url)).toThrow('URL is malformed')
    },
  )

  it.each(['https://relay.example.com/', READABLE_RELAY, 'https://blossom.example.com/upload'])(
    'leaves a URL whose host reads back to the public URL check as before: %s',
    (url) => {
      expect(() => validatePublicUrl(url)).not.toThrow()
    },
  )

  it('is left out of a kind 10002 relay list, as a private-network entry is', () => {
    const relays = parseRelayTags([
      ['r', UNREADABLE_RELAY],
      ['r', READABLE_RELAY, 'read'],
      ['r', `${UNREADABLE_RELAY}/`, 'write'],
    ])

    expect(relays).toEqual({ read: [READABLE_RELAY], write: [] })
  })
})

describe.each([false, true])('the relay pool, with private relays allowed: %s', (allowPrivateRelays) => {
  beforeEach(() => {
    stubUnreadableHost()
  })

  const config = (defaultRelays: string[] = []) => ({ allowClearnet: true, allowPrivateRelays, defaultRelays })

  it('refuses a default relay whose host the URL parser cannot read back', () => {
    expect(() => new RelayPool(config([UNREADABLE_RELAY]), recordingPool())).toThrow('Invalid default relay URL')
  })

  it('refuses such a relay in a relay set and keeps the set it had', () => {
    const pool = new RelayPool(config([READABLE_RELAY]), recordingPool())

    expect(() => pool.reconfigure('npub1someone', { read: [UNREADABLE_RELAY], write: [READABLE_RELAY] })).toThrow('Invalid relay URL')
    expect(pool.getRelays('npub1someone')).toEqual({ read: [READABLE_RELAY], write: [READABLE_RELAY] })
  })

  const operations: Array<[string, (pool: RelayPool, relay: string) => Promise<unknown>]> = [
    ['queryDirect', (pool, relay) => pool.queryDirect([relay], { kinds: [1] })],
    ['publishDirect', (pool, relay) => pool.publishDirect([relay], EVENT)],
    ['subscribe', (pool, relay) => pool.subscribe([relay], { kinds: [1] }, () => {})],
    ['countDirect', (pool, relay) => pool.countDirect([relay], { kinds: [1] })],
    ['authenticate', (pool, relay) => pool.authenticate(relay)],
    ['reconcileDirect', (pool, relay) => pool.reconcileDirect(relay, [], { kinds: [1] })],
    ['getRelaySelfPubkey', (pool, relay) => pool.getRelaySelfPubkey(relay)],
  ]

  it.each(operations)('refuses such a relay in %s before the underlying pool or the network is asked', async (_name, operate) => {
    const underlying = recordingPool()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const pool = new RelayPool(config(), underlying)

    const outcome = await operate(pool, UNREADABLE_RELAY).then(() => 'settled', (error: Error) => error.message)

    expect(outcome).toMatch(/^Invalid relay URL/)
    expect(underlying.asked()).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('hands a relay whose host reads back to the underlying pool as before', async () => {
    const underlying = recordingPool()
    const pool = new RelayPool(config(), underlying)

    await pool.queryDirect([READABLE_RELAY], { kinds: [1] })
    await pool.publishDirect([READABLE_RELAY], EVENT)

    expect(underlying.querySync).toHaveBeenCalledWith([READABLE_RELAY], { kinds: [1] }, {})
    expect(underlying.publish).toHaveBeenCalledWith([READABLE_RELAY], EVENT, {})
  })
})

// The URL and the check, on the platform running these tests
describe('on this platform', () => {
  it('refuses the relay URL exactly where its URL parser cannot read the host back', () => {
    const url = new URL(UNREADABLE_RELAY)
    let readsBack: boolean
    try {
      readsBack = new URL(url.href).hostname === url.hostname
    } catch {
      readsBack = false
    }
    const refused = (() => {
      try {
        validatePublicUrl(UNREADABLE_RELAY)
        return false
      } catch {
        return true
      }
    })()

    expect(refused).toBe(!readsBack)
  })
})
