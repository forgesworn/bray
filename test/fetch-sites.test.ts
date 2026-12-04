import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SigningContext } from '../src/signing-context.js'
import type { RelayPool as RelayPoolType } from '../src/relay-pool.js'
import { RelayPool } from '../src/relay-pool.js'
import { handleAdminCall } from '../src/admin/handlers.js'
import { handleNip05Lookup } from '../src/identity/nip05.js'
import { clearCredentials, handleMarketplaceCall, handleMarketplaceProbe, storeCredential } from '../src/marketplace/handlers.js'
import { handleRelayCurl } from '../src/relay/curl.js'
import { handleRelayInfo, handleRelayList } from '../src/relay/handlers.js'
import { fetchNip11Quiet, handleRelayCompare, handleRelayNipSearch, handleRelayRecommend } from '../src/relay/intelligence-handlers.js'
import {
  handleBlossomCheck,
  handleBlossomDelete,
  handleBlossomDownload,
  handleBlossomList,
  handleBlossomMirror,
  handleBlossomUpload,
  handleBlossomVerify,
} from '../src/social/blossom.js'
import { handleNipList, handleNipShow } from '../src/util/handlers.js'
import { handleRelayHealth } from '../src/workflow/handlers.js'

// Whether the platform's URL parser may write a host it cannot read back is decided once per platform.
// Here each test says which kind of platform it runs as
const platform = vi.hoisted(() => ({ mayNotReadBack: true }))
vi.mock('../src/url-readback.js', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  hostsMayNotReadBack: () => platform.mayNotReadBack,
}))

afterEach(() => {
  vi.unstubAllGlobals()
  clearCredentials()
  platform.mayNotReadBack = true
})

const RELAY = 'wss://relay.example.com'
const SHA = 'ab'.repeat(32)
const ctx = {
  activeNpub: 'npub1someone',
  activePublicKeyHex: 'cd'.repeat(32),
  getSigningFunction: () => async (template: object) => ({ ...template, id: '00'.repeat(32), pubkey: 'cd'.repeat(32), sig: '11'.repeat(64) }),
} as unknown as SigningContext

/** A relay pool that holds one relay and answers every query with nothing */
function relayPool(relays: string[] = [RELAY]) {
  return {
    getRelays: () => ({ read: relays, write: relays }),
    checkSharedRelays: () => [],
    query: async () => [],
    queryDirect: async () => [],
    publishDirect: async () => ({ success: false, allAccepted: false, accepted: [], rejected: [], errors: [] }),
  } as unknown as RelayPoolType
}
/** A relay pool through which the active identity's contacts list RELAY in their kind 10002 relay lists */
function contactsPool() {
  const contact = 'ef'.repeat(32)
  return {
    ...relayPool([]),
    query: async (_npub: string, filter: { kinds: number[] }) => filter.kinds[0] === 3
      ? [{ pubkey: ctx.activePublicKeyHex, created_at: 1, kind: 3, tags: [['p', contact]], content: '' }]
      : [{ pubkey: contact, created_at: 1, kind: 10002, tags: [['r', RELAY]], content: '' }],
  } as unknown as RelayPoolType
}

interface Call { url: string, init: RequestInit }
/** A global fetch that sends each URL given to the path /moved on its origin, and answers there with the answer given */
function movedOnce(answer: () => Response) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init: { ...init } })
    return new URL(url).pathname === '/moved' ? answer() : new Response(null, { status: 302, headers: { location: '/moved' } })
  })
  return calls
}
const json = (value: unknown, type = 'application/json') => () => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': type } })
const bytes = () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'image/png' } })
const text = (value: string) => () => new Response(value, { status: 200 })

