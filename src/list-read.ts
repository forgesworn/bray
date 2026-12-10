import type { Event as NostrEvent, Filter } from 'nostr-tools'
import type { RelayPool, SubscriptionClose } from './relay-pool.js'

/**
 * Whether a relay ended a REQ by answering EOSE (nostr-tools closes a one-shot
 * query with this reason then). Kept here, not imported from relay-pool, so the
 * handler modules that read lists stay free of the HTTP client relay-pool loads.
 */
function isRequestCompleted(reason: string): boolean {
  return reason === 'closed automatically on eose'
}

/**
 * Reading the latest version of a replaceable or addressable event so that it
 * can be changed and republished.
 *
 * A read-modify-write that treats "no events came back" as "there is no list"
 * wipes the real list whenever the read relays are down, time out or refuse the
 * query. The read therefore has three outcomes, and a writer may only build a
 * brand-new list from the second.
 *
 * - `found`: at least one valid event came back. It is the latest of them.
 * - `absent`: at least {@link MIN_CONFIRMING_RELAYS} relays answered EOSE with
 *   no matching event AND no queried relay timed out or failed to connect. A
 *   relay that answered CLOSED (`auth-required:`, `restricted:` and so on) counts
 *   neither as an answer nor as a failure.
 * - `unknown`: anything else. Nothing may be signed or published.
 *
 * One relay answering empty is not enough: the relay without the list can
 * answer at once while the relay that holds it is the one that times out.
 *
 * Limit: nostr-tools turns a relay that is connected but silent into an EOSE
 * after its own deadline, so a silent relay is indistinguishable from an
 * honest empty answer. Requiring two such answers narrows that risk.
 */
export const MIN_CONFIRMING_RELAYS = 2

export interface RefusedRelay {
  relay: string
  reason: string
}

export type ListRead =
  | { status: 'found'; event: NostrEvent }
  | { status: 'absent' }
  | { status: 'unknown'; refused: RefusedRelay[] }

/** The shape returned in place of a write when the current list could not be read. */
export interface ListUnreadableWarning {
  guarded: true
  unreadable: true
  warning: string
  /** Relays that refused the read or could not be reached, with reasons. */
  refused: RefusedRelay[]
}

/** NIP-01 machine-readable prefixes of a relay's CLOSED message. */
const CLOSED_REASON = /^(auth-required|restricted|blocked|rate-limited|invalid|error|pow|mute|unsupported):|^auth was required and attempted/

/** Whether `reason` is a relay's own refusal (CLOSED), as opposed to a connection failure or timeout. */
export function isRelayClosed(reason: string): boolean {
  return CLOSED_REASON.test(reason)
}

export interface ReadLatestArgs {
  npub: string
  pubkeyHex: string
  kind: number
  /** The `d` tag of an addressable event. Omit for a replaceable kind. */
  dTag?: string
  /** Read from these relays instead of the identity's read relays. */
  relays?: string[]
}

/** Decide the outcome from the events and each relay's reason for ending the REQ. */
export function classifyListRead(
  events: NostrEvent[],
  reasons: SubscriptionClose[],
  match: { kind: number; pubkeyHex: string; dTag?: string },
): ListRead {
  // A relay can return events that do not match the filter: keep only the
  // identity's own event of the right kind (and d tag).
  const own = events.filter(e =>
    e.kind === match.kind
    && e.pubkey === match.pubkeyHex
    && (match.dTag === undefined || e.tags.some(t => t[0] === 'd' && t[1] === match.dTag)),
  )
  if (own.length > 0) {
    // NIP-01: the newest wins; on a tie the lowest id.
    const event = own.reduce((a, b) =>
      b.created_at > a.created_at || (b.created_at === a.created_at && b.id < a.id) ? b : a,
    )
    return { status: 'found', event }
  }

  const answered = new Set<string>()
  const refused = new Map<string, RefusedRelay>()
  let failed = false
  for (const { url, reason } of reasons) {
    if (isRequestCompleted(reason)) {
      answered.add(url)
      continue
    }
    refused.set(`${url}\n${reason}`, { relay: url, reason })
    if (!isRelayClosed(reason)) failed = true
  }
  if (answered.size >= MIN_CONFIRMING_RELAYS && !failed) return { status: 'absent' }
  return { status: 'unknown', refused: [...refused.values()] }
}

/** Read the latest event of a kind (and `d` tag) for an identity, reporting found, absent or unknown. */
export async function readLatestList(pool: RelayPool, args: ReadLatestArgs): Promise<ListRead> {
  const filter: Filter = { kinds: [args.kind], authors: [args.pubkeyHex] }
  if (args.dTag !== undefined) (filter as Record<string, unknown>)['#d'] = [args.dTag]

  let reasons: SubscriptionClose[] = []
  const onclose = (r: SubscriptionClose[]) => { reasons = r }
  const events = args.relays?.length
    ? await pool.queryDirect(args.relays, filter, { onclose })
    : await pool.query(args.npub, filter, { onclose })
  return classifyListRead(events, reasons, { kind: args.kind, pubkeyHex: args.pubkeyHex, dTag: args.dTag })
}

/** Build the warning returned when the current list could not be read. */
export function listUnreadable(what: string, refused: RefusedRelay[], hint = 'Retry, or check that your read relays are reachable.'): ListUnreadableWarning {
  return {
    guarded: true,
    unreadable: true,
    warning: `Could not read your current ${what} from enough relays to be sure, so nothing was changed. ${hint}`,
    refused,
  }
}
