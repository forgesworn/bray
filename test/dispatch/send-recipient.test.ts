import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { npubEncode } from 'nostr-tools/nip19'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const handlers = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('../../src/dispatch/handlers.js', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  handleDispatchSend: handlers.send,
}))

import { registerDispatchTools } from '../../src/dispatch/tools.js'

const DOCUMENT_KEY = 'def456abc123def456abc123def456abc123def456abc123def456abc123def4'
const CARD_KEY = '1'.repeat(64)
const KNOWN_KEY = 'a'.repeat(64)

function card(pubkey: string, name: string, slug: string) {
  return {
    id: 'e'.repeat(64),
    pubkey,
    kind: 31990,
    created_at: 1_700_000_000,
    tags: [['d', slug], ['t', 'dispatch']],
    content: JSON.stringify({ name, taskTypes: ['think'], protocol: 'dispatch-v1' }),
    sig: 'f'.repeat(128),
  }
}

describe('dispatch-send recipient resolution', () => {
  let directory: string
  let send: (args: Record<string, unknown>) => Promise<unknown>
  let pool: { query: ReturnType<typeof vi.fn>, publish: ReturnType<typeof vi.fn> }

  beforeEach(() => {
    handlers.send.mockReset()
    handlers.send.mockImplementation(async (_ctx: unknown, _pool: unknown, args: { recipientName: string }) => ({ sent: true, messageType: 'think', taskId: 't1', recipientName: args.recipientName, publish: { accepted: [] } }))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    directory = mkdtempSync(join(tmpdir(), 'bray-send-recipient-'))
    const identities = join(directory, 'identities.md')
    writeFileSync(identities, `| Name | Hex Pubkey |\n| --- | --- |\n| known | ${KNOWN_KEY} |\n`)
    pool = {
      query: vi.fn().mockResolvedValue([card(CARD_KEY, 'alice@example.com', 'alice')]),
      publish: vi.fn(),
    }
    const tools = new Map<string, (args: Record<string, unknown>) => Promise<unknown>>()
    const server = { registerTool: (name: string, _config: unknown, handler: (args: Record<string, unknown>) => Promise<unknown>) => { tools.set(name, handler) } }
    registerDispatchTools(server as any, { ctx: { activeNpub: 'npub1active' }, pool, dispatchIdentitiesPath: identities } as any)
    send = (args) => tools.get('dispatch-send')!({ type: 'think', prompt: 'look at this', output: 'json', ...args })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    rmSync(directory, { recursive: true, force: true })
  })

  const answering = (response: () => Response) => vi.stubGlobal('fetch', async () => response())

  it('requires a non-blank recipient name before discovery', async () => {
    pool.query.mockResolvedValue([])

    await expect(send({ to: ' \t ' })).rejects.toThrow('Recipient name is required')
    expect(pool.query).not.toHaveBeenCalled()
    expect(handlers.send).not.toHaveBeenCalled()
  })

  it('refuses a NIP-05 recipient whose document answers 404, and sends nothing', async () => {
    answering(() => new Response(null, { status: 404, statusText: 'Not Found' }))

    await expect(send({ to: 'alice@example.com' })).rejects.toThrow('NIP-05 fetch failed: 404 Not Found')
    expect(handlers.send).not.toHaveBeenCalled()
    expect(pool.publish).not.toHaveBeenCalled()
  })

  it('refuses a NIP-05 recipient whose document answers 302, and sends nothing', async () => {
    answering(() => new Response(null, { status: 302, statusText: 'Found', headers: { location: '/moved.json' } }))

    await expect(send({ to: 'alice@example.com' })).rejects.toThrow('NIP-05 fetch failed: 302 Found')
    expect(handlers.send).not.toHaveBeenCalled()
    expect(pool.publish).not.toHaveBeenCalled()
  })

  it('looks up no card for a NIP-05 recipient whose document does not resolve', async () => {
    answering(() => new Response(null, { status: 404, statusText: 'Not Found' }))

    await expect(send({ to: 'alice@example.com' })).rejects.toThrow()
    expect(pool.query).not.toHaveBeenCalled()
  })

  it.each(['Alice@Example.com', ' alice@example.com ', '_@example.com'])('refuses a NIP-05 recipient written in another case or with spaces, and looks up no card: %j', async (to) => {
    pool.query.mockResolvedValue([card(CARD_KEY, to, 'alice')])
    answering(() => new Response(null, { status: 404, statusText: 'Not Found' }))

    await expect(send({ to })).rejects.toThrow('NIP-05 fetch failed: 404 Not Found')
    expect(pool.query).not.toHaveBeenCalled()
    expect(handlers.send).not.toHaveBeenCalled()
  })

  it.each<[string, () => Response, string]>([
    ['a 200 document that does not name the user', () => new Response(JSON.stringify({ names: { bob: DOCUMENT_KEY } }), { status: 200 }), 'No pubkey found for alice@example.com'],
    ['a 200 body that is not JSON', () => new Response('<html>not json</html>', { status: 200 }), 'JSON'],
    ['a dropped connection', () => { throw new TypeError('fetch failed') }, 'fetch failed'],
  ])('refuses a NIP-05 recipient whose document does not name it, and looks up no card: %s', async (_title, response, message) => {
    answering(response)

    await expect(send({ to: 'alice@example.com' })).rejects.toThrow(message)
    expect(pool.query).not.toHaveBeenCalled()
    expect(handlers.send).not.toHaveBeenCalled()
  })

  it('sends to the key in the document of an address, whatever card is present', async () => {
    answering(() => new Response(JSON.stringify({ names: { alice: DOCUMENT_KEY } }), { status: 200 }))

    await send({ to: 'alice@example.com' })

    expect(handlers.send).toHaveBeenCalledTimes(1)
    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: DOCUMENT_KEY, recipientName: 'alice@example.com' })
  })

  it('reports a card reached by its slug by the name that was given when its content names an address', async () => {
    await send({ to: 'Alice' })

    expect(handlers.send).toHaveBeenCalledTimes(1)
    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: CARD_KEY, recipientName: 'Alice' })
  })

  it('reports the real text of a card reached by its slug without the name its content chose', async () => {
    const out = await send({ to: 'alice', output: 'human' }) as { content: Array<{ text: string }> }

    expect(out.content[0].text).toContain('to alice\n')
    expect(out.content[0].text).not.toContain('example.com')
  })

  it.each([
    ['a plain word', 'Totally Legit Bob'],
    ['an address', 'alice@example.com'],
    ['a full-width at sign', 'alice\uFF20example.com'],
    ['a small at sign', 'alice\uFE6Bexample.com'],
    ['a bare domain', 'example.com'],
    ['an address with a note', 'alice@example.com (verified)'],
    ['an address in capitals', 'ALICE@EXAMPLE.COM'],
  ])('labels a card whose content names %s by what the user gave', async (_title, name) => {
    pool.query.mockResolvedValue([card(CARD_KEY, name, 'legit-slug')])

    const out = await send({ to: 'legit-slug', output: 'human' }) as { content: Array<{ text: string }> }

    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: CARD_KEY, recipientName: 'legit-slug' })
    expect(out.content[0].text).toContain('to legit-slug\n')
    expect(out.content[0].text).not.toContain(name)
  })

  it('lists the cards that match one name by npub only, with nothing they chose', async () => {
    const other = '2'.repeat(64)
    pool.query.mockResolvedValue([card(CARD_KEY, 'alice\uFF20example.com', 'alice'), card(other, 'Totally Legit Bob', 'alice')])

    const error = await send({ to: 'alice' }).catch((e: Error) => e)

    expect((error as Error).message).toContain('Multiple NIP-89')
    expect((error as Error).message).toContain(`  - ${npubEncode(CARD_KEY)}\n`)
    expect((error as Error).message).not.toContain('alice (')
    expect((error as Error).message).toContain(npubEncode(other))
    expect((error as Error).message).not.toMatch(/example\.com|Legit/)
  })

  it.each(['alice\uFF20example.com', 'alice\uFE6Bexample.com', ' Alice@Example.COM '])('resolves %j only through its document', async (to) => {
    const fetched: string[] = []
    vi.stubGlobal('fetch', async (url: string) => { fetched.push(String(url)); return new Response(JSON.stringify({ names: { alice: DOCUMENT_KEY, Alice: DOCUMENT_KEY } }), { status: 200 }) })

    await send({ to })

    expect(fetched).toHaveLength(1)
    expect(fetched[0]).toMatch(/^https:\/\/example\.com\/\.well-known\/nostr\.json\?name=/i)
    expect(pool.query).not.toHaveBeenCalled()
    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: DOCUMENT_KEY })
  })

  it.each(['alice\uFF20example.com', 'alice\uFE6Bexample.com'])('refuses %j when its document does not resolve, and sends nothing', async (to) => {
    answering(() => new Response(null, { status: 404, statusText: 'Not Found' }))

    await expect(send({ to })).rejects.toThrow('NIP-05 fetch failed: 404 Not Found')
    expect(pool.query).not.toHaveBeenCalled()
    expect(handlers.send).not.toHaveBeenCalled()
  })

  it('keeps a name from the identities file exactly as written', async () => {
    writeFileSync(join(directory, 'identities.md'), `| Name | Hex Pubkey |\n| --- | --- |\n| \uFB01ona | ${KNOWN_KEY} |\n`)
    const tools = new Map<string, (args: Record<string, unknown>) => Promise<unknown>>()
    registerDispatchTools({ registerTool: (name: string, _c: unknown, h: (a: Record<string, unknown>) => Promise<unknown>) => { tools.set(name, h) } } as any, { ctx: { activeNpub: 'npub1active' }, pool, dispatchIdentitiesPath: join(directory, 'identities.md') } as any)
    pool.query.mockResolvedValue([card(CARD_KEY, 'fiona', 'fiona')])

    await tools.get('dispatch-send')!({ type: 'think', prompt: 'p', output: 'json', to: '\uFB01ona' })

    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: KNOWN_KEY })
  })

  it.each([['\uFF42\uFF4F\uFF42\uFF12', 'bob2'], ['\uFF48\uFF45\uFF4C\uFF50\uFF45\uFF52', 'helper']])('matches a card by a plain name exactly as written: %j', async (to, other) => {
    pool.query.mockResolvedValue([card(CARD_KEY, other, other), card('3'.repeat(64), to, to)])

    await send({ to })

    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: '3'.repeat(64), recipientName: to })
  })

  it('finds a card by a plain name written with surrounding spaces', async () => {
    pool.query.mockResolvedValue([card(CARD_KEY, 'Helper', 'helper')])

    await send({ to: ' helper ' })

    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: CARD_KEY, recipientName: 'helper' })
  })

  it('keeps a bare domain as a plain name', async () => {
    pool.query.mockResolvedValue([card(CARD_KEY, 'Other', 'example.com')])
    const fetched = vi.fn()
    vi.stubGlobal('fetch', fetched)

    await send({ to: 'example.com' })

    expect(fetched).not.toHaveBeenCalled()
    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: CARD_KEY, recipientName: 'example.com' })
  })

  it('still resolves a plain name from the identities file', async () => {
    await send({ to: 'known' })

    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: KNOWN_KEY })
    expect(pool.query).not.toHaveBeenCalled()
  })
})
