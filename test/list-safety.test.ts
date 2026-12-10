import { describe, it, expect, vi, beforeEach } from 'vitest'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { IdentityContext } from '../src/context.js'
import { classifyListRead } from '../src/list-read.js'
import { handleContactsFollow, handleContactsUnfollow, handleSocialProfileSet } from '../src/social/handlers.js'
import { handleBadgeAccept } from '../src/social/badges.js'
import { handleListMute, handleListPin, handleListFollowSetManage, handleListFollowSetCreate, handleListBookmark } from '../src/moderation/handlers.js'
import { handleListingClose, CLASSIFIED_LISTING_KIND } from '../src/marketplace/listings.js'
import { handleRelaySet } from '../src/relay/handlers.js'
import { registerRelayTools } from '../src/relay/tools.js'
import { createAnsweringPool, closeReasons, TWO_EOSE, type RelayAnswer } from './helpers/relay-answers.js'

const TEST_NSEC = 'nsec1cxymst7yntfnvt4vkztk54q9muks6n77dn7qyhjpcvlxtkc6hy2s0364r8'
const PK_A = 'a'.repeat(64)
const PK_B = 'b'.repeat(64)
const EV = 'e'.repeat(64)
const NEW_PK = 'c'.repeat(64)

/** Answers that must never be taken for "the list does not exist". */
const UNKNOWN: Array<[string, RelayAnswer[]]> = [
  ['no relay answered at all', []],
  ['one relay answered EOSE and nobody else', ['eose']],
  ['one relay answered EOSE and the other timed out', ['eose', 'timeout']],
  ['one relay answered EOSE and the other could not connect', ['eose', 'connect-failed']],
  ['two relays answered EOSE but a third timed out', ['eose', 'eose', 'timeout']],
  ['one relay answered EOSE and the other answered CLOSED', ['eose', 'auth-required']],
  ['every relay timed out', ['timeout', 'timeout']],
  ['every relay answered CLOSED', ['auth-required', 'restricted']],
]

describe('classifyListRead', () => {
  const match = { kind: 3, pubkeyHex: PK_A }
  const event = (over: Record<string, unknown> = {}) => ({ id: '1', kind: 3, pubkey: PK_A, created_at: 10, tags: [], content: '', sig: 's', ...over }) as any

  it('is found when any valid event came back, whatever the relays did', () => {
    expect(classifyListRead([event()], closeReasons(['timeout', 'connect-failed']), match).status).toBe('found')
  })

  it('takes the newest event, and on a tie the lowest id', () => {
    const r = classifyListRead([event({ id: 'b', created_at: 5 }), event({ id: 'a', created_at: 9 }), event({ id: '0', created_at: 9 })], [], match)
    expect(r.status === 'found' && r.event.id).toBe('0')
  })

  it('ignores events of another author, kind or d tag', () => {
    const r = classifyListRead([event({ pubkey: PK_B }), event({ kind: 1 })], closeReasons(TWO_EOSE), match)
    expect(r.status).toBe('absent')
    const d = classifyListRead([event({ tags: [['d', 'other']] })], closeReasons(TWO_EOSE), { ...match, dTag: 'mine' })
    expect(d.status).toBe('absent')
  })

  it('is absent only when two relays answered EOSE and none failed', () => {
    expect(classifyListRead([], closeReasons(['eose', 'eose']), match).status).toBe('absent')
  })

  it('does not count a CLOSED relay as an answer or as a failure', () => {
    expect(classifyListRead([], closeReasons(['eose', 'eose', 'auth-required']), match).status).toBe('absent')
    expect(classifyListRead([], closeReasons(['eose', 'auth-required']), match).status).toBe('unknown')
  })

  it.each(UNKNOWN)('is unknown when %s', (_name, answers) => {
    expect(classifyListRead([], closeReasons(answers), match).status).toBe('unknown')
  })

  it('names the relays that refused or failed', () => {
    const r = classifyListRead([], closeReasons(['eose', 'timeout']), match)
    expect(r).toEqual({ status: 'unknown', refused: [{ relay: 'wss://relay-2.example.com', reason: 'connection timed out' }] })
  })
})

