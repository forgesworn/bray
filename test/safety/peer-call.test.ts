import { afterEach, describe, expect, it, vi } from 'vitest'
import { IdentityContext } from '../../src/context.js'
import { handleCanarySessionCreate as create, handleCanarySessionVerify as verify,
  handleCanarySessionCurrent as current, _resetStores } from '../../src/safety/canary-handlers.js'
import { registerSafetyTools } from '../../src/safety/tools.js'
import type { ToolDeps } from '../../src/identity/tools.js'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

const people: IdentityContext[] = []
function person(n: number) {
  const ctx = new IdentityContext(n.toString(16).padStart(64, '0'), 'hex')
  people.push(ctx)
  return ctx
}
const roles: [string, string] = ['caller', 'listener']
const args = { namespace: 'public-fixture', roles, myRole: roles[0], preset: 'call-v2' as const }
afterEach(() => {
  _resetStores()
  for (const ctx of people.splice(0)) ctx.destroy()
  vi.useRealTimers()
})

describe('two independent local identities', () => {
  it('checks both directions and rejects echoes, another contact, and stale calls', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(1_800_000_000_000))
    const a = person(1), b = person(2), c = person(3)
    const first = create(a, { ...args, peerPubkey: b.activePublicKeyHex })
    const reply = { ...args, roles: [roles[1], roles[0]] as [string, string], myRole: roles[1], peerPubkey: a.activePublicKeyHex }
    const second = create(b, reply)
    expect(first.myToken.split(' ')).toHaveLength(2)
    expect(second.myToken.split(' ')).toHaveLength(2)
    expect(verify({ sessionId: first.sessionId, spokenWord: second.myToken }, a).status).toBe('valid')
    expect(verify({ sessionId: second.sessionId, spokenWord: first.myToken }, b).status).toBe('valid')
    expect(verify({ sessionId: first.sessionId, spokenWord: first.myToken }, a).status).toBe('invalid')
    expect(verify({ sessionId: first.sessionId, spokenWord: create(c, reply).myToken }, a).status).toBe('invalid')
    const another = create(b, { ...reply, namespace: 'unrelated-call' })
    expect(verify({ sessionId: first.sessionId, spokenWord: another.myToken }, a).status).toBe('invalid')
    expect(() => current({ sessionId: first.sessionId }, c)).toThrow()
    expect(() => current({ sessionId: first.sessionId })).toThrow()
    expect(() => verify({ sessionId: first.sessionId, spokenWord: second.myToken }, b)).toThrow()
    vi.advanceTimersByTime(30_000)
    expect(verify({ sessionId: first.sessionId, spokenWord: second.myToken }, a).status).toBe('valid')
    vi.advanceTimersByTime(30_000)
    expect(verify({ sessionId: first.sessionId, spokenWord: second.myToken }, a).status).toBe('invalid')
    vi.advanceTimersByTime(10 * 60_000)
    expect(() => current({ sessionId: first.sessionId }, a)).toThrow()
  })

  it('requires a different known key, local signer and the agreed profile', () => {
    const a = person(1), b = person(2)
    for (const peerPubkey of [undefined, 'invalid', a.activePublicKeyHex, 'f'.repeat(64)]) {
      expect(() => create(a, { ...args, peerPubkey })).toThrow()
    }
    const options = { ...args, peerPubkey: b.activePublicKeyHex }
    for (const extra of [{ preset: 'call' as const }, { counter: 0 }, { rotationSeconds: 10 },
      { tolerance: 0 }, { theirIdentity: 'unsupported' }]) {
      expect(() => create(a, { ...options, ...extra })).toThrow()
    }
    expect(() => create({ activePublicKeyHex: a.activePublicKeyHex, remoteSigner: true } as IdentityContext, options)).toThrow()
  })

  it('exposes only the local phrase through the MCP tool', async () => {
    const a = person(1), b = person(2)
    const handlers = new Map<string, (input: unknown) => Promise<{content: {text: string}[]}>>()
    const server = { registerTool(name: string, spec: { inputSchema: z.ZodRawShape },
      run: (input: unknown) => Promise<{content: {text: string}[]}>) {
      handlers.set(name, input => run(z.object(spec.inputSchema).parse(input)))
    } } as unknown as McpServer
    registerSafetyTools(server, { ctx: a } as ToolDeps)
    const run = async (name: string, input: unknown) =>
      JSON.parse((await handlers.get('canary-session-' + name)!(input)).content[0].text)
    const { sessionId } = await run('create', { ...args, peerPubkey: b.activePublicKeyHex })
    const info = await run('current', { sessionId })
    expect(Object.keys(info).sort()).toEqual(['counter', 'myToken', 'sessionId'])
    const { myToken } = create(b, { ...args, myRole: roles[1], peerPubkey: a.activePublicKeyHex })
    expect((await run('verify', { sessionId, spokenWord: myToken })).status).toBe('valid')
  })
})
