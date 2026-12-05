import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { npubEncode } from 'nostr-tools/nip19'

const mocks = vi.hoisted(() => ({ search: vi.fn(), profile: vi.fn(), feed: vi.fn() }))
vi.mock('../../src/social/handlers.js', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  handleContactsSearch: mocks.search,
  handleSocialProfileGet: mocks.profile,
}))
vi.mock('../../src/social/notifications.js', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  handleFeed: mocks.feed,
}))

import { registerSocialTools } from '../../src/social/tools.js'

const CALLER = 'c'.repeat(64)
const CONTACT_KEY = '1'.repeat(64)
const OTHER_KEY = '2'.repeat(64)
const DOCUMENT_KEY = 'def456abc123def456abc123def456abc123def456abc123def456abc123def4'

type Result = { content: Array<{ text: string }> }

describe.each([
  ['feed-by-name', 'feed'],
  ['profile-by-name', 'profile'],
] as const)('%s recipient resolution', (toolName, kind) => {
  let run: (args: Record<string, unknown>) => Promise<Result>

  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset()
    mocks.feed.mockResolvedValue([])
    mocks.profile.mockResolvedValue({ name: 'profile of the key' })
    const tools = new Map<string, (args: any) => Promise<any>>()
    const server = { registerTool: (name: string, _d: unknown, handler: any) => { tools.set(name, handler) } }
    registerSocialTools(server as any, {
      ctx: { activeNpub: npubEncode(CALLER), activePublicKeyHex: CALLER },
      pool: { query: vi.fn().mockResolvedValue([]) },
      nip65: {},
    } as any)
    run = (args) => tools.get(toolName)!({ output: 'json', limit: 20, ...args })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const contact = (over: Record<string, unknown> = {}) => ({ pubkey: CONTACT_KEY, name: 'alice', nip05: 'alice@example.com', ...over })
  const answering = (response: () => Response) => vi.stubGlobal('fetch', async () => response())
  const document = () => answering(() => new Response(JSON.stringify({ names: { alice: DOCUMENT_KEY } }), { status: 200 }))
  const target = () => (kind === 'feed' ? mocks.feed.mock.calls[0][2].authors[0] : mocks.profile.mock.calls[0][2])

  it('reads the key in the document of an address', async () => {
    mocks.search.mockResolvedValue([contact()])
    document()

    await run({ name: 'alice@example.com' })

    expect(target()).toBe(DOCUMENT_KEY)
    expect(mocks.search).not.toHaveBeenCalled()
  })

  it.each<[string, () => Response, string]>([
    ['404', () => new Response(null, { status: 404, statusText: 'Not Found' }), 'NIP-05 fetch failed: 404 Not Found'],
    ['302', () => new Response(null, { status: 302, statusText: 'Found', headers: { location: '/moved.json' } }), 'NIP-05 fetch failed: 302 Found'],
    ['a document that does not name the user', () => new Response(JSON.stringify({ names: { bob: DOCUMENT_KEY } }), { status: 200 }), 'No pubkey found for alice@example.com'],
  ])('refuses an address whose document answers %s, and reads nothing', async (_title, response, message) => {
    mocks.search.mockResolvedValue([contact()])
    answering(response)

    await expect(run({ name: 'alice@example.com' })).rejects.toThrow(message)
    expect(mocks.feed).not.toHaveBeenCalled()
    expect(mocks.profile).not.toHaveBeenCalled()
  })

  it.each([' Alice@Example.COM ', 'ALICE@EXAMPLE.COM'])('resolves an address in any case or spacing only through its document: %j', async (name) => {
    mocks.search.mockResolvedValue([contact()])
    const fetched: string[] = []
    vi.stubGlobal('fetch', async (url: string) => { fetched.push(String(url)); return new Response(JSON.stringify({ names: { alice: DOCUMENT_KEY, Alice: DOCUMENT_KEY, ALICE: DOCUMENT_KEY } }), { status: 200 }) })

    await run({ name })

    expect(fetched).toHaveLength(1)
    expect(mocks.search).not.toHaveBeenCalled()
    expect(target()).toBe(DOCUMENT_KEY)
  })

  it.each(['alice＠example.com', 'alice﹫example.com'])('resolves %j through the document of the address it reads as', async (name) => {
    mocks.search.mockResolvedValue([contact()])
    const fetched: string[] = []
    vi.stubGlobal('fetch', async (url: string) => { fetched.push(String(url)); return new Response(JSON.stringify({ names: { alice: DOCUMENT_KEY } }), { status: 200 }) })

    await run({ name })

    expect(fetched).toEqual(['https://example.com/.well-known/nostr.json?name=alice'])
    expect(mocks.search).not.toHaveBeenCalled()
    expect(target()).toBe(DOCUMENT_KEY)
  })

  it.each(['alice＠example.com', 'alice﹫example.com'])('refuses %j when its document does not resolve, and reads nothing', async (name) => {
    mocks.search.mockResolvedValue([contact()])
    answering(() => new Response(null, { status: 404, statusText: 'Not Found' }))

    await expect(run({ name })).rejects.toThrow('NIP-05 fetch failed: 404 Not Found')
    expect(mocks.feed).not.toHaveBeenCalled()
    expect(mocks.profile).not.toHaveBeenCalled()
  })

  it('keeps a bare domain as a plain name matched against contacts', async () => {
    mocks.search.mockResolvedValue([contact()])
    const fetched = vi.fn()
    vi.stubGlobal('fetch', fetched)

    await run({ name: 'example.com' })

    expect(fetched).not.toHaveBeenCalled()
    expect(target()).toBe(CONTACT_KEY)
  })

  it('matches a contact by a plain name exactly as written', async () => {
    const full = '\uFF5A\uFF4F\uFF45'
    mocks.search.mockImplementation(async (_p: unknown, _n: unknown, _k: unknown, query: string) =>
      query === full ? [contact({ name: full })] : [contact({ pubkey: OTHER_KEY, name: 'zoe_impostor' })])

    await run({ name: full })

    expect(target()).toBe(CONTACT_KEY)
  })

  it('finds a contact by a plain name written with surrounding spaces', async () => {
    mocks.search.mockImplementation(async (_p: unknown, _n: unknown, _k: unknown, query: string) => query === 'plain' ? [contact()] : [])

    await run({ name: ' plain ' })

    expect(target()).toBe(CONTACT_KEY)
  })

  it('still matches a contact by a plain name', async () => {
    mocks.search.mockResolvedValue([contact()])

    await run({ name: 'alice' })

    expect(target()).toBe(CONTACT_KEY)
  })

  it('lists contacts that match by npub with the name the user typed, and nothing they chose', async () => {
    mocks.search.mockResolvedValue([
      contact({ name: 'alice@example.com', displayName: 'alice＠example.com' }),
      contact({ pubkey: OTHER_KEY, name: 'Totally Legit Bob', displayName: 'example.org' }),
    ])

    const body = JSON.parse((await run({ name: 'alice' })).content[0].text)

    expect(body.error).toBe(`Multiple contacts match "alice": ${npubEncode(CONTACT_KEY)}, ${npubEncode(OTHER_KEY)}. Be more specific.`)
    expect(body.matches).toEqual([
      { pubkey: CONTACT_KEY, npub: npubEncode(CONTACT_KEY) },
      { pubkey: OTHER_KEY, npub: npubEncode(OTHER_KEY) },
    ])
  })

  it('labels the result by the name given and the npub, never by a name the contact chose', async () => {
    mocks.search.mockResolvedValue([contact({ name: 'alice@example.com (verified)', displayName: 'alice＠example.com' })])

    const text = (await run({ name: 'alice' })).content[0].text
    const human = (await run({ name: 'alice', output: 'human' })).content[0].text

    expect(text).not.toMatch(/example\.com/)
    expect(human).not.toMatch(/example\.com/)
    if (kind === 'feed') {
      expect(JSON.parse(text).contact).toEqual({ name: 'alice', npub: npubEncode(CONTACT_KEY), pubkey: CONTACT_KEY })
      expect(human).toContain('Posts by alice')
    } else {
      expect(JSON.parse(text)._pubkey).toBe(CONTACT_KEY)
    }
  })

  it.each([
    ['a bare domain', 'example.com'],
    ['a plain word', 'Totally Legit Bob'],
  ])('labels a contact whose display name reads as %s by the name given', async (_title, chosen) => {
    mocks.search.mockResolvedValue([contact({ displayName: chosen })])

    const text = (await run({ name: 'alice' })).content[0].text

    expect(text).not.toContain(chosen)
  })

  it('labels an address by the address given', async () => {
    document()

    const text = (await run({ name: 'alice＠example.com' })).content[0].text

    if (kind === 'feed') expect(JSON.parse(text).contact).toEqual({ name: 'alice@example.com', npub: npubEncode(DOCUMENT_KEY), pubkey: DOCUMENT_KEY })
    else expect(JSON.parse(text)._pubkey).toBe(DOCUMENT_KEY)
  })
})
