import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { npubEncode } from 'nostr-tools/nip19'

const dm = vi.hoisted(() => ({ send: vi.fn(), search: vi.fn() }))
vi.mock('../../src/social/dm.js', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  handleDmSend: dm.send,
}))
vi.mock('../../src/social/handlers.js', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  handleContactsSearch: dm.search,
}))

import { registerSocialTools } from '../../src/social/tools.js'

const CALLER = 'c'.repeat(64)
const CONTACT_KEY = '1'.repeat(64)
const DOCUMENT_KEY = 'def456abc123def456abc123def456abc123def456abc123def456abc123def4'

describe('dm-by-name recipient resolution', () => {
  let byName: (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }> }>

  beforeEach(() => {
    dm.send.mockReset()
    dm.search.mockReset()
    dm.send.mockResolvedValue({ protocol: 'nip17', event: { id: 'i'.repeat(64) }, publish: { accepted: [] } })
    const tools = new Map<string, (args: any) => Promise<any>>()
    const server = { registerTool: (name: string, _d: unknown, handler: any) => { tools.set(name, handler) } }
    registerSocialTools(server as any, {
      ctx: { activeNpub: npubEncode(CALLER), activePublicKeyHex: CALLER },
      pool: { query: vi.fn().mockResolvedValue([]) },
      nip65: {},
    } as any)
    byName = (args) => tools.get('dm-by-name')!({ message: 'hello', nip04: false, ...args })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const contact = (over: Record<string, unknown> = {}) => ({ pubkey: CONTACT_KEY, name: 'alice', nip05: 'alice@example.com', ...over })
  const answering = (response: () => Response) => vi.stubGlobal('fetch', async () => response())

  it('sends to the key in the document of an address', async () => {
    dm.search.mockResolvedValue([contact()])
    answering(() => new Response(JSON.stringify({ names: { alice: DOCUMENT_KEY } }), { status: 200 }))

    await byName({ name: 'alice@example.com' })

    expect(dm.send).toHaveBeenCalledTimes(1)
    expect(dm.send.mock.calls[0][2]).toMatchObject({ recipientPubkeyHex: DOCUMENT_KEY })
  })

  it.each<[string, () => Response, string]>([
    ['404', () => new Response(null, { status: 404, statusText: 'Not Found' }), 'NIP-05 fetch failed: 404 Not Found'],
    ['302', () => new Response(null, { status: 302, statusText: 'Found', headers: { location: '/moved.json' } }), 'NIP-05 fetch failed: 302 Found'],
    ['a document that does not name the user', () => new Response(JSON.stringify({ names: { bob: DOCUMENT_KEY } }), { status: 200 }), 'No pubkey found for alice@example.com'],
  ])('refuses an address whose document answers %s, and sends nothing', async (_title, response, message) => {
    dm.search.mockResolvedValue([contact()])
    answering(response)

    await expect(byName({ name: 'alice@example.com' })).rejects.toThrow(message)
    expect(dm.send).not.toHaveBeenCalled()
  })

  it.each(['npub1fan', 'nprofile1reader'])('resolves an address with a NIP-19-like local part: %s', async (localPart) => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ names: { [localPart]: DOCUMENT_KEY } })))
    vi.stubGlobal('fetch', fetch)

    const out = await byName({ name: localPart + '@example.com' })

    expect(fetch).toHaveBeenCalledWith(
      'https://example.com/.well-known/nostr.json?name=' + localPart,
      expect.objectContaining({ redirect: 'manual' }),
    )
    expect(dm.search).not.toHaveBeenCalled()
    expect(JSON.parse(out.content[0].text)).toMatchObject({ recipientPubkey: DOCUMENT_KEY })
  })

  it('requires a non-blank recipient name before searching contacts', async () => {
    dm.search.mockResolvedValue([])

    await expect(byName({ name: ' \t ' })).rejects.toThrow('Recipient name is required')
    expect(dm.search).not.toHaveBeenCalled()
    expect(dm.send).not.toHaveBeenCalled()
  })

  it('still matches a contact by a plain display name', async () => {
    dm.search.mockResolvedValue([contact()])
    const fetched = vi.fn()
    vi.stubGlobal('fetch', fetched)

    await byName({ name: 'alice' })

    expect(fetched).not.toHaveBeenCalled()
    expect(dm.send.mock.calls[0][2]).toMatchObject({ recipientPubkeyHex: CONTACT_KEY })
  })

  it.each([
    ['an address', 'bob@example.net'],
    ['a full-width at sign', 'bob\uFF20example.net'],
    ['a small at sign', 'bob\uFE6Bexample.net'],
    ['a bare domain', 'example.net'],
    ['an address with a note', 'bob@example.net (verified)'],
  ])('reports a contact by its plain name when its display name reads as %s', async (_title, chosen) => {
    dm.search.mockResolvedValue([contact({ name: chosen, displayName: chosen })])

    const out = await byName({ name: 'bob' })
    const body = JSON.parse(out.content[0].text)

    expect(body).toMatchObject({ sentTo: 'bob', recipientNpub: npubEncode(CONTACT_KEY), recipientPubkey: CONTACT_KEY })
    expect(out.content[0].text).not.toContain(chosen)
  })

  it('reports a recipient given as an address by that address and its npub', async () => {
    answering(() => new Response(JSON.stringify({ names: { alice: DOCUMENT_KEY } }), { status: 200 }))

    const out = await byName({ name: 'alice@example.com' })

    expect(JSON.parse(out.content[0].text)).toMatchObject({ sentTo: 'alice@example.com', recipientNpub: npubEncode(DOCUMENT_KEY), recipientPubkey: DOCUMENT_KEY })
  })

  it.each([' Alice@Example.COM ', 'ALICE@EXAMPLE.COM', '\tAlice@example.com\n'])('resolves an address in any case or spacing only through its document: %j', async (name) => {
    dm.search.mockResolvedValue([contact()])
    const fetched: string[] = []
    vi.stubGlobal('fetch', async (url: string) => { fetched.push(String(url)); return new Response(JSON.stringify({ names: { alice: DOCUMENT_KEY, Alice: DOCUMENT_KEY, ALICE: DOCUMENT_KEY } }), { status: 200 }) })

    await byName({ name })

    expect(fetched).toHaveLength(1)
    expect(dm.search).not.toHaveBeenCalled()
    expect(dm.send.mock.calls[0][2]).toMatchObject({ recipientPubkeyHex: DOCUMENT_KEY })
  })

  it.each(['alice\uFF20example.com', 'alice\uFE6Bexample.com'])('resolves %j through the document of the address it reads as', async (name) => {
    dm.search.mockResolvedValue([contact()])
    const fetched: string[] = []
    vi.stubGlobal('fetch', async (url: string) => { fetched.push(String(url)); return new Response(JSON.stringify({ names: { alice: DOCUMENT_KEY } }), { status: 200 }) })

    const out = await byName({ name })

    expect(fetched).toEqual(['https://example.com/.well-known/nostr.json?name=alice'])
    expect(dm.search).not.toHaveBeenCalled()
    expect(JSON.parse(out.content[0].text)).toMatchObject({ sentTo: 'alice@example.com', recipientPubkey: DOCUMENT_KEY })
  })

  it.each(['alice\uFF20example.com', 'alice\uFE6Bexample.com'])('refuses %j when its document does not resolve, and sends nothing', async (name) => {
    dm.search.mockResolvedValue([contact()])
    answering(() => new Response(null, { status: 404, statusText: 'Not Found' }))

    await expect(byName({ name })).rejects.toThrow('NIP-05 fetch failed: 404 Not Found')
    expect(dm.send).not.toHaveBeenCalled()
  })

  it('treats a name that holds an address anywhere as an address, and refuses it when the document does not resolve', async () => {
    dm.search.mockResolvedValue([contact()])
    answering(() => new Response(null, { status: 404, statusText: 'Not Found' }))

    await expect(byName({ name: 'alice@example.com (verified)' })).rejects.toThrow()
    expect(dm.search).not.toHaveBeenCalled()
    expect(dm.send).not.toHaveBeenCalled()
  })

  it('matches a contact by a plain name exactly as written', async () => {
    const full = '\uFF5A\uFF4F\uFF45'
    dm.search.mockImplementation(async (_p: unknown, _n: unknown, _k: unknown, query: string) =>
      query === full ? [contact({ name: full })] : [contact({ pubkey: '2'.repeat(64), name: 'zoe_impostor' })])

    await byName({ name: full })

    expect(dm.send.mock.calls[0][2]).toMatchObject({ recipientPubkeyHex: CONTACT_KEY })
  })

  it('finds a contact by a plain name written with surrounding spaces', async () => {
    dm.search.mockImplementation(async (_p: unknown, _n: unknown, _k: unknown, query: string) => query === 'plain' ? [contact()] : [])

    const out = await byName({ name: ' plain ' })

    expect(JSON.parse(out.content[0].text)).toMatchObject({ sentTo: 'plain', recipientPubkey: CONTACT_KEY })
  })

  it('keeps a bare domain as a plain name matched against contacts', async () => {
    dm.search.mockResolvedValue([contact()])
    const fetched = vi.fn()
    vi.stubGlobal('fetch', fetched)

    await byName({ name: 'example.com' })

    expect(fetched).not.toHaveBeenCalled()
    expect(dm.search).toHaveBeenCalledTimes(1)
    expect(dm.send.mock.calls[0][2]).toMatchObject({ recipientPubkeyHex: CONTACT_KEY })
  })

  it('lists contacts that match by npub with the name the user typed, and nothing they chose', async () => {
    const other = '2'.repeat(64)
    dm.search.mockResolvedValue([
      contact({ name: 'alice@example.com', displayName: 'alice\uFF20example.com' }),
      contact({ pubkey: other, name: 'Totally Legit Bob', displayName: 'example.org' }),
    ])

    const out = await byName({ name: 'alice' })
    const body = JSON.parse(out.content[0].text)

    expect(body.error).toBe(`Multiple contacts match "alice": ${npubEncode(CONTACT_KEY)}, ${npubEncode(other)}. Be more specific or use dm-send with the exact pubkey.`)
    expect(body.matches).toEqual([
      { pubkey: CONTACT_KEY, npub: npubEncode(CONTACT_KEY) },
      { pubkey: other, npub: npubEncode(other) },
    ])
    expect(dm.send).not.toHaveBeenCalled()
  })
})