describe('list writers never wipe a list they could not read', () => {
  let ctx: IdentityContext
  let sign: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    ctx = new IdentityContext(TEST_NSEC, 'nsec')
    sign = vi.spyOn(ctx, 'getSigningFunction')
  })

  const stored = (kind: number, tags: string[][], content: string) => ({
    id: 'f'.repeat(64), kind, pubkey: ctx.activePublicKeyHex, created_at: 1000, tags, content, sig: 's',
  })

  interface Writer {
    name: string
    kind: number
    /** Tags the stored list holds, with tags a writer might drop and content to keep. */
    existing: string[][]
    content: string
    run: (c: IdentityContext, pool: any) => Promise<any>
    /** What the signed event's tags must be after the change, given `existing`. */
    expected: string[][]
    /** Tags a brand-new list holds. */
    fresh: string[][]
  }

  const writers: Writer[] = [
    {
      name: 'contacts-follow',
      kind: 3,
      existing: [['p', PK_B, 'wss://hint.example.com', 'bee'], ['t', 'nostr'], ['x-unknown', 'keep']],
      content: '{"wss://legacy.example.com":{"read":true,"write":true}}',
      run: (c, pool) => handleContactsFollow(c, pool, { pubkeyHex: NEW_PK }),
      expected: [['p', PK_B, 'wss://hint.example.com', 'bee'], ['t', 'nostr'], ['x-unknown', 'keep'], ['p', NEW_PK]],
      fresh: [['p', NEW_PK]],
    },
    {
      name: 'list-mute',
      kind: 10000,
      existing: [['p', PK_B], ['word', 'spam'], ['x-unknown', 'keep']],
      content: 'ENCRYPTED-PRIVATE-ENTRIES',
      run: (c, pool) => handleListMute(c, pool, { action: 'add', entries: [{ type: 'hashtag', value: 'noise' }] }),
      expected: [['p', PK_B], ['word', 'spam'], ['x-unknown', 'keep'], ['t', 'noise']],
      fresh: [['t', 'noise']],
    },
    {
      name: 'list-pin',
      kind: 10001,
      existing: [['e', EV], ['a', '30023:' + PK_B + ':post'], ['x-unknown', 'keep']],
      content: 'pin-content',
      run: (c, pool) => handleListPin(c, pool, { action: 'add', eventIds: ['1'.repeat(64)] }),
      expected: [['e', EV], ['a', '30023:' + PK_B + ':post'], ['x-unknown', 'keep'], ['e', '1'.repeat(64)]],
      fresh: [['e', '1'.repeat(64)]],
    },
    {
      name: 'list-followset-manage',
      kind: 30000,
      existing: [['d', 'family'], ['title', 'Family'], ['description', 'People'], ['p', PK_B]],
      content: 'set-content',
      run: (c, pool) => handleListFollowSetManage(c, pool, { name: 'family', action: 'add', pubkeys: [NEW_PK] }),
      expected: [['d', 'family'], ['title', 'Family'], ['description', 'People'], ['p', PK_B], ['p', NEW_PK]],
      fresh: [['d', 'family'], ['p', NEW_PK]],
    },
    {
      name: 'list-bookmark (general)',
      kind: 10003,
      existing: [['e', EV], ['r', 'https://example.com/x'], ['x-unknown', 'keep']],
      content: 'bookmark-content',
      run: (c, pool) => handleListBookmark(c, pool, { action: 'add', hashtags: ['nostr'] }),
      expected: [['e', EV], ['r', 'https://example.com/x'], ['x-unknown', 'keep'], ['t', 'nostr']],
      fresh: [['t', 'nostr']],
    },
    {
      name: 'list-bookmark (named set)',
      kind: 30001,
      existing: [['d', 'reading'], ['title', 'Reading'], ['e', EV]],
      content: 'set-content',
      run: (c, pool) => handleListBookmark(c, pool, { name: 'reading', action: 'add', urls: ['https://example.com/new'] }),
      expected: [['d', 'reading'], ['title', 'Reading'], ['e', EV], ['r', 'https://example.com/new']],
      fresh: [['d', 'reading'], ['r', 'https://example.com/new']],
    },
    {
      name: 'badge-accept',
      kind: 30008,
      existing: [['d', 'profile_badges'], ['a', '30009:' + PK_B + ':one'], ['e', EV], ['x-unknown', 'keep']],
      content: 'badge-content',
      run: (c, pool) => handleBadgeAccept(c, pool, { badgeDefinitionCoord: '30009:' + PK_B + ':two', awardEventId: '2'.repeat(64) }),
      expected: [['d', 'profile_badges'], ['a', '30009:' + PK_B + ':one'], ['e', EV], ['x-unknown', 'keep'], ['a', '30009:' + PK_B + ':two'], ['e', '2'.repeat(64)]],
      fresh: [['d', 'profile_badges'], ['a', '30009:' + PK_B + ':two'], ['e', '2'.repeat(64)]],
    },
  ]

  describe.each(writers)('$name', (w) => {
    it.each(UNKNOWN)('signs and publishes nothing when %s', async (_name, answers) => {
      const pool = createAnsweringPool([], answers)
      const result = await w.run(ctx, pool)
      expect(result).toMatchObject({ guarded: true, unreadable: true })
      expect(result.warning).toMatch(/nothing was changed/)
      expect(result.event).toBeUndefined()
      expect(sign).not.toHaveBeenCalled()
      expect(pool.publish).not.toHaveBeenCalled()
      expect(pool.publishDirect).not.toHaveBeenCalled()
    })

    it('lists the relays that failed in the warning', async () => {
      const pool = createAnsweringPool([], ['eose', 'timeout'])
      const result = await w.run(ctx, pool)
      expect(result.refused).toEqual([{ relay: 'wss://relay-2.example.com', reason: 'connection timed out' }])
    })

    it('applies the change to the latest event and keeps every other tag and the content', async () => {
      const older = { ...stored(w.kind, [['p', 'old']], 'old'), created_at: 5, id: '9'.repeat(64) }
      const pool = createAnsweringPool([older, stored(w.kind, w.existing, w.content)], ['eose', 'timeout'])
      const result = await w.run(ctx, pool)
      expect(result.event.tags).toEqual(w.expected)
      expect(result.event.content).toBe(w.content)
      expect(pool.publish).toHaveBeenCalledTimes(1)
    })

    it('creates a new list when two relays confirm it is absent', async () => {
      const pool = createAnsweringPool([], TWO_EOSE)
      const result = await w.run(ctx, pool)
      expect(result.event.kind).toBe(w.kind)
      expect(result.event.tags).toEqual(w.fresh)
      expect(result.event.content).toBe('')
      expect(pool.publish).toHaveBeenCalledTimes(1)
    })
  })

  describe('contacts-unfollow', () => {
    const tenFollows = Array.from({ length: 10 }, (_, i) => ['p', String(i).repeat(64).slice(0, 64)])
    const existing = [...tenFollows, ['t', 'nostr'], ['x-unknown', 'keep']]
    const content = '{"wss://legacy.example.com":{"read":true,"write":true}}'

    it.each(UNKNOWN)('signs and publishes nothing when %s', async (_name, answers) => {
      const pool = createAnsweringPool([], answers)
      const result = await handleContactsUnfollow(ctx, pool as any, { pubkeyHex: PK_B, confirm: true })
      expect(result).toMatchObject({ guarded: true, unreadable: true })
      expect(sign).not.toHaveBeenCalled()
      expect(pool.publish).not.toHaveBeenCalled()
    })

    it('does not let confirm override an unreadable list', async () => {
      const pool = createAnsweringPool([], ['eose', 'timeout'])
      const result = await handleContactsUnfollow(ctx, pool as any, { pubkeyHex: PK_B, confirm: true })
      expect(result).toMatchObject({ unreadable: true })
      expect(pool.publish).not.toHaveBeenCalled()
    })

    it('removes only the matching p tag and keeps other tags and content', async () => {
      const gone = tenFollows[3][1]
      const pool = createAnsweringPool([stored(3, existing, content)], ['eose', 'timeout'])
      const result: any = await handleContactsUnfollow(ctx, pool as any, { pubkeyHex: gone })
      expect(result.event.tags).toEqual(existing.filter(t => t[1] !== gone))
      expect(result.event.content).toBe(content)
    })

    it('still guards a large shrink on a found list', async () => {
      const pool = createAnsweringPool([stored(3, existing, content)])
      const result = await handleContactsUnfollow(ctx, pool as any, { pubkeyHex: tenFollows[0][1] })
      expect(result).not.toHaveProperty('guarded')
      const small = createAnsweringPool([stored(3, [['p', 'x'], ['p', 'y']], '')])
      expect(await handleContactsUnfollow(ctx, small as any, { pubkeyHex: 'x' })).toMatchObject({ guarded: true, previousCount: 2 })
    })
  })

  describe('list-followset-create', () => {
    const set = () => stored(30000, [['d', 'family'], ['p', PK_B], ['p', NEW_PK]], '')
    const create = (c: IdentityContext, pool: any, confirm?: boolean) =>
      handleListFollowSetCreate(c, pool, { name: 'family', description: 'People', pubkeys: [PK_A], confirm })

    it('refuses an existing set without confirm and names its member count', async () => {
      const pool = createAnsweringPool([set()], TWO_EOSE)
      const result: any = await create(ctx, pool)
      expect(result).toMatchObject({ guarded: true, existingCount: 2 })
      expect(result.warning).toMatch(/already exists with 2 members/)
      expect(sign).not.toHaveBeenCalled()
      expect(pool.publish).not.toHaveBeenCalled()
    })

    it('refuses an existing set found on only one relay', async () => {
      const pool = createAnsweringPool([set()], ['eose', 'timeout'])
      expect(await create(ctx, pool)).toMatchObject({ guarded: true, existingCount: 2 })
      expect(pool.publish).not.toHaveBeenCalled()
    })

    it('replaces an existing set when confirm is set', async () => {
      const pool = createAnsweringPool([set()], TWO_EOSE)
      const result: any = await create(ctx, pool, true)
      expect(result.event.tags).toEqual([['d', 'family'], ['description', 'People'], ['p', PK_A]])
      expect(pool.publish).toHaveBeenCalledTimes(1)
    })

    it.each(UNKNOWN)('refuses, even with confirm, when %s', async (_name, answers) => {
      const pool = createAnsweringPool([], answers)
      const result = await create(ctx, pool, true)
      expect(result).toMatchObject({ guarded: true, unreadable: true })
      expect(sign).not.toHaveBeenCalled()
      expect(pool.publish).not.toHaveBeenCalled()
    })

    it('creates the set when two relays confirm it is absent', async () => {
      const pool = createAnsweringPool([], TWO_EOSE)
      const result: any = await create(ctx, pool)
      expect(result.event.tags).toEqual([['d', 'family'], ['description', 'People'], ['p', PK_A]])
      expect(pool.publish).toHaveBeenCalledTimes(1)
    })

    it('reads only the set with the same d tag', async () => {
      const other = stored(30000, [['d', 'work'], ['p', PK_B]], '')
      const pool = createAnsweringPool([other], TWO_EOSE)
      const result: any = await create(ctx, pool)
      expect(result.event).toBeDefined()
      expect(pool.query.mock.calls[0][1]).toMatchObject({ kinds: [30000], '#d': ['family'] })
    })
  })

  describe('listing-close', () => {
    const listing = () => stored(CLASSIFIED_LISTING_KIND, [['d', 'my-item'], ['title', 'My Item'], ['status', 'open'], ['t', 'x']], 'Original')
    const close = (c: IdentityContext, pool: any) => handleListingClose(c, pool, { slug: 'my-item', status: 'sold' })

    it.each(UNKNOWN)('returns the unreadable warning, not "No listing found", when %s', async (_name, answers) => {
      const pool = createAnsweringPool([], answers)
      const result = await close(ctx, pool)
      expect(result).toMatchObject({ guarded: true, unreadable: true })
      expect((result as any).warning).toMatch(/Could not read your current listing "my-item"/)
      expect(sign).not.toHaveBeenCalled()
      expect(pool.publish).not.toHaveBeenCalled()
    })

    it('still reports a confirmed missing listing as not found', async () => {
      await expect(close(ctx, createAnsweringPool([], TWO_EOSE))).rejects.toThrow(/No listing found with slug "my-item"/)
    })

    it('closes a found listing, keeping its other tags and content', async () => {
      const pool = createAnsweringPool([listing()], ['eose', 'timeout'])
      const result: any = await close(ctx, pool)
      expect(result.event.tags).toEqual([['d', 'my-item'], ['title', 'My Item'], ['t', 'x'], ['status', 'sold']])
      expect(result.event.content).toBe('Original')
    })
  })

  describe('contacts with explicit relays', () => {
    it('reads from the explicit relays and publishes to them', async () => {
      const pool = createAnsweringPool([stored(3, [['p', PK_B]], 'c')], TWO_EOSE)
      const result: any = await handleContactsFollow(ctx, pool as any, { pubkeyHex: NEW_PK, relays: ['wss://explicit.example.com'] })
      expect(pool.queryDirect).toHaveBeenCalledTimes(1)
      expect(pool.query).not.toHaveBeenCalled()
      expect(pool.publishDirect).toHaveBeenCalledTimes(1)
      expect(result.event.tags).toEqual([['p', PK_B], ['p', NEW_PK]])
    })

    it('is unreadable when explicit relays fail', async () => {
      const pool = createAnsweringPool([], ['eose', 'timeout'])
      const result = await handleContactsFollow(ctx, pool as any, { pubkeyHex: NEW_PK, relays: ['wss://a.example.com', 'wss://b.example.com'] })
      expect(result).toMatchObject({ unreadable: true })
      expect(pool.publishDirect).not.toHaveBeenCalled()
    })
  })

  describe('profile-set', () => {
    const profile = { name: 'New' }
    const existing = () => stored(0, [], JSON.stringify({ name: 'Old', about: 'keep me' }))

    it.each(UNKNOWN)('without confirm, signs nothing when %s', async (_name, answers) => {
      const pool = createAnsweringPool([], answers)
      const result = await handleSocialProfileSet(ctx, pool as any, { profile })
      expect(result.published).toBe(false)
      expect(result.warning).toMatch(/nothing was changed/)
      expect(sign).not.toHaveBeenCalled()
      expect(pool.publish).not.toHaveBeenCalled()
    })

    it('with confirm, an explicit overwrite goes ahead', async () => {
      const pool = createAnsweringPool([], ['eose', 'timeout'])
      const result = await handleSocialProfileSet(ctx, pool as any, { profile, confirm: true })
      expect(result.published).toBe(true)
    })

    it('without confirm, a found profile gives a diff and signs nothing', async () => {
      const pool = createAnsweringPool([existing()], ['eose', 'timeout'])
      const result = await handleSocialProfileSet(ctx, pool as any, { profile })
      expect(result.published).toBe(false)
      expect(result.diff?.name).toEqual({ old: 'Old', new: 'New' })
      expect(sign).not.toHaveBeenCalled()
    })

    it('publishes a new profile when two relays confirm there is none', async () => {
      const pool = createAnsweringPool([], TWO_EOSE)
      const result = await handleSocialProfileSet(ctx, pool as any, { profile })
      expect(result.published).toBe(true)
      expect(pool.publish).toHaveBeenCalledTimes(1)
    })

    it('is not published when no relay accepted it', async () => {
      const pool = createAnsweringPool([], TWO_EOSE)
      pool.publish.mockResolvedValue({ success: false, allAccepted: false, accepted: [], rejected: ['wss://w.example.com'], errors: ['wss://w.example.com: connection timed out'] })
      const result = await handleSocialProfileSet(ctx, pool as any, { profile })
      expect(result.published).toBe(false)
      expect(result.publish?.errors).toHaveLength(1)
    })
  })
})

