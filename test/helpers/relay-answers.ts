import { vi } from 'vitest'

/** How one mock relay ends a REQ, using the reasons nostr-tools reports. */
export type RelayAnswer = 'eose' | 'timeout' | 'connect-failed' | 'auth-required' | 'restricted'

const REASONS: Record<RelayAnswer, string> = {
  eose: 'closed automatically on eose',
  timeout: 'connection timed out',
  'connect-failed': 'connection failure: Error: connect ECONNREFUSED',
  'auth-required': 'auth-required: sign in first',
  restricted: 'restricted: not on the whitelist',
}

/** Two relays that both answer EOSE: enough to confirm a list is absent. */
export const TWO_EOSE: RelayAnswer[] = ['eose', 'eose']

/** The `onclose` reasons for relays that answered as given (relay-1, relay-2, ...). */
export function closeReasons(answers: RelayAnswer[]) {
  return answers.map((a, i) => ({ url: `wss://relay-${i + 1}.example.com`, reason: REASONS[a] }))
}

const PUBLISHED = { success: true, allAccepted: true, accepted: ['wss://relay.example.com'], rejected: [] as string[], errors: [] as string[] }

/**
 * A pool double whose reads report why each relay ended the REQ, as RelayPool
 * does, so a list read can tell found, absent and unknown apart.
 * Defaults to two relays that both answer EOSE.
 */
export function createAnsweringPool(events: unknown[] = [], answers: RelayAnswer[] = TWO_EOSE) {
  const read = async (...args: unknown[]) => {
    const opts = args[args.length - 1] as { onclose?: (r: ReturnType<typeof closeReasons>) => void } | undefined
    opts?.onclose?.(closeReasons(answers))
    return events
  }
  return {
    query: vi.fn(read),
    queryDirect: vi.fn(read),
    publish: vi.fn().mockResolvedValue({ ...PUBLISHED }),
    publishDirect: vi.fn().mockResolvedValue({ ...PUBLISHED }),
    getRelays: vi.fn().mockReturnValue({ read: ['wss://read.example.com'], write: ['wss://write.example.com'] }),
    reconfigure: vi.fn(),
    checkSharedRelays: vi.fn().mockReturnValue([]),
  }
}
