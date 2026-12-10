import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ToolDeps } from '../identity/tools.js'
import { relayUrl } from '../validation.js'
import { toolResponse } from '../tool-response.js'
import * as fmt from '../format.js'
import { handleRelayList, handleRelaySet, handleRelayAdd, handleRelayInfo, handleRelayQuery } from './handlers.js'
import { handleRelayCount } from './count.js'
import { handleRelayAuth } from './auth.js'
import { handleCastSpell } from './spell.js'
import { flatOrWrapped, mergeFlatAndWrapped } from '../util/schema.js'
import { isNormalRequestEnd } from '../relay-pool.js'

export function registerRelayTools(server: McpServer, deps: ToolDeps): void {
  server.registerTool('relay-list', {
    description: 'List the relay set (read/write) for the active identity. Optionally check for shared relays with another identity.',
    inputSchema: {
      compareWithNpub: z.string().optional().describe('Compare shared relays with this npub'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ compareWithNpub, output }) => {
    const result = await handleRelayList(deps.ctx, deps.pool, compareWithNpub)
    return toolResponse(result, output, fmt.formatRelays)
  })

  server.registerTool('relay-set', {
    description: 'Publish a kind 10002 relay list for the active identity. Warns if a relay list already exists, or if that cannot be checked because too few relays answered (then nothing is signed). Reports the real per-relay outcome: published is true only if at least one relay accepted.',
    inputSchema: {
      relays: z.array(z.object({
        url: relayUrl.describe('Relay WebSocket URL'),
        mode: z.enum(['read', 'write']).optional().describe('Read, write, or both (default)'),
      })).describe('Relay entries'),
      confirm: z.boolean().default(false).describe('Set true to overwrite existing relay list'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ relays, confirm }) => {
    const result = await handleRelaySet(deps.ctx, deps.pool, { relays, confirm })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        published: result.published,
        ...(result.event ? { id: result.event.id } : {}),
        ...(result.publish ? {
          accepted: result.publish.accepted,
          rejected: result.publish.rejected,
          errors: result.publish.errors,
        } : {}),
        ...(result.warning ? { warning: result.warning } : {}),
        ...(result.refused?.length ? { refused: result.refused } : {}),
      }, null, 2) }],
    }
  })

  server.registerTool('relay-add', {
    description: 'Add a single relay to the active identity\'s relay set (in-memory only — does not publish kind 10002).',
    inputSchema: {
      url: relayUrl.describe('Relay WebSocket URL'),
      mode: z.enum(['read', 'write']).optional().describe('Read, write, or both (default)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ url, mode }) => {
    const result = handleRelayAdd(deps.ctx, deps.pool, { url, mode })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
    }
  })

  server.registerTool('relay-query', {
    description: 'Query events from Nostr relays by kind, author, ids, tags, or time range. Useful for discovering events, scanning for specific kinds, or investigating unknown event schemas. Uses explicit relays if provided, otherwise the active identity\'s read relays. Filter fields may be supplied either as top-level arguments or wrapped in a single "filter" object (both shapes are accepted). Relays that refuse the REQ (for example "auth-required:" or "restricted:") or cannot be reached are listed under "refused", with their reasons.',
    inputSchema: {
      ids: z.array(z.string()).optional().describe('Event IDs (hex) to fetch directly'),
      kinds: z.array(z.number().int()).optional().describe('Event kinds to filter by (e.g. [30301, 31000])'),
      authors: z.array(z.string()).optional().describe('Hex pubkeys of event authors'),
      tags: z.record(z.string(), z.array(z.string())).optional().describe('Tag filters as key-value pairs (e.g. {"#p": ["hex..."], "#d": ["prefix"]})'),
      since: z.number().int().optional().describe('Unix timestamp, only events created after this time'),
      until: z.number().int().optional().describe('Unix timestamp, only events created before this time'),
      limit: z.number().int().min(1).max(500).optional().describe('Maximum number of events to return (default 50, max 500)'),
      relays: z.array(relayUrl).optional().describe('Explicit relay URLs to query (overrides identity relay set)'),
      search: z.string().optional().describe('Full-text search query (NIP-50). Only works on relays that support NIP-50; others will ignore it.'),
      paginate: z.boolean().optional().describe('Issue repeated REQs, walking "until" backwards, until "limit" events are collected or the relay runs dry. Relays cap a single REQ (commonly 100-500 events), so without this a large "limit" is silently truncated and the result looks complete when it is not.'),
      max_pages: z.number().int().min(1).max(100).optional().describe('Cap on REQ round-trips when paginating (default 20). Guards against a slow relay turning one query into a long loop.'),
      // Alias: some MCP clients naturally wrap the whole filter in a single "filter" object.
      // Without this alias the MCP SDK silently strips the unknown key, leaving the handler
      // with an empty argument set and returning a broad firehose of events.
      filter: z.object({
        ids: z.array(z.string()).optional(),
        kinds: z.array(z.number().int()).optional(),
        authors: z.array(z.string()).optional(),
        tags: z.record(z.string(), z.array(z.string())).optional(),
        since: z.number().int().optional(),
        until: z.number().int().optional(),
        limit: z.number().int().min(1).max(500).optional(),
        search: z.string().optional(),
      }).optional().describe('Alias: all filter fields wrapped in a single object. Merged with any top-level fields; top-level values win on conflict.'),
    },
    annotations: { readOnlyHint: true },
  }, async (args) => {
    // Merge nested "filter" alias with top-level fields. Top-level values win on conflict so
    // the canonical form stays authoritative, but a caller that only supplies "filter" still
    // gets everything through. Without this merge the MCP SDK strips the unknown top-level
    // "filter" key and the handler receives an empty object, yielding a firehose response.
    const f = args.filter ?? {}
    const mergedLimit = args.limit ?? f.limit ?? 50
    // Relays that refused the REQ or could not be reached, once each. Without
    // them a refusal reads as "no matching events".
    const refused = new Map<string, { relay: string; reason: string }>()
    const events = await handleRelayQuery(deps.pool, deps.ctx.activeNpub, {
      ids: args.ids ?? f.ids,
      kinds: args.kinds ?? f.kinds,
      authors: args.authors ?? f.authors,
      tags: args.tags ?? f.tags,
      since: args.since ?? f.since,
      until: args.until ?? f.until,
      limit: mergedLimit,
      relays: args.relays,
      search: args.search ?? f.search,
      paginate: args.paginate,
      maxPages: args.max_pages,
      onRelayClose: reasons => {
        for (const { url, reason } of reasons) {
          if (!isNormalRequestEnd(reason)) refused.set(`${url}\n${reason}`, { relay: url, reason })
        }
      },
    })
    const summary = events.map(e => ({
      id: e.id,
      pubkey: e.pubkey,
      kind: e.kind,
      tags: e.tags,
      content: e.content.length > 500 ? e.content.slice(0, 500) + '...' : e.content,
      created_at: e.created_at,
    }))
    // A full page is indistinguishable from a truncated one unless we say so.
    // Without this the caller reads `count: 50` as "that is all there is".
    const maybeMore = !args.paginate && events.length >= mergedLimit
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(
        {
          count: events.length,
          ...(maybeMore ? {
            note: `Returned exactly the limit (${mergedLimit}), so there may be more. Re-run with paginate: true to collect the full set, or raise the limit.`,
          } : {}),
          ...(refused.size ? { refused: [...refused.values()] } : {}),
          events: summary,
        },
        null, 2,
      ) }],
    }
  })

  server.registerTool('relay-info', {
    description: 'Fetch the NIP-11 relay information document for a relay URL.',
    inputSchema: {
      url: relayUrl.describe('Relay WebSocket URL (wss://...)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ url }) => {
    const info = await handleRelayInfo(url, { allowPrivateRelays: deps.pool.allowsPrivateRelays?.() === true })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(info, null, 2) }],
    }
  })

  server.registerTool('relay-count', {
    description: 'Count events matching a filter without fetching them (NIP-45). Sends a COUNT request to each relay. Falls back to fetch-and-count (capped at 1000) if the relay does not support NIP-45. Results show per-relay counts with fallback/estimated flags. Filter fields may be supplied either as top-level arguments or wrapped in a single "filter" object (both shapes are accepted).',
    inputSchema: {
      relays: z.array(relayUrl).describe('Relay URLs to count from'),
      ...flatOrWrapped({
        ids: z.array(z.string()).optional().describe('Event IDs (hex) to count'),
        kinds: z.array(z.number().int()).optional().describe('Event kinds to filter by'),
        authors: z.array(z.string()).optional().describe('Hex pubkeys of event authors'),
        tags: z.record(z.string(), z.array(z.string())).optional().describe('Tag filters as key-value pairs'),
        since: z.number().int().optional().describe('Unix timestamp lower bound'),
        until: z.number().int().optional().describe('Unix timestamp upper bound'),
        limit: z.number().int().min(1).max(500).optional().describe('Maximum number of events to count per relay'),
        search: z.string().optional().describe('Full-text search query (NIP-50)'),
      }, 'filter'),
    },
    annotations: { readOnlyHint: true },
  }, async (args) => {
    // Honour either the canonical top-level shape or a nested `filter` wrapper
    // alias. Without the merge the MCP SDK strips the unknown top-level key and
    // COUNT is sent with no selector, returning relay-wide totals.
    const merged = mergeFlatAndWrapped<{
      ids?: string[]
      kinds?: number[]
      authors?: string[]
      tags?: Record<string, string[]>
      since?: number
      until?: number
      limit?: number
      search?: string
    }>(args, 'filter')
    const relays = (args as { relays: string[] }).relays

    const filter: Record<string, unknown> = {}
    if (merged.ids?.length) filter.ids = merged.ids
    if (merged.kinds?.length) filter.kinds = merged.kinds
    if (merged.authors?.length) filter.authors = merged.authors
    if (merged.since) filter.since = merged.since
    if (merged.until) filter.until = merged.until
    if (merged.limit !== undefined) filter.limit = merged.limit
    if (merged.search) filter.search = merged.search
    if (merged.tags) {
      for (const [key, values] of Object.entries(merged.tags)) {
        const tagKey = key.startsWith('#') ? key : `#${key}`
        filter[tagKey] = values
      }
    }

    // Through the pool: TOR_PROXY, the relay URL rules and NIP-42 AUTH apply.
    const result = await handleRelayCount(relays, filter, deps.pool)
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
    }
  })

  // --- NIP-A7 Spells ---

  server.registerTool('cast-spell', {
    description: 'Execute a NIP-A7 Spell (kind 777). Fetches the Spell event, resolves runtime variables ($me → your pubkey, $contacts → your follow list) and relative timestamps (e.g. "7d", "30d"), builds a REQ filter, and queries relays. Pass either an event ID or a Spell event object from a prior relay-query.',
    inputSchema: {
      eventId: z.string().optional().describe('Event ID (hex) of the kind 777 Spell to cast'),
      relays: z.array(relayUrl).optional().describe('Override relays for the result query'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ eventId, relays }) => {
    const result = await handleCastSpell(deps.ctx, deps.pool, { eventId, relays })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
    }
  })

  server.registerTool('relay-auth', {
    description: 'Authenticate (NIP-42) bray\'s own connection to a relay as the active identity, so later queries and publishes to that relay on it are served. Waits for the relay\'s AUTH challenge, signs a kind 22242 event and sends it back. Returns { authenticated: true/false }. Use this when a relay-query fails due to AUTH requirements, then retry the query. Switching identity drops a connection that authenticated as another identity, so authenticate again after a switch. Connecting, the challenge and the signature each wait 5 seconds, except that a remote signer (NIP-46 bunker or hardware signer) gets up to 60 seconds to sign; the relay then has 4.4 seconds to accept the signed AUTH. A timeout names the step. timeout_ms sets the wait for connecting, the challenge and the signature.',
    inputSchema: {
      relay: relayUrl.describe('Relay WebSocket URL to authenticate with'),
      timeout_ms: z.number().int().min(1_000).max(120_000).optional().describe('Wait in milliseconds for connecting, the challenge and the signature (1000 to 120000). Default 5000, and 60000 for the signature when the identity signs through a remote signer.'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ relay, timeout_ms }) => {
    // On the pool's own connection, so the retried query is authenticated.
    const result = await handleRelayAuth(deps.ctx, relay, deps.pool, { timeoutMs: timeout_ms })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
    }
  })
}
