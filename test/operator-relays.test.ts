import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BunkerContext, parseBunkerUri } from '../src/bunker-context.js'
import { pairWithNostrConnect } from '../src/bunker-pair.js'
import { startBunker } from '../src/bunker.js'
import type { IdentityContext } from '../src/context.js'
import type { RelayPool } from '../src/relay-pool.js'
import type { SigningContext } from '../src/signing-context.js'
import { upstreamWallet } from '../src/wallet-service/upstream.js'
import { handleZapBalance, handleZapListTransactions } from '../src/zap/handlers.js'
import { buildNwcUri, createMockWallet } from './zap/mock-nwc-wallet.js'
import { stubUnreadableHost } from './helpers/unreadable-url.js'

const SIGNER = 'ab'.repeat(32)
const CLIENT_SECRET = 'cd'.repeat(32)
/** A relay whose host the stubbed URL parser writes in a form it cannot read back */
const UNREADABLE = 'wss://üxn--.example'
const READABLE = 'wss://relay.example.com'

beforeEach(() => {
  stubUnreadableHost()
})

/** The state directories this test made, removed after it */
const made: string[] = []
const stateDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bray-operator-relays-'))
  made.push(dir)
  return dir
}

afterEach(() => {
  vi.unstubAllGlobals()
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('a relay in a bunker URI whose host the URL parser cannot read back', () => {
  const uris: Array<[string, string]> = [
    ['written as it is', `bunker://${SIGNER}?relay=${UNREADABLE}`],
    ['percent-encoded as a parameter', `bunker://${SIGNER}?relay=${encodeURIComponent(UNREADABLE)}`],
    ['with its host written in percent escapes', `bunker://${SIGNER}?relay=${encodeURIComponent('wss://%C3%BCxn--.example')}`],
    ['after a relay whose host reads back', `bunker://${SIGNER}?relay=${encodeURIComponent(READABLE)}&relay=${UNREADABLE}`],
    ['written without a scheme, as a relay pool reads one as wss://', `bunker://${SIGNER}?relay=üxn--.example`],
    ['written from //, as a relay pool reads one as wss://', `bunker://${SIGNER}?relay=${encodeURIComponent('//üxn--.example')}`],
  ]

  it.each(uris)('is refused, %s', (_name, uri) => {
    expect(() => parseBunkerUri(uri)).toThrow(/^Invalid bunker URI: malformed relay URL/)
  })

  it.each(uris)('keeps the bunker client from starting, %s', (_name, uri) => {
    let client: BunkerContext | undefined
    try {
      expect(() => { client = BunkerContext.create(uri, stateDir()) }).toThrow(/^Invalid bunker URI: malformed relay URL/)
    } finally {
      client?.destroy()
    }
  })

  it('leaves a bunker URI whose relays read back as before', () => {
    expect(parseBunkerUri(`bunker://${SIGNER}?relay=${encodeURIComponent(READABLE)}&secret=pairing`)).toEqual({
      pubkey: SIGNER,
      relays: [READABLE],
      connectSecret: 'pairing',
    })
  })

  it('leaves a relay written without a scheme whose host reads back as before', () => {
    expect(parseBunkerUri(`bunker://${SIGNER}?relay=relay.example.com`).relays).toEqual(['relay.example.com'])
  })
})

describe('a relay given to the bunker commands whose host the URL parser cannot read back', () => {
  it('is refused for nostrconnect pairing, before any relay is asked', async () => {
    const outcome = await pairWithNostrConnect({ relays: [READABLE, UNREADABLE], timeoutMs: 300, stateDir: stateDir(), onUri: () => {} })
      .then(() => 'paired', (error: Error) => error.message)

    expect(outcome).toBe(`not a relay URL: ${UNREADABLE}`)
  })

  it.each([UNREADABLE, 'üxn--.example'])('is refused by the bunker daemon, before any relay is asked: %s', (relay) => {
    let bunker: ReturnType<typeof startBunker> | undefined
    try {
      expect(() => { bunker = startBunker({ ctx: {} as IdentityContext, relays: [READABLE, relay], quiet: true, stateDir: stateDir() }) })
        .toThrow(`Invalid relay URL: ${relay}`)
    } finally {
      bunker?.close()
    }
  })
})

describe('a relay in an NWC URI whose host the URL parser cannot read back', () => {
  const ctx = {} as SigningContext
  const pool = {} as RelayPool
  const asks: Array<[string, (uri: string, transport: ReturnType<typeof createMockWallet>['transport']) => Promise<unknown>]> = [
    ['the balance', (nwcUri, transport) => handleZapBalance(ctx, pool, { nwcUri, transport })],
    ['the transaction list', (nwcUri, transport) => handleZapListTransactions(ctx, pool, { nwcUri, transport })],
    ['the wallet service\'s upstream balance', (uri, transport) => upstreamWallet({ uri, transport }).balanceMsat()],
  ]

  it.each(asks)('is refused when asking for %s, before the wallet is asked', async (_name, ask) => {
    const wallet = createMockWallet({ balance: 21_000 })

    const outcome = await ask(buildNwcUri(wallet.pubkey, CLIENT_SECRET, UNREADABLE), wallet.transport)
      .then(() => 'answered', (error: Error) => error.message)

    expect(outcome).toBe('NWC relay URL is invalid')
    expect(wallet.history).toEqual([])
  })

  it('leaves an NWC URI whose relays read back as before', async () => {
    const wallet = createMockWallet({ balance: 21_000 })

    expect(await handleZapBalance(ctx, pool, { nwcUri: buildNwcUri(wallet.pubkey, CLIENT_SECRET, READABLE), transport: wallet.transport }))
      .toMatchObject({ balance: 21_000 })
  })
})
