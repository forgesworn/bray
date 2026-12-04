import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    handlers.send.mockResolvedValue({ sent: true })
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

  it('sends to the key in the document of a NIP-05 recipient, whatever card is present', async () => {
    answering(() => new Response(JSON.stringify({ names: { alice: DOCUMENT_KEY } }), { status: 200 }))

    await send({ to: 'alice@example.com' })

    expect(handlers.send).toHaveBeenCalledTimes(1)
    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: DOCUMENT_KEY, recipientName: 'alice@example.com' })
  })

  it('still resolves a plain name through its card', async () => {
    await send({ to: 'Alice' })

    expect(handlers.send).toHaveBeenCalledTimes(1)
    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: CARD_KEY, recipientName: 'alice@example.com' })
  })

  it('still resolves a plain name from the identities file', async () => {
    await send({ to: 'known' })

    expect(handlers.send.mock.calls[0][2]).toMatchObject({ recipientHex: KNOWN_KEY })
    expect(pool.query).not.toHaveBeenCalled()
  })
})