describe('relay-set reports what the relays did', () => {
  let ctx: IdentityContext
  let sign: ReturnType<typeof vi.spyOn>
  const relays = [{ url: 'wss://new.example.com' }]
  const refusing = { success: false, allAccepted: false, accepted: [] as string[], rejected: ['wss://w1.example.com', 'wss://w2.example.com'], errors: ['wss://w1.example.com: connection timed out', 'wss://w2.example.com: blocked: not allowed'] }

  beforeEach(() => {
    ctx = new IdentityContext(TEST_NSEC, 'nsec')
    sign = vi.spyOn(ctx, 'getSigningFunction')
  })

  const existingList = () => ({ id: 'f'.repeat(64), kind: 10002, pubkey: ctx.activePublicKeyHex, created_at: 1000, tags: [['r', 'wss://old.example.com']], content: '', sig: 's' })

  it('is not published when no relay accepted, and the pool is left alone', async () => {
    const pool = createAnsweringPool([], TWO_EOSE)
    pool.publish.mockResolvedValue(refusing)
    const result = await handleRelaySet(ctx, pool as any, { relays })
    expect(result.published).toBe(false)
    expect(result.publish).toEqual(refusing)
    expect(result.warning).toMatch(/No relay accepted/)
    expect(pool.reconfigure).not.toHaveBeenCalled()
  })

  it('is published when at least one relay accepted, even if others refused', async () => {
    const pool = createAnsweringPool([], TWO_EOSE)
    const partial = { success: false, allAccepted: false, accepted: ['wss://w1.example.com'], rejected: ['wss://w2.example.com'], errors: ['wss://w2.example.com: timed out'] }
    pool.publish.mockResolvedValue(partial)
    const result = await handleRelaySet(ctx, pool as any, { relays })
    expect(result.published).toBe(true)
    expect(result.publish).toEqual(partial)
    expect(pool.reconfigure).toHaveBeenCalledTimes(1)
  })

  it.each(UNKNOWN)('without confirm, signs and publishes nothing when %s', async (_name, answers) => {
    const pool = createAnsweringPool([], answers)
    const result = await handleRelaySet(ctx, pool as any, { relays })
    expect(result.published).toBe(false)
    expect(result.event).toBeUndefined()
    expect(result.warning).toMatch(/Could not check whether a relay list already exists/)
    expect(sign).not.toHaveBeenCalled()
    expect(pool.publish).not.toHaveBeenCalled()
    expect(pool.reconfigure).not.toHaveBeenCalled()
  })

  it('with confirm, publishes even when the existing list cannot be read', async () => {
    const pool = createAnsweringPool([], ['eose', 'timeout'])
    const result = await handleRelaySet(ctx, pool as any, { relays, confirm: true })
    expect(result.published).toBe(true)
    expect(pool.publish).toHaveBeenCalledTimes(1)
  })

  it('still warns about a list it found, and publishes a confirmed absent one', async () => {
    const found = createAnsweringPool([existingList()], ['eose', 'timeout'])
    expect((await handleRelaySet(ctx, found as any, { relays })).warning).toMatch(/already exists/)
    expect(found.publish).not.toHaveBeenCalled()
    const absent = createAnsweringPool([], TWO_EOSE)
    expect((await handleRelaySet(ctx, absent as any, { relays })).published).toBe(true)
  })

  describe('relay-set tool output', () => {
    let client: Client
    let pool: ReturnType<typeof createAnsweringPool>

    beforeEach(async () => {
      pool = createAnsweringPool([], TWO_EOSE)
      const server = new McpServer({ name: 'relay-set-test', version: '0.0.0' }, {})
      registerRelayTools(server, { ctx: ctx as any, pool: pool as any, nip65: {} as any, walletsFile: '/tmp/ignore' } as any)
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
      client = new Client({ name: 'relay-set-test-client', version: '0.0.0' })
      await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])
    })

    const call = async (args: Record<string, unknown>) =>
      JSON.parse(((await client.callTool({ name: 'relay-set', arguments: args })) as any).content[0].text)

    it('reports published false and the per-relay errors when nobody accepted', async () => {
      pool.publish.mockResolvedValue(refusing)
      const out = await call({ relays })
      expect(out.published).toBe(false)
      expect(out.accepted).toEqual([])
      expect(out.rejected).toEqual(refusing.rejected)
      expect(out.errors).toEqual(refusing.errors)
      expect(out.warning).toMatch(/No relay accepted/)
    })

    it('reports published true with the accepting relays', async () => {
      const out = await call({ relays })
      expect(out.published).toBe(true)
      expect(out.accepted).toEqual(['wss://relay.example.com'])
      expect(out.id).toMatch(/^[0-9a-f]{64}$/)
    })

    it('returns the could-not-check warning and the refusing relays', async () => {
      pool.query.mockImplementation(async (_n: string, _f: unknown, o: any) => { o.onclose(closeReasons(['eose', 'timeout'])); return [] })
      const out = await call({ relays })
      expect(out.published).toBe(false)
      expect(out.warning).toMatch(/Could not check/)
      expect(out.refused).toEqual([{ relay: 'wss://relay-2.example.com', reason: 'connection timed out' }])
      expect(pool.publish).not.toHaveBeenCalled()
    })
  })
})