/** Each of bray's fetching helpers, a URL it fetches first, and what the moved resource answers */
const HELPERS: Array<[string, () => Promise<unknown>, string, () => Response]> = [
  ['the NIP-11 fetch of relay-info', () => handleRelayInfo(RELAY), 'https://relay.example.com', json({ name: 'relay' }, 'application/nostr+json')],
  ['the quiet NIP-11 fetch', () => fetchNip11Quiet(RELAY), 'https://relay.example.com', json({ name: 'relay' })],
  ['the relay list health check', () => handleRelayList(ctx, relayPool()), 'https://relay.example.com', json({})],
  ['the relay comparison', () => handleRelayCompare(ctx, relayPool(), { relays: [RELAY] }), 'https://relay.example.com', json({ supported_nips: [1] })],
  ['the relay NIP search', () => handleRelayNipSearch(ctx, relayPool(), { nips: [1], candidateRelays: [RELAY] }), 'https://relay.example.com', json({ supported_nips: [1] })],
  ['the relay recommendation', () => handleRelayRecommend(ctx, contactsPool(), {}), 'https://relay.example.com', json({ supported_nips: [1] })],
  ['the relay health workflow', () => handleRelayHealth(ctx, relayPool(), {}), 'https://relay.example.com', json({})],
  ['the relay self pubkey fetch', () => new RelayPool({ allowClearnet: true, defaultRelays: [] }, { publish: () => [], querySync: async () => [], destroy: () => {} }).getRelaySelfPubkey(RELAY), 'https://relay.example.com', json({ self: 'ef'.repeat(32) }, 'application/nostr+json')],
  ['relay curl', () => handleRelayCurl(null, { relay: RELAY, path: '/info' }), 'https://relay.example.com/info', json({})],
  ['the NIP-86 admin call', () => handleAdminCall(ctx, { relay: 'https://relay.example.com', method: 'supportedmethods' }), 'https://relay.example.com', json({ result: [] })],
  ['the NIP-05 document fetch', () => handleNip05Lookup('alice@example.com'), 'https://example.com/.well-known/nostr.json?name=alice', json({ names: { alice: 'ef'.repeat(32) } })],
  ['the marketplace probe', () => handleMarketplaceProbe('https://service.example.com/api'), 'https://service.example.com/api', json({})],
  ['the marketplace call', () => {
    storeCredential('paid', 'macaroon', 'preimage', 'https://service.example.com/challenge')
    return handleMarketplaceCall({ url: 'https://service.example.com/api', credentialId: 'paid' })
  }, 'https://service.example.com/api', json({})],
  ['the Blossom upload', () => handleBlossomUpload(ctx, { server: 'https://blossom.example.com', data: new Uint8Array([1, 2, 3, 4]) }), 'https://blossom.example.com/upload', json({ url: 'https://blossom.example.com/x', sha256: SHA, size: 4 })],
  ['the Blossom list', () => handleBlossomList({ server: 'https://blossom.example.com', pubkeyHex: 'cd'.repeat(32) }), `https://blossom.example.com/list/${'cd'.repeat(32)}`, json([])],
  ['the Blossom download', () => handleBlossomDownload({ server: 'https://blossom.example.com', sha256: SHA }), `https://blossom.example.com/${SHA}`, bytes],
  ['the Blossom delete', () => handleBlossomDelete(ctx, { server: 'https://blossom.example.com', sha256: SHA }), `https://blossom.example.com/${SHA}`, text('')],
  ['the Blossom mirror source', () => handleBlossomMirror(ctx, { servers: ['https://mirror.example.com'], sourceUrl: 'https://source.example.com/blob' }), 'https://source.example.com/blob', bytes],
  ['the Blossom check', () => handleBlossomCheck({ server: 'https://blossom.example.com', sha256: SHA, verify: true }), `https://blossom.example.com/${SHA}`, bytes],
  ['the Blossom media check of a note', () => handleBlossomVerify({ content: `see https://media.example.com/${SHA}.png`, verifyHash: true }), `https://media.example.com/${SHA}.png`, bytes],
  ['the NIP list', () => handleNipList(), 'https://raw.githubusercontent.com/nostr-protocol/nips/master/README.md', text('- [NIP-01](01.md) - Basic protocol')],
  ['the NIP text', () => handleNipShow(1), 'https://raw.githubusercontent.com/nostr-protocol/nips/master/01.md', text('# NIP-01')],
]

describe('bray\'s fetching helpers, on a platform whose URL parser may write a host it cannot read back', () => {
  it.each(HELPERS)('ask the platform not to follow a redirect for %s, and follow it themselves', async (_name, run, first, answer) => {
    const calls = movedOnce(answer)

    await run().catch(() => undefined)

    const moved = new URL('/moved', first).href
    expect(calls.map(call => call.url)).toEqual(expect.arrayContaining([first, moved]))
    expect(calls.map(call => call.url).indexOf(moved)).toBe(calls.map(call => call.url).indexOf(first) + 1)
    expect(new Set(calls.map(call => call.init.redirect))).toEqual(new Set(['manual']))
  })
})

describe('bray\'s fetching helpers, on a platform whose URL parser reads back every host it writes', () => {
  it.each(HELPERS)('leave a redirect to the platform for %s, with the request as before', async (_name, run, first, answer) => {
    platform.mayNotReadBack = false
    const calls = movedOnce(answer)

    await run().catch(() => undefined)

    expect(calls[0]?.url).toBe(first)
    expect(calls.map(call => call.url)).not.toContain(new URL('/moved', first).href)
    for (const call of calls) expect(call.init).not.toHaveProperty('redirect')
  })
})
