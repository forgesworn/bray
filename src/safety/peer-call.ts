import { randomUUID } from 'node:crypto'
import { getConversationKey } from 'nostr-tools/nip44'
import { createSession, deriveSeed, type Session } from 'canary-kit/session'
import type { SigningContext } from '../signing-context.js'
import { IdentityContext } from '../context.js'
import { hexId } from '../validation.js'
import type { CreateSessionArgs } from './canary-handlers.js'

interface PeerCall {
  owner: string
  peer: string
  namespace: string
  roles: [string, string]
  myRole: string
  expires: number
}

// Store only the public call parameters. Derive secret bytes for one operation.
const calls = new Map<string, PeerCall>()

export function clearCalls(): void {
  calls.clear()
}

export function withPeerCall<T>(
  id: string, ctx: SigningContext | undefined, action: (session: Session) => T,
): T {
  const call = calls.get(id)
  if (!call || call.expires <= Date.now()) {
    calls.delete(id)
    throw new Error('Session not found or expired')
  }
  if (!(ctx instanceof IdentityContext) || call.owner !== ctx.activePublicKeyHex) {
    throw new Error('This call requires the original local identity')
  }
  const { owner, peer, roles, myRole, namespace } = call
  const opposite = roles[0] === myRole ? roles[1] : roles[0]
  // Canonicalise the public key to role mapping, even if role order differs.
  const labels = owner < peer ? [owner, myRole, peer, opposite] : [peer, opposite, owner, myRole]
  const conversation = getConversationKey(ctx.activePrivateKey, peer)
  try {
    const secret = deriveSeed(conversation, 'bray/call-v2', ...labels)
    try {
      return action(createSession({ secret, namespace, roles, myRole, preset: 'call-v2' }))
    } finally {
      secret.fill(0)
    }
  } finally {
    conversation.fill(0)
  }
}

export function startPeerCall(ctx: SigningContext, args: CreateSessionArgs) {
  const { namespace, roles, myRole } = args
  const peer = hexId.parse(args.peerPubkey)
  if (!(ctx instanceof IdentityContext) || peer === ctx.activePublicKeyHex) {
    throw new Error('Use a local signer and another contact’s previously verified public key')
  }
  if ([args.rotationSeconds, args.tolerance, args.counter, args.theirIdentity].some(x => x !== undefined)) {
    throw new Error('call-v2 uses fixed call settings and has no duress channel in Bray')
  }
  const now = Date.now()
  for (const [id, call] of calls) if (call.expires <= now) calls.delete(id)
  if (calls.size >= 256) throw new Error('Too many active calls')
  const sessionId = 'call-' + randomUUID()
  calls.set(sessionId, { owner: ctx.activePublicKeyHex, peer, namespace,
    roles: [roles[0], roles[1]], myRole, expires: now + 600_000 })
  try {
    const myToken = withPeerCall(sessionId, ctx, session => session.myToken())
    return { sessionId, preset: 'call-v2', myToken, namespace, myRole }
  } catch (error) {
    calls.delete(sessionId)
    throw error
  }
}
