import { z } from 'zod'
import { npubEncode } from 'nostr-tools/nip19'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ToolDeps } from '../identity/tools.js'
import { hexId, relayUrl } from '../validation.js'
import { isNip05Address, nameToResolve, resolveRecipient, resolveRecipients, resolveWithProfile } from '../resolve.js'
import { toolResponse } from '../tool-response.js'
import * as fmt from '../format.js'
import { flatOrWrapped, mergeFlatAndWrapped } from '../util/schema.js'
import { VeilScoring } from '../veil/scoring.js'
import { TrustCache } from '../veil/cache.js'
import {
  handleSocialPost,
  handleSocialReply,
  handleSocialReact,
  handleSocialProfileGet,
  handleSocialProfileSet,
  handleContactsGet,
  handleContactsSearch,
  handleContactsFollow,
  handleContactsUnfollow,
  handleSocialDelete,
  handleSocialRepost,
  handlePublishEvent,
} from './handlers.js'
import { handleDmSend, handleDmRead, handleDmConversation } from './dm.js'
import { handleNotifications, handleFeed } from './notifications.js'
import { handleNipPublish, handleNipRead } from './nips.js'
import {
  handleBlossomUpload,
  handleBlossomList,
  handleBlossomDelete,
  handleBlossomMirror,
  handleBlossomCheck,
  handleBlossomDiscover,
  handleBlossomVerify,
  handleBlossomRepair,
  handleBlossomUsage,
  handleBlossomServersGet,
  handleBlossomServersSet,
} from './blossom.js'
import {
  handleGroupInfo, handleGroupChat, handleGroupSend, handleGroupMembers,
  handleGroupCreate, handleGroupUpdate, handleGroupAddUser, handleGroupRemoveUser,
  handleGroupAdmins, handleGroupRoles, handleGroupInspect,
  handleGroupCreateInvite, handleGroupJoin, handleGroupLeave,
  handleGroupDeleteEvent, handleGroupDelete,
  handleGroupForumTopics, handleGroupForumTopicCreate, handleGroupForumComments, handleGroupForumComment,
} from './groups.js'
import { handleArticlePublish, handleArticleRead, handleArticleList } from './articles.js'
import { handleSearchNotes, handleSearchProfiles, handleHashtagFeed } from './search.js'
import { handleCalendarCreate, handleCalendarRead, handleCalendarRsvp } from './calendar.js'
import { handleBadgeCreate, handleBadgeAward, handleBadgeAccept, handleBadgeList } from './badges.js'
import { handleCommunityCreate, handleCommunityFeed, handleCommunityPost, handleCommunityApprove, handleCommunityList } from './communities.js'
import { handleWikiPublish, handleWikiRead, handleWikiList } from './wiki.js'
import { handlePostSchedule, handlePostQueueList, handlePostQueueCancel } from './scheduled.js'
import { MAX_POW_DIFFICULTY } from '../event/pow.js'
import { eventValidationModeSchema } from '../event-validation/tools-schema.js'
import { EventSemanticValidationError } from '../event-validation/validator.js'

function eventValidationErrorResponse(error: unknown) {
  if (!(error instanceof EventSemanticValidationError)) throw error
  return {
    isError: true,
    content: [{
      type: 'text' as const,
      text: JSON.stringify({
        error: 'event_semantic_validation_failed',
        message: error.message,
        validation: error.validation,
      }, null, 2),
    }],
  }
}

export function registerSocialTools(server: McpServer, deps: ToolDeps): void {
  const trustCache = new TrustCache({
    ttl: deps.veilCacheTtl ?? 300_000,
    maxEntries: deps.veilCacheMax ?? 500,
  })
  const veilScoringOptions = {
    trustedCircles: deps.veilTrustedCircles,
    trustedPublishers: deps.veilTrustedPublishers,
    followsTtl: deps.veilCacheTtl ?? 300_000,
  }
  // One instance per registration, so the follow list is fetched once per TTL
  // rather than on every tool call. It reads the identity lazily.
  const scoring = new VeilScoring(deps.pool, trustCache, deps.ctx, veilScoringOptions)

  server.registerTool('social-post', {
    description: 'Post a text note (kind 1) signed by the active identity and publish to relays. Returns { id, pubkey, publish: { success, allAccepted, accepted, rejected } } where success is the majority-quorum signal (true when at least one relay accepted and at least half of attempted relays accepted) and allAccepted is true only when every attempted relay accepted. The most common social action.',
    inputSchema: {
      content: z.string().describe('Text content of the note'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ content }) => {
    const result = await handleSocialPost(deps.ctx, deps.pool, { content })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        id: result.event.id,
        pubkey: result.event.pubkey,
        publish: result.publish,
      }, null, 2) }],
    }
  })

  server.registerTool('social-reply', {
    description: 'Reply to a Nostr event (kind 1) with correct threading tags. You need the event ID and the author\'s pubkey — get these from social_feed or social_notifications.',
    inputSchema: {
      content: z.string().describe('Reply text'),
      replyTo: hexId.describe('Event ID being replied to (hex)'),
      replyToPubkey: hexId.describe('Pubkey of the event author (hex)'),
      relay: z.string().optional().describe('Relay URL where the parent event was seen'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ content, replyTo, replyToPubkey, relay }) => {
    const result = await handleSocialReply(deps.ctx, deps.pool, { content, replyTo, replyToPubkey, relay, _scoring: scoring })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        id: result.event.id,
        publish: result.publish,
        ...(result.trustWarning ? { trustWarning: result.trustWarning } : {}),
        ...(result.authorTrustScore !== undefined ? { authorTrustScore: result.authorTrustScore } : {}),
      }, null, 2) }],
    }
  })

  server.registerTool('social-react', {
    description: 'React to a Nostr event (kind 7). Pass "+" for like, or any emoji (🤙, ❤️, 🔥). You need the event ID and author pubkey.',
    inputSchema: {
      eventId: hexId.describe('Event ID to react to (hex)'),
      eventPubkey: hexId.describe('Pubkey of the event author (hex)'),
      reaction: z.string().default('+').describe('Reaction content (default "+", or emoji)'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ eventId, eventPubkey, reaction }) => {
    const result = await handleSocialReact(deps.ctx, deps.pool, { eventId, eventPubkey, reaction })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        id: result.event.id,
        publish: result.publish,
      }, null, 2) }],
    }
  })

  server.registerTool('social-delete', {
    description: 'Request deletion of an event you published (kind 5). Relays may or may not honour the request.',
    inputSchema: {
      eventId: hexId.describe('Event ID to delete (hex)'),
      reason: z.string().optional().describe('Reason for deletion'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ eventId, reason }) => {
    const result = await handleSocialDelete(deps.ctx, deps.pool, { eventId, reason })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({ id: result.event.id, publish: result.publish }, null, 2) }],
    }
  })

  server.registerTool('social-repost', {
    description: 'Repost/boost a Nostr event (kind 6) as the active identity.',
    inputSchema: {
      eventId: hexId.describe('Event ID to repost (hex)'),
      eventPubkey: hexId.describe('Pubkey of the original author (hex)'),
      relay: z.string().optional().describe('Relay URL where the event was seen'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ eventId, eventPubkey, relay }) => {
    const result = await handleSocialRepost(deps.ctx, deps.pool, { eventId, eventPubkey, relay })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({ id: result.event.id, publish: result.publish }, null, 2) }],
    }
  })

  server.registerTool('social-profile-get', {
    description: 'Fetch the kind 0 profile for a Nostr identity. Accepts any identifier: name, NIP-05, npub, or hex pubkey.',
    inputSchema: {
      pubkey: z.string().describe('Identity to look up — name, NIP-05, npub, or hex pubkey'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ pubkey, output }) => {
    const resolved = await resolveWithProfile(pubkey, deps.pool, deps.ctx.activeNpub)
    if (resolved.profile) {
      return toolResponse(resolved.profile, output, fmt.formatProfile)
    }
    // Fallback to standard fetch if resolveWithProfile didn't get the profile
    const profile = await handleSocialProfileGet(deps.pool, deps.ctx.activeNpub, resolved.pubkeyHex)
    return toolResponse(profile, output, fmt.formatProfile)
  })

  server.registerTool('social-profile-set', {
    description: 'Set the kind 0 profile for the active identity. Warns if profile already exists — set confirm: true to overwrite. Profile fields may be supplied either as top-level arguments or wrapped in a single "profile" object (both shapes are accepted).',
    inputSchema: {
      ...flatOrWrapped({
        name: z.string().optional().describe('Display name'),
        about: z.string().optional().describe('About / bio text'),
        picture: z.string().optional().describe('Profile picture URL'),
        nip05: z.string().optional().describe('NIP-05 identifier'),
        banner: z.string().optional().describe('Banner image URL'),
        lud16: z.string().optional().describe('Lightning address'),
      }, 'profile'),
      confirm: z.boolean().default(false).describe('Set true to overwrite existing profile'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async (args) => {
    // Honour either the canonical flat shape or a nested `profile` wrapper. The
    // handler's own interface takes `{ profile, confirm }`, so clients reading
    // that contract naturally send the wrapped shape. Without the merge the
    // MCP SDK strips the unknown top-level key and `handleSocialProfileSet`
    // receives an empty profile, which with `confirm: true` would wipe the
    // user's kind 0 content.
    const { confirm } = args as { confirm?: boolean }
    const merged = mergeFlatAndWrapped<{
      name?: string
      about?: string
      picture?: string
      nip05?: string
      banner?: string
      lud16?: string
    }>(args, 'profile')
    // Re-strip `confirm` which lives at the top level alongside the profile
    // fields but is not part of the kind 0 content.
    const profile: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(merged)) {
      if (k === 'confirm') continue
      if (v !== undefined) profile[k] = v
    }
    // Data-loss guard: refuse to publish a kind 0 event with no content even
    // when `confirm: true` is set. This is belt-and-braces against future
    // regressions of the wrapper-stripping bug: if every profile field is
    // stripped somewhere upstream, we stop here rather than signing an empty
    // event that would wipe the user's existing profile.
    if (Object.keys(profile).length === 0) {
      return {
        content: [{ type: 'text' as const, text: JSON.stringify({
          error: 'Refusing to publish an empty profile. Supply at least one field (name, about, picture, nip05, banner, or lud16), either at the top level or inside a "profile" object.',
        }, null, 2) }],
      }
    }
    const result = await handleSocialProfileSet(deps.ctx, deps.pool, { profile, confirm })
    if (!result.published && result.warning) {
      return {
        content: [{ type: 'text' as const, text: JSON.stringify({
          warning: result.warning,
          diff: result.diff,
          ...(result.refused ? { refused: result.refused } : {}),
        }, null, 2) }],
      }
    }
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        published: result.published,
        id: result.event?.id,
        publish: result.publish,
        ...(result.published ? {} : { warning: 'No relay accepted the profile, so it was not published. See publish.errors.' }),
      }, null, 2) }],
    }
  })

  /**
   * Find one pubkey for a name the user gave. A NIP-05 address resolves only
   * through its document (the lookup's own error is thrown when it does not
   * resolve); any other name is matched against contacts. The name is reported
   * as given and matches are listed by npub, never by a name a contact chose.
   */
  async function findByName(
    nameGiven: string,
    advice: string,
  ): Promise<{ pubkey: string; given: string } | { error: { content: Array<{ type: 'text'; text: string }> } }> {
    const given = nameToResolve(nameGiven)
    if (isNip05Address(given)) {
      const resolved = await resolveRecipient(given)
      return { pubkey: resolved.pubkeyHex, given }
    }
    const matches = await handleContactsSearch(
      deps.pool, deps.ctx.activeNpub, deps.ctx.activePublicKeyHex, given,
    )
    const reply = (body: unknown) => ({ error: { content: [{ type: 'text' as const, text: JSON.stringify(body, null, 2) }] } })
    if (matches.length === 0) {
      return reply({ error: `No contact found matching "${given}". Use contacts-search to check your contacts.` })
    }
    if (matches.length > 1) {
      const npubs = matches.map(m => npubEncode(m.pubkey))
      return reply({
        error: `Multiple contacts match "${given}": ${npubs.join(', ')}. ${advice}`,
        matches: matches.map((m, i) => ({ pubkey: m.pubkey, npub: npubs[i] })),
      })
    }
    return { pubkey: matches[0].pubkey, given }
  }

  server.registerTool('dm-send', {
    description: 'Send an encrypted direct message. Accepts any identifier: name, NIP-05, npub, or hex pubkey. Default: NIP-17 gift wrap (most private). Set nip04: true for legacy NIP-04 (only if NIP04_ENABLED=1). Use dm-by-name to search your contacts if you are unsure of the exact identity.',
    inputSchema: {
      to: z.string().describe('Recipient — name, NIP-05 ("user@domain"), npub, nprofile, or hex pubkey'),
      message: z.string().describe('Message text'),
      nip04: z.boolean().default(false).describe('Use legacy NIP-04 instead of NIP-17'),
      recipientRelay: z.string().optional().describe('Relay URL hint for recipient'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ to, message, nip04, recipientRelay }) => {
    const resolved = await resolveRecipient(to)
    const result = await handleDmSend(deps.ctx, deps.pool, {
      recipientPubkeyHex: resolved.pubkeyHex,
      message,
      nip04,
      nip04Enabled: deps.nip04Enabled ?? false,
      recipientRelay,
      nip65: deps.nip65,
    })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        protocol: result.protocol,
        id: result.event.id,
        publish: result.publish,
        senderCopyPublish: result.senderCopyPublish,
        ...(result.relayWarning ? { relayWarning: result.relayWarning } : {}),
      }, null, 2) }],
    }
  })

  server.registerTool('dm-read', {
    description: 'Read direct messages addressed to the active identity. Decrypts both NIP-17 (gift wrap) and NIP-04 (legacy). Each message includes { from, content, protocol, decrypted }. Gracefully handles decryption failures without crashing.',
    inputSchema: {
      since: z.number().optional().describe('Unix timestamp — only return DMs after this time'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ since, output }) => {
    // Pass the configured trust context so `trustMode: strict/annotate` from
    // bray config actually filters/annotates DMs. Without this the MCP tool
    // would silently fail-open regardless of operator configuration.
    const messages = await handleDmRead(deps.ctx, deps.pool, { since, _trustCtx: deps.trust })
    return toolResponse(messages, output, fmt.formatDms)
  })

  server.registerTool('dm-by-name', {
    description: 'Send an encrypted DM by name — no pubkey needed. A plain name is matched against your contacts (name, display_name, nip05, petname — case insensitive); a name that is a NIP-05 address ("user@domain") is resolved only through its NIP-05 document, so it can reach someone who is not a contact, and is refused when the document does not resolve. A petname containing "@" is therefore read as an address; reach that contact by another name. The result names the recipient by the name you gave and their npub. Returns an error if zero or multiple contacts match (use contacts-search to disambiguate).',
    inputSchema: {
      name: z.string().describe('Contact name to search for (matches name, display_name, nip05, petname — case insensitive), or a NIP-05 address ("user@domain") to resolve through its document'),
      message: z.string().describe('Message text'),
      nip04: z.boolean().default(false).describe('Use legacy NIP-04 instead of NIP-17'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ name: nameGiven, message, nip04 }) => {
    const target = await findByName(nameGiven, 'Be more specific or use dm-send with the exact pubkey.')
    if ('error' in target) return target.error

    const result = await handleDmSend(deps.ctx, deps.pool, {
      recipientPubkeyHex: target.pubkey,
      message,
      nip04,
      nip04Enabled: deps.nip04Enabled ?? false,
      nip65: deps.nip65,
    })

    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        sentTo: target.given,
        recipientNpub: npubEncode(target.pubkey),
        recipientPubkey: target.pubkey,
        protocol: result.protocol,
        id: result.event.id,
        publish: result.publish,
      }, null, 2) }],
    }
  })

  server.registerTool('dm-conversation', {
    description: 'Read DM conversation with a specific person. Accepts any identifier: name, NIP-05, npub, or hex pubkey. Shows messages in chronological order.',
    inputSchema: {
      with: z.string().describe('Person to show conversation with — name, NIP-05, npub, or hex pubkey'),
      limit: z.number().int().min(1).max(200).default(50).describe('Max messages to fetch before filtering'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ with: withId, limit, output }) => {
    const resolved = await resolveRecipient(withId)
    const messages = await handleDmConversation(deps.ctx, deps.pool, {
      withPubkeyHex: resolved.pubkeyHex,
      limit,
      _trustCtx: deps.trust,
    })
    return toolResponse(messages, output, fmt.formatConversation)
  })

  server.registerTool('social-notifications', {
    description: 'Fetch notifications for the active identity — mentions, replies, reactions, and zap receipts.',
    inputSchema: {
      since: z.number().optional().describe('Unix timestamp — only fetch notifications after this time'),
      limit: z.number().int().min(1).max(200).default(50).describe('Max notifications to return'),
      trust: z.enum(['strict', 'annotate', 'off']).optional()
        .describe('Trust filter mode: strict (hide authors with no endorsement from you, your follows or a trusted publisher), annotate (show scores), off (no filtering). Defaults to the configured trustMode, which is annotate unless set.'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ since, limit, trust, output }) => {
    const notifications = await handleNotifications(deps.ctx, deps.pool, { since, limit, trust: trust ?? deps.trust?.mode ?? 'annotate', _scoring: scoring })
    return toolResponse(notifications, output, fmt.formatNotifications)
  })

  server.registerTool('social-feed', {
    description: 'Fetch the kind 1 text note feed. Optionally filter by authors.',
    inputSchema: {
      authors: z.array(hexId).optional().describe('Hex pubkeys to filter by'),
      since: z.number().optional().describe('Unix timestamp — only fetch posts after this time'),
      limit: z.number().int().min(1).max(100).default(20).describe('Max posts to return'),
      trust: z.enum(['strict', 'annotate', 'off']).optional()
        .describe('Trust filter mode: strict (hide authors with no endorsement from you, your follows or a trusted publisher), annotate (show scores), off (no filtering). Defaults to the configured trustMode, which is annotate unless set.'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ authors, since, limit, trust, output }) => {
    const feed = await handleFeed(deps.ctx, deps.pool, { authors, since, limit, trust: trust ?? deps.trust?.mode ?? 'annotate', _scoring: scoring })
    return toolResponse(feed, output, fmt.formatFeed)
  })

  server.registerTool('feed-by-name', {
    description: 'Fetch recent posts by someone, searching by name instead of pubkey. A plain name is matched against your contacts; a name that is a NIP-05 address ("user@domain") is resolved only through its NIP-05 document and is refused when the document does not resolve, so it can reach someone who is not a contact; a petname containing "@" is read as an address. The result names the person by the name you gave and their npub. Returns an error if zero or multiple contacts match.',
    inputSchema: {
      name: z.string().describe('Name to look up: a plain name is matched against your contacts (name, display_name, nip05, petname — case insensitive), or a NIP-05 address ("user@domain") is resolved only through its document'),
      since: z.number().optional().describe('Unix timestamp — only fetch posts after this time'),
      limit: z.number().int().min(1).max(100).default(20).describe('Max posts to return'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ name: nameGiven, since, limit, output }) => {
    const target = await findByName(nameGiven, 'Be more specific.')
    if ('error' in target) return target.error

    const feed = await handleFeed(deps.ctx, deps.pool, { authors: [target.pubkey], since, limit })
    return toolResponse(
      { contact: { name: target.given, npub: npubEncode(target.pubkey), pubkey: target.pubkey }, posts: feed },
      output,
      (data: any) => {
        const header = `Posts by ${data.contact.name}:`
        if (data.posts.length === 0) return `${header}\n  No posts found.`
        return `${header}\n${fmt.formatFeed(data.posts)}`
      },
    )
  })

  server.registerTool('profile-by-name', {
    description: 'Look up a full profile by name — no pubkey needed. A plain name is matched against your contacts and returns the kind 0 profile for the match; a name that is a NIP-05 address ("user@domain") is resolved only through its NIP-05 document and is refused when the document does not resolve, so it can reach someone who is not a contact. A petname containing "@" is read as an address.',
    inputSchema: {
      name: z.string().describe('Name to look up: a plain name is matched against your contacts (name, display_name, nip05, petname — case insensitive), or a NIP-05 address ("user@domain") is resolved only through its document'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ name: nameGiven, output }) => {
    const target = await findByName(nameGiven, 'Be more specific.')
    if ('error' in target) return target.error

    const profile = await handleSocialProfileGet(deps.pool, deps.ctx.activeNpub, target.pubkey)
    return toolResponse(
      { ...profile, _pubkey: target.pubkey },
      output,
      (data: any) => {
        const { _pubkey, ...fields } = data
        return `Pubkey: ${_pubkey}\n${fmt.formatProfile(fields)}`
      },
    )
  })

  server.registerTool('contacts-get', {
    description: 'Fetch the contact list (kind 3 follows) for a Nostr identity. Accepts any identifier: name, NIP-05, npub, or hex pubkey.',
    inputSchema: {
      pubkey: z.string().describe('Identity to fetch contacts for — name, NIP-05, npub, or hex pubkey'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ pubkey, output }) => {
    const resolved = await resolveRecipient(pubkey)
    const contacts = await handleContactsGet(deps.pool, deps.ctx.activeNpub, resolved.pubkeyHex)
    return toolResponse(contacts, output, fmt.formatContacts)
  })

  server.registerTool('contacts-search', {
    description: 'Search your contacts by name, display name, or NIP-05. Resolves profiles in one batch — much faster than fetching each individually. Use this to find a contact when you know their name but not their pubkey.',
    inputSchema: {
      query: z.string().describe('Search string (matches name, display_name, nip05, petname — case insensitive)'),
      pubkeyHex: hexId.optional().describe('Hex pubkey whose contacts to search (defaults to active identity)'),
      npub: z.string().optional().describe('Bech32 npub for relay routing (defaults to active identity)'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ query, pubkeyHex, npub, output }) => {
    const resolvedNpub = npub ?? deps.ctx.activeNpub
    const resolvedPubkey = pubkeyHex ?? deps.ctx.activePublicKeyHex
    const results = await handleContactsSearch(deps.pool, resolvedNpub, resolvedPubkey, query)
    return toolResponse(results, output, fmt.formatContactSearch)
  })

  server.registerTool('contacts-follow', {
    description: 'Follow a Nostr pubkey. Fetches current contact list, adds the pubkey, publishes updated kind 3. Existing tags and content are kept. If the list would shrink by >20%, returns a guarded warning — pass confirm: true to proceed. If the current list cannot be read from at least two relays with none failing, nothing is signed and a guarded warning with `unreadable: true` and the refusing relays is returned; retry or pass explicit relays.',
    inputSchema: {
      pubkeyHex: hexId.describe('Hex pubkey to follow'),
      relays: z.array(relayUrl).optional().describe('Explicit relays to read the current list from and publish to (default: your relay set)'),
      relay: z.string().optional().describe('Relay hint for the contact'),
      petname: z.string().optional().describe('Local petname for the contact'),
      confirm: z.boolean().optional().describe('Set true to bypass the contacts safety guard'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ pubkeyHex, relay, petname, confirm, relays }) => {
    const result = await handleContactsFollow(deps.ctx, deps.pool, { pubkeyHex, relay, petname, confirm, relays })
    if ('guarded' in result) {
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
      }
    }
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        id: result.event.id,
        followCount: result.event.tags.filter(t => t[0] === 'p').length,
        publish: result.publish,
      }, null, 2) }],
    }
  })

  server.registerTool('contacts-unfollow', {
    description: 'Unfollow a Nostr pubkey. Fetches current contact list, removes the pubkey, publishes updated kind 3. Existing tags and content are kept. If the list would shrink by >20%, returns a guarded warning — pass confirm: true to proceed. If the current list cannot be read from at least two relays with none failing, nothing is signed and a guarded warning with `unreadable: true` and the refusing relays is returned; retry or pass explicit relays.',
    inputSchema: {
      pubkeyHex: hexId.describe('Hex pubkey to unfollow'),
      relays: z.array(relayUrl).optional().describe('Explicit relays to read the current list from and publish to (default: your relay set)'),
      confirm: z.boolean().optional().describe('Set true to bypass the contacts safety guard'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ pubkeyHex, confirm, relays }) => {
    const result = await handleContactsUnfollow(deps.ctx, deps.pool, { pubkeyHex, confirm, relays })
    if ('guarded' in result) {
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
      }
    }
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        id: result.event.id,
        followCount: result.event.tags.filter(t => t[0] === 'p').length,
        publish: result.publish,
      }, null, 2) }],
    }
  })

  server.registerTool('nip-publish', {
    description: 'Publish a community NIP (kind 30817) — a custom protocol specification on Nostr.',
    inputSchema: {
      identifier: z.string().describe('URL-safe slug for the NIP (e.g. "sovereign-identity")'),
      title: z.string().describe('Human-readable title'),
      content: z.string().describe('Full NIP specification in Markdown'),
      kinds: z.array(z.number().int()).optional().describe('Event kinds defined by this NIP'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ identifier, title, content, kinds }) => {
    const result = await handleNipPublish(deps.ctx, deps.pool, { identifier, title, content, kinds })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({ id: result.event.id, publish: result.publish }, null, 2) }],
    }
  })

  server.registerTool('nip-read', {
    description: 'Fetch community NIPs (kind 30817) from relays. Filter by author, identifier, or defined kind.',
    inputSchema: {
      author: hexId.optional().describe('Author hex pubkey'),
      identifier: z.string().optional().describe('NIP identifier (d-tag)'),
      kind: z.number().int().optional().describe('Event kind defined by the NIP'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ author, identifier, kind }) => {
    const nips = await handleNipRead(deps.pool, deps.ctx.activeNpub, { author, identifier, kind })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(nips, null, 2) }],
    }
  })

  // --- Blossom ---

  server.registerTool('blossom-upload', {
    description: 'Upload a file to a blossom media server. Returns the blob URL and SHA-256 hash.',
    inputSchema: {
      server: z.string().describe('Blossom server URL (e.g. https://blossom.example.com)'),
      filePath: z.string().describe('Path to the file to upload'),
      contentType: z.string().optional().describe('MIME type (default: application/octet-stream)'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ server, filePath, contentType }) => {
    const result = await handleBlossomUpload(deps.ctx, { server, filePath, contentType })
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('blossom-list', {
    description: 'List blobs uploaded by a pubkey on a blossom server.',
    inputSchema: {
      server: z.string().describe('Blossom server URL'),
      pubkeyHex: hexId.describe('Hex pubkey to list blobs for'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ server, pubkeyHex }) => {
    const blobs = await handleBlossomList({ server, pubkeyHex })
    return { content: [{ type: 'text' as const, text: JSON.stringify(blobs, null, 2) }] }
  })

  server.registerTool('blossom-delete', {
    description: 'Delete a blob from a blossom media server by SHA-256 hash.',
    inputSchema: {
      server: z.string().describe('Blossom server URL'),
      sha256: z.string().describe('SHA-256 hash of the blob'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ server, sha256 }) => {
    const result = await handleBlossomDelete(deps.ctx, { server, sha256 })
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('blossom-mirror', {
    description: 'Upload a file to multiple blossom servers for redundancy. Provide a source URL (existing blob), file path, or data. Uploads to each server in parallel and returns per-server results with verified SHA-256 hash.',
    inputSchema: {
      servers: z.array(z.string()).min(1).max(10).describe('Target blossom server URLs to mirror to'),
      sourceUrl: z.string().optional().describe('URL of an existing blob to mirror (fetched and re-uploaded)'),
      filePath: z.string().optional().describe('Path to a local file to mirror'),
      contentType: z.string().optional().describe('MIME type (default: application/octet-stream)'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ servers, sourceUrl, filePath, contentType }) => {
    const result = await handleBlossomMirror(deps.ctx, { servers, sourceUrl, filePath, contentType })
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('blossom-check', {
    description: 'Verify a blob exists and is intact on a blossom server. HEAD request to check existence, optionally downloads and verifies SHA-256 hash matches.',
    inputSchema: {
      server: z.string().describe('Blossom server URL'),
      sha256: z.string().describe('Expected SHA-256 hash of the blob'),
      verify: z.boolean().default(false).describe('Download and verify hash integrity (slower but thorough)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ server, sha256, verify }) => {
    const result = await handleBlossomCheck({ server, sha256, verify })
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('blossom-discover', {
    description: 'Discover blossom servers used by contacts. Fetches kind 10063 (NIP-B7 server list) events from the given pubkeys and aggregates unique server URLs. Use contacts-get first to get pubkeys.',
    inputSchema: {
      pubkeys: z.array(hexId).min(1).describe('Hex pubkeys to discover servers from (e.g. your contacts)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ pubkeys }) => {
    const result = await handleBlossomDiscover(deps.pool, deps.ctx.activeNpub, { pubkeys })
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('blossom-verify', {
    description: 'Verify all media URLs in a note are still accessible. Pass the note content and get back alive/broken status per URL. Optionally verifies SHA-256 hash integrity for blossom URLs.',
    inputSchema: {
      content: z.string().describe('Note content containing media URLs to verify'),
      verifyHash: z.boolean().default(false).describe('Also verify SHA-256 hashes for blossom URLs (slower)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ content, verifyHash }) => {
    const result = await handleBlossomVerify({ content, verifyHash })
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('blossom-repair', {
    description: 'Find a broken blob on other blossom servers by SHA-256 hash and optionally re-upload to a target server. Searches each server, verifies hash integrity, and re-uploads if found.',
    inputSchema: {
      sha256: z.string().describe('SHA-256 hash of the missing/broken blob'),
      searchServers: z.array(z.string()).min(1).max(20).describe('Blossom servers to search for the blob'),
      targetServer: z.string().optional().describe('Server to re-upload to if found (omit to just locate)'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ sha256, searchServers, targetServer }) => {
    const result = await handleBlossomRepair(deps.ctx, { sha256, searchServers, targetServer })
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('blossom-usage', {
    description: 'Check storage usage across blossom servers for a pubkey. Returns per-server blob count and total size, plus aggregate totals.',
    inputSchema: {
      servers: z.array(z.string()).min(1).max(20).describe('Blossom server URLs to check'),
      pubkeyHex: hexId.describe('Hex pubkey to check usage for'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ servers, pubkeyHex }) => {
    const result = await handleBlossomUsage({ servers, pubkeyHex })
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('blossom-servers', {
    description: 'Read or update your preferred blossom server list (kind 10063). Without servers parameter, reads the current list. With servers parameter, publishes a new list.',
    inputSchema: {
      servers: z.array(z.string()).optional().describe('New server list to publish (omit to read current list)'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ servers }) => {
    if (servers && servers.length > 0) {
      const result = await handleBlossomServersSet(deps.ctx, deps.pool, { servers })
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
    }
    const result = await handleBlossomServersGet(deps.pool, deps.ctx.activeNpub, deps.ctx.activePublicKeyHex)
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  // --- NIP-29 Groups ---

  server.registerTool('group-info', {
    description: 'Fetch relay-scoped NIP-29 group metadata and verify it against the relay NIP-11 self key.',
    inputSchema: {
      relay: relayUrl.describe('Relay hosting this version of the group'),
      groupId: z.string().describe('Group identifier'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ relay, groupId }) => {
    const info = await handleGroupInfo(deps.pool, deps.ctx.activeNpub, { relay, groupId })
    return { content: [{ type: 'text' as const, text: JSON.stringify(info, null, 2) }] }
  })

  server.registerTool('group-chat', {
    description: 'Fetch recent kind 9 chat messages from one NIP-29 group relay.',
    inputSchema: {
      relay: relayUrl.describe('Relay hosting this version of the group'),
      groupId: z.string().describe('Group identifier'),
      limit: z.number().int().min(1).max(100).default(20).describe('Max messages'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ relay, groupId, limit }) => {
    const messages = await handleGroupChat(deps.pool, deps.ctx.activeNpub, { relay, groupId, limit })
    return { content: [{ type: 'text' as const, text: JSON.stringify(messages, null, 2) }] }
  })

  server.registerTool('group-send', {
    description: 'Send a kind 9 message to exactly one NIP-29 group relay.',
    inputSchema: {
      relay: relayUrl.describe('Relay hosting this version of the group'),
      groupId: z.string().describe('Group identifier'),
      content: z.string().describe('Message text'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ relay, groupId, content }) => {
    const result = await handleGroupSend(deps.ctx, deps.pool, { relay, groupId, content })
    return { content: [{ type: 'text' as const, text: JSON.stringify({ id: result.event.id, publish: result.publish }, null, 2) }] }
  })

  server.registerTool('group-members', {
    description: 'List the relay-generated NIP-29 member snapshot. It may be absent or partial.',
    inputSchema: {
      relay: relayUrl.describe('Relay hosting this version of the group'),
      groupId: z.string().describe('Group identifier'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ relay, groupId }) => {
    const members = await handleGroupMembers(deps.pool, deps.ctx.activeNpub, { relay, groupId })
    return { content: [{ type: 'text' as const, text: JSON.stringify(members, null, 2) }] }
  })

  server.registerTool('group-inspect', {
    description: 'Inspect verified group metadata, admins, members and relay-defined roles in one relay-scoped view.',
    inputSchema: {
      relay: relayUrl.describe('Relay hosting this version of the group'),
      groupId: z.string().describe('Group identifier'),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async ({ relay, groupId }) => toolResponse(
    await handleGroupInspect(deps.pool, deps.ctx.activeNpub, { relay, groupId }), 'json',
  ))

  server.registerTool('group-admins', {
    description: 'Read the verified relay-generated kind 39001 admin list and role labels.',
    inputSchema: { relay: relayUrl, groupId: z.string() },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async ({ relay, groupId }) => toolResponse(await handleGroupAdmins(deps.pool, { relay, groupId }), 'json'))

  server.registerTool('group-roles', {
    description: 'Read relay-defined role names from verified kind 39003 state. NIP-29 does not let clients define role permissions.',
    inputSchema: { relay: relayUrl, groupId: z.string() },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async ({ relay, groupId }) => toolResponse(await handleGroupRoles(deps.pool, { relay, groupId }), 'json'))

  // --- NIP-29 group admin write ops ---

  server.registerTool('group-create', {
    description: 'Create a relay-scoped NIP-29 group with kind 9007. Bray generates an ID if omitted; metadata is sent separately with kind 9002 after creation succeeds.',
    inputSchema: {
      relay: relayUrl.describe('Single relay that will host the group'),
      groupId: z.string().optional().describe('Desired random group identifier (Bray generates one if omitted)'),
      name: z.string().optional().describe('Group display name'),
      about: z.string().optional().describe('Group description'),
      picture: z.string().optional().describe('Group picture URL'),
      banner: z.string().optional().describe('Group banner URL'),
      isPrivate: z.boolean().optional().describe('Only members may read'),
      isRestricted: z.boolean().optional().describe('Only members may write'),
      isHidden: z.boolean().optional().describe('Hide metadata from non-members'),
      isOpen: z.boolean().optional().describe('False adds the closed tag; true omits it'),
      supportedKinds: z.array(z.number().int().min(0).max(65_535)).optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async args => {
    const result = await handleGroupCreate(deps.ctx, deps.pool, args)
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('group-update', {
    description: 'Update NIP-29 group metadata with kind 9002 at exactly one host relay.',
    inputSchema: {
      relay: relayUrl.describe('Relay hosting this version of the group'),
      groupId: z.string().describe('Group identifier'),
      name: z.string().optional().describe('New group display name'),
      about: z.string().optional().describe('New group description'),
      picture: z.string().optional().describe('New group picture URL'),
      banner: z.string().optional(),
      isPrivate: z.boolean().optional(),
      isRestricted: z.boolean().optional(),
      isHidden: z.boolean().optional(),
      isOpen: z.boolean().optional().describe('False adds the closed tag; true omits it'),
      supportedKinds: z.array(z.number().int().min(0).max(65_535)).optional(),
      parent: z.string().optional().describe('Optional subgroup parent ID'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async args => {
    const result = await handleGroupUpdate(deps.ctx, deps.pool, args)
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('group-add-user', {
    description: 'Add/update a member with kind 9000 and optional relay-defined role labels.',
    inputSchema: {
      relay: relayUrl,
      groupId: z.string().describe('Group identifier'),
      pubkeyHex: hexId.describe('Member public key in hex'),
      roles: z.array(z.string()).optional().describe('Role labels advertised by group-roles'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async ({ relay, groupId, pubkeyHex, roles }) => {
    const result = await handleGroupAddUser(deps.ctx, deps.pool, { relay, groupId, pubkeyHex, roles })
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('group-remove-user', {
    description: 'Remove a user from a NIP-29 group (kind 9001 admin event).',
    inputSchema: {
      relay: relayUrl,
      groupId: z.string().describe('Group identifier'),
      pubkeyHex: hexId.describe('Member public key in hex'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, async ({ relay, groupId, pubkeyHex }) => {
    const result = await handleGroupRemoveUser(deps.ctx, deps.pool, { relay, groupId, pubkeyHex })
    return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
  })

  server.registerTool('group-invite-create', {
    description: 'Create a NIP-29 invite with kind 9009. Returns the code that a user supplies to group-join.',
    inputSchema: {
      relay: relayUrl,
      groupId: z.string().describe('Group identifier'),
      code: z.string().optional().describe('Invite code (Bray generates a random code if omitted)'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async args => toolResponse(await handleGroupCreateInvite(deps.ctx, deps.pool, args), 'json'))

  server.registerTool('group-join', {
    description: 'Send a kind 9021 join request, optionally using a kind 9009 invite code.',
    inputSchema: { relay: relayUrl, groupId: z.string(), code: z.string().optional() },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async args => toolResponse(await handleGroupJoin(deps.ctx, deps.pool, args), 'json'))

  server.registerTool('group-leave', {
    description: 'Leave a NIP-29 group with kind 9022.',
    inputSchema: { relay: relayUrl, groupId: z.string() },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, async args => toolResponse(await handleGroupLeave(deps.ctx, deps.pool, args), 'json'))

  server.registerTool('group-delete-event', {
    description: 'Administratively delete one event from a NIP-29 group with kind 9005. Requires confirm: true.',
    inputSchema: { relay: relayUrl, groupId: z.string(), eventId: hexId, confirm: z.literal(true) },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, async args => toolResponse(await handleGroupDeleteEvent(deps.ctx, deps.pool, args), 'json'))

  server.registerTool('group-delete', {
    description: 'Delete an entire NIP-29 group with kind 9008. confirmGroupId must exactly repeat groupId.',
    inputSchema: { relay: relayUrl, groupId: z.string(), confirmGroupId: z.string() },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, async args => toolResponse(await handleGroupDelete(deps.ctx, deps.pool, args), 'json'))

  server.registerTool('group-forum-topics', {
    description: 'List verified kind 11 forum topics from one NIP-29 group relay.',
    inputSchema: { relay: relayUrl, groupId: z.string(), limit: z.number().int().min(1).max(200).default(50) },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async args => toolResponse(await handleGroupForumTopics(deps.pool, args), 'json'))

  server.registerTool('group-forum-topic-create', {
    description: 'Publish a kind 11 forum topic with the required group h tag.',
    inputSchema: { relay: relayUrl, groupId: z.string(), title: z.string(), content: z.string() },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async args => toolResponse(await handleGroupForumTopicCreate(deps.ctx, deps.pool, args), 'json'))

  server.registerTool('group-forum-comments', {
    description: 'List verified NIP-22 kind 1111 comments scoped to a group forum topic.',
    inputSchema: { relay: relayUrl, groupId: z.string(), topicId: hexId, limit: z.number().int().min(1).max(500).default(100) },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async args => toolResponse(await handleGroupForumComments(deps.pool, args), 'json'))

  server.registerTool('group-forum-comment', {
    description: 'Publish a schema-safe NIP-22 comment or reply under a kind 11 group topic.',
    inputSchema: { relay: relayUrl, groupId: z.string(), topicId: hexId, parentId: hexId.optional(), content: z.string() },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async args => toolResponse(await handleGroupForumComment(deps.ctx, deps.pool, args), 'json'))

  // --- NIP-23 Long-form Articles ---

  server.registerTool('article-publish', {
    description: 'Publish a long-form article (NIP-23, kind 30023). Creates a replaceable event with title, markdown content, and optional metadata. The slug (d-tag) defaults to a slugified version of the title.',
    inputSchema: {
      title: z.string().describe('Article title'),
      content: z.string().describe('Article body in Markdown'),
      summary: z.string().optional().describe('Short summary / abstract'),
      image: z.string().optional().describe('Header image URL'),
      published_at: z.string().optional().describe('Publication date as ISO string (defaults to now)'),
      hashtags: z.array(z.string()).optional().describe('Hashtag labels (without #)'),
      slug: z.string().optional().describe('URL-safe identifier (d-tag) — defaults to slugified title'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ title, content, summary, image, published_at, hashtags, slug }) => {
    const result = await handleArticlePublish(deps.ctx, deps.pool, {
      title, content, summary, image, published_at, hashtags, slug,
    })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        id: result.event.id,
        pubkey: result.event.pubkey,
        slug: result.event.tags.find(t => t[0] === 'd')?.[1],
        publish: result.publish,
      }, null, 2) }],
    }
  })

  server.registerTool('article-read', {
    description: 'Read long-form article(s) (NIP-23, kind 30023) by author. Optionally fetch a specific article by slug. Accepts any identifier: name, NIP-05, npub, or hex pubkey.',
    inputSchema: {
      author: z.string().describe('Author — name, NIP-05, npub, or hex pubkey'),
      slug: z.string().optional().describe('Article slug (d-tag) — omit to fetch all articles by author'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ author, slug, output }) => {
    const resolved = await resolveRecipient(author)
    const articles = await handleArticleRead(deps.pool, deps.ctx.activeNpub, {
      author: resolved.pubkeyHex, slug,
    })
    return toolResponse(articles, output, fmt.formatArticle)
  })

  server.registerTool('article-list', {
    description: 'List long-form article metadata (NIP-23, kind 30023) by author — titles, slugs, summaries, and dates without full content. Accepts any identifier: name, NIP-05, npub, or hex pubkey.',
    inputSchema: {
      author: z.string().describe('Author — name, NIP-05, npub, or hex pubkey'),
      limit: z.number().int().min(1).max(100).default(20).describe('Max articles to return'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ author, limit, output }) => {
    const resolved = await resolveRecipient(author)
    const articles = await handleArticleList(deps.pool, deps.ctx.activeNpub, {
      author: resolved.pubkeyHex, limit,
    })
    return toolResponse(articles, output, fmt.formatArticleList)
  })

  // --- NIP-50 Search ---

  server.registerTool('search-notes', {
    description: 'Full-text search for notes (kind 1) using NIP-50. Requires relay support for NIP-50 — if results are empty, try relay-info to check NIP support. Optionally specify relays known to support NIP-50.',
    inputSchema: {
      query: z.string().describe('Search query string'),
      limit: z.number().int().min(1).max(200).default(50).describe('Max results to return'),
      since: z.number().optional().describe('Unix timestamp — only notes after this time'),
      relays: z.array(z.string()).optional().describe('Explicit relay URLs to search (use relays known to support NIP-50)'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ query, limit, since, relays, output }) => {
    const results = await handleSearchNotes(deps.pool, deps.ctx.activeNpub, { query, limit, since, relays })
    return toolResponse(results, output, fmt.formatSearchResults)
  })

  server.registerTool('search-profiles', {
    description: 'Search for Nostr profiles (kind 0) by keyword using NIP-50. Requires relay support for NIP-50 — if results are empty, try relay-info to check NIP support.',
    inputSchema: {
      query: z.string().describe('Search query (name, about, NIP-05, etc.)'),
      limit: z.number().int().min(1).max(100).default(20).describe('Max profiles to return'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ query, limit, output }) => {
    const results = await handleSearchProfiles(deps.pool, deps.ctx.activeNpub, { query, limit })
    return toolResponse(results, output, fmt.formatProfileSearchResults)
  })

  server.registerTool('hashtag-feed', {
    description: 'Fetch notes (kind 1) with a specific hashtag. Uses standard tag filtering — works on all relays, no NIP-50 required.',
    inputSchema: {
      hashtag: z.string().describe('Hashtag to search for (without the #)'),
      limit: z.number().int().min(1).max(200).default(50).describe('Max notes to return'),
      since: z.number().optional().describe('Unix timestamp — only notes after this time'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ hashtag, limit, since, output }) => {
    const results = await handleHashtagFeed(deps.pool, deps.ctx.activeNpub, { hashtag, limit, since })
    return toolResponse(results, output, fmt.formatSearchResults)
  })

  // --- NIP-52 Calendar Events ---

  server.registerTool('calendar-create', {
    description: 'Create a calendar event (NIP-52). Auto-detects date-based (kind 31922, YYYY-MM-DD) vs time-based (kind 31923, ISO datetime). Returns the signed event and publish result.',
    inputSchema: {
      title: z.string().describe('Event title'),
      content: z.string().describe('Event description'),
      start: z.string().describe('Start — YYYY-MM-DD for date-based, ISO datetime for time-based (auto-detected)'),
      end: z.string().optional().describe('End — same format as start'),
      location: z.string().optional().describe('Location name or address'),
      geohash: z.string().optional().describe('Geohash for the location'),
      participants: z.array(z.string()).optional().describe('Participant identifiers — name, NIP-05, npub, or hex pubkey'),
      hashtags: z.array(z.string()).optional().describe('Hashtag labels (without #)'),
      image: z.string().optional().describe('Event image URL'),
      slug: z.string().optional().describe('URL-safe identifier (d-tag) — defaults to slugified title'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ title, content, start, end, location, geohash, participants, hashtags, image, slug }) => {
    // Resolve participant identifiers to hex pubkeys
    let resolvedParticipants: string[] | undefined
    if (participants && participants.length > 0) {
      const resolved = await resolveRecipients(participants)
      resolvedParticipants = resolved.map(r => r.pubkeyHex)
    }

    const result = await handleCalendarCreate(deps.ctx, deps.pool, {
      title, content, start, end, location, geohash,
      participants: resolvedParticipants, hashtags, image, slug,
    })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        id: result.event.id,
        pubkey: result.event.pubkey,
        kind: result.event.kind,
        slug: result.event.tags.find(t => t[0] === 'd')?.[1],
        publish: result.publish,
      }, null, 2) }],
    }
  })

  server.registerTool('calendar-read', {
    description: 'Fetch calendar events (NIP-52, kinds 31922 + 31923) by author and/or date range. Accepts any identifier for author: name, NIP-05, npub, or hex pubkey.',
    inputSchema: {
      author: z.string().optional().describe('Author — name, NIP-05, npub, or hex pubkey'),
      since: z.string().optional().describe('Only events starting after this date (ISO datetime or YYYY-MM-DD)'),
      until: z.string().optional().describe('Only events starting before this date (ISO datetime or YYYY-MM-DD)'),
      limit: z.number().int().min(1).max(200).default(50).describe('Max events to return'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ author, since, until, limit, output }) => {
    let authorHex: string | undefined
    if (author) {
      const resolved = await resolveRecipient(author)
      authorHex = resolved.pubkeyHex
    }
    const events = await handleCalendarRead(deps.pool, deps.ctx.activeNpub, {
      author: authorHex, since, until, limit,
    })
    return toolResponse(events, output, fmt.formatCalendarEvents)
  })

  server.registerTool('calendar-rsvp', {
    description: 'RSVP to a calendar event (NIP-52, kind 31925). Pass the event coordinate (kind:pubkey:d-tag format) and your status.',
    inputSchema: {
      eventCoordinate: z.string().describe('Event coordinate — kind:pubkey:d-tag format (e.g. 31923:abc123:my-event)'),
      status: z.enum(['accepted', 'declined', 'tentative']).describe('RSVP status'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ eventCoordinate, status }) => {
    const result = await handleCalendarRsvp(deps.ctx, deps.pool, { eventCoordinate, status })
    return {
      content: [{ type: 'text' as const, text: fmt.formatRsvp(result) }],
    }
  })

  // --- NIP-58 Badges ---

  server.registerTool('badge-create', {
    description: 'Define a new badge (NIP-58, kind 30009). Creates a replaceable badge definition with name, description, and optional image.',
    inputSchema: {
      slug: z.string().describe('Badge identifier (d-tag)'),
      name: z.string().describe('Human-readable badge name'),
      description: z.string().describe('What the badge represents'),
      image: z.string().optional().describe('Badge image URL'),
      thumb: z.string().optional().describe('Badge thumbnail URL'),
      output: z.enum(['json', 'human']).default('json').describe('Response format'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ slug, name, description, image, thumb, output }) => {
    const result = await handleBadgeCreate(deps.ctx, deps.pool, { slug, name, description, image, thumb })
    return toolResponse(result, output, fmt.formatPublish)
  })

  server.registerTool('badge-award', {
    description: 'Award a badge to one or more recipients (NIP-58, kind 8). The badge must be defined first via badge-create.',
    inputSchema: {
      badge_slug: z.string().describe('Badge identifier (d-tag from badge-create)'),
      recipients: z.array(z.string()).describe('Recipients — names, NIP-05, npubs, or hex pubkeys'),
      output: z.enum(['json', 'human']).default('json').describe('Response format'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ badge_slug, recipients, output }) => {
    const resolved = await resolveRecipients(recipients)
    const result = await handleBadgeAward(deps.ctx, deps.pool, {
      badgeSlug: badge_slug,
      recipients: resolved.map(r => r.pubkeyHex),
    })
    return toolResponse(result, output, fmt.formatPublish)
  })

  server.registerTool('badge-accept', {
    description: 'Accept a badge and add it to your profile badges (NIP-58, kind 30008). Updates your profile badge list preserving existing badges.',
    inputSchema: {
      badge_coord: z.string().describe('Badge definition coordinate (e.g. "30009:pubkey:slug")'),
      award_event_id: z.string().describe('Event ID of the badge award (kind 8)'),
      output: z.enum(['json', 'human']).default('json').describe('Response format'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ badge_coord, award_event_id, output }) => {
    const result = await handleBadgeAccept(deps.ctx, deps.pool, {
      badgeDefinitionCoord: badge_coord,
      awardEventId: award_event_id,
    })
    if ('unreadable' in result) {
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] }
    }
    return toolResponse(result, output, fmt.formatPublish)
  })

  server.registerTool('badge-list', {
    description: 'List badges defined by an author or displayed on a profile (NIP-58). Mode "defined" shows badge definitions, "profile" shows accepted badges.',
    inputSchema: {
      pubkey: z.string().describe('Identity — name, NIP-05, npub, or hex pubkey'),
      mode: z.enum(['defined', 'profile']).describe('"defined" for badges created by this person, "profile" for badges they display'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ pubkey, mode, output }) => {
    const resolved = await resolveRecipient(pubkey)
    const result = await handleBadgeList(deps.pool, deps.ctx.activeNpub, { pubkey: resolved.pubkeyHex, mode })
    return toolResponse(result, output, fmt.formatBadges)
  })

  // --- NIP-72 Communities ---

  server.registerTool('community-create', {
    description: 'Create a moderated community (NIP-72, kind 34550). Communities are open and approval-based, different from NIP-29 closed groups.',
    inputSchema: {
      name: z.string().describe('Community name (d-tag identifier)'),
      description: z.string().describe('Community description'),
      image: z.string().optional().describe('Community image URL'),
      rules: z.string().optional().describe('Community rules'),
      moderators: z.array(z.string()).optional().describe('Moderator identities — names, NIP-05, npubs, or hex pubkeys'),
      output: z.enum(['json', 'human']).default('json').describe('Response format'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ name, description, image, rules, moderators, output }) => {
    const resolvedMods = moderators ? await resolveRecipients(moderators) : []
    const result = await handleCommunityCreate(deps.ctx, deps.pool, {
      name, description, image, rules,
      moderators: resolvedMods.map(r => r.pubkeyHex),
    })
    return toolResponse(result, output, fmt.formatPublish)
  })

  server.registerTool('community-feed', {
    description: 'Read approved posts in a community (NIP-72). Fetches kind 4550 approved posts and unwraps the original content.',
    inputSchema: {
      community: z.string().describe('Community coordinate (e.g. "34550:pubkey:name" or naddr)'),
      limit: z.number().int().min(1).max(200).default(50).describe('Max posts to return'),
      since: z.number().optional().describe('Unix timestamp — only posts after this time'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ community, limit, since, output }) => {
    const result = await handleCommunityFeed(deps.pool, deps.ctx.activeNpub, { community, limit, since })
    return toolResponse(result, output, fmt.formatCommunityFeed)
  })

  server.registerTool('community-post', {
    description: 'Post to a community (NIP-72). Creates a kind 1 note with an a-tag pointing to the community. A moderator must approve it before it appears in the feed.',
    inputSchema: {
      community: z.string().describe('Community coordinate (e.g. "34550:pubkey:name" or naddr)'),
      content: z.string().describe('Post content'),
      output: z.enum(['json', 'human']).default('json').describe('Response format'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ community, content, output }) => {
    const result = await handleCommunityPost(deps.ctx, deps.pool, { community, content })
    return toolResponse(result, output, fmt.formatPublish)
  })

  server.registerTool('community-approve', {
    description: 'Approve a post in a community you moderate (NIP-72, kind 4550). Wraps the original event for inclusion in the community feed.',
    inputSchema: {
      community: z.string().describe('Community coordinate'),
      event_id: z.string().describe('Event ID of the post to approve'),
      event_pubkey: z.string().describe('Author of the post — name, NIP-05, npub, or hex pubkey'),
      output: z.enum(['json', 'human']).default('json').describe('Response format'),
    },
    annotations: { readOnlyHint: false },
  }, async ({ community, event_id, event_pubkey, output }) => {
    const resolved = await resolveRecipient(event_pubkey)
    const result = await handleCommunityApprove(deps.ctx, deps.pool, {
      community, eventId: event_id, eventPubkey: resolved.pubkeyHex,
    })
    return toolResponse(result, output, fmt.formatPublish)
  })

  server.registerTool('community-list', {
    description: 'Discover communities on Nostr (NIP-72). Fetches kind 34550 community definitions.',
    inputSchema: {
      limit: z.number().int().min(1).max(100).default(20).describe('Max communities to return'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ limit, output }) => {
    const result = await handleCommunityList(deps.pool, deps.ctx.activeNpub, { limit })
    return toolResponse(result, output, fmt.formatCommunities)
  })

  // --- NIP-54 Wiki ---

  server.registerTool('wiki-publish', {
    description: 'Publish or update a wiki article (NIP-54, kind 30818). Creates a replaceable event keyed by topic (d-tag). Content convention is Asciidoc but Markdown is widely accepted. Articles are collaborative — anyone can publish a revision for the same topic.',
    inputSchema: {
      topic: z.string().describe('Article topic / slug (d-tag) — lowercase, hyphens instead of spaces'),
      title: z.string().describe('Human-readable article title'),
      content: z.string().describe('Article body (Asciidoc or Markdown)'),
      summary: z.string().optional().describe('Short summary of the article'),
      hashtags: z.array(z.string()).optional().describe('Topic hashtags (without #)'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ topic, title, content, summary, hashtags }) => {
    const result = await handleWikiPublish(deps.ctx, deps.pool, {
      topic, title, content, summary, hashtags,
    })
    return {
      content: [{ type: 'text' as const, text: JSON.stringify({
        id: result.event.id,
        pubkey: result.event.pubkey,
        topic: result.event.tags.find(t => t[0] === 'd')?.[1],
        publish: result.publish,
      }, null, 2) }],
    }
  })

  server.registerTool('wiki-read', {
    description: 'Read wiki article(s) by topic (NIP-54, kind 30818). Without an author, returns versions from multiple authors sorted by recency — readers pick the version from the author they trust most. Accepts any identifier for author: name, NIP-05, npub, or hex pubkey.',
    inputSchema: {
      topic: z.string().describe('Article topic / slug (d-tag)'),
      author: z.string().optional().describe('Author — name, NIP-05, npub, or hex pubkey (omit to see all authors)'),
      limit: z.number().int().min(1).max(100).default(10).describe('Max articles to return (when no author specified)'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ topic, author, limit, output }) => {
    let authorHex: string | undefined
    if (author) {
      const resolved = await resolveRecipient(author)
      authorHex = resolved.pubkeyHex
    }
    const articles = await handleWikiRead(deps.pool, deps.ctx.activeNpub, {
      topic, author: authorHex, limit,
    })
    return toolResponse(articles, output, fmt.formatWikiArticles)
  })

  server.registerTool('wiki-list', {
    description: 'List wiki topics (NIP-54, kind 30818). Returns unique topics with latest title, summary, and author. Optionally filter by author. Accepts any identifier: name, NIP-05, npub, or hex pubkey.',
    inputSchema: {
      author: z.string().optional().describe('Author — name, NIP-05, npub, or hex pubkey (omit to list all topics)'),
      limit: z.number().int().min(1).max(200).default(50).describe('Max topics to return'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ author, limit, output }) => {
    let authorHex: string | undefined
    if (author) {
      const resolved = await resolveRecipient(author)
      authorHex = resolved.pubkeyHex
    }
    const topics = await handleWikiList(deps.pool, deps.ctx.activeNpub, {
      author: authorHex, limit,
    })
    return toolResponse(topics, output, fmt.formatWikiList)
  })

  // --- Scheduled posting ---

  server.registerTool('post-schedule', {
    description: 'Schedule a Nostr event for future publication. Signs the event now and queues it on disk. Use nostr-bray publish-scheduled (via cron) to publish when due.',
    inputSchema: {
      content: z.string().describe('Event content (note text, article body, etc.)'),
      scheduled_at: z.string().describe('When to publish -- ISO datetime (e.g. "2026-04-01T14:00:00Z") or Unix timestamp'),
      kind: z.number().int().optional().default(1).describe('Event kind (1 for note, 30023 for article, etc.)'),
      tags: z.array(z.array(z.string())).optional().describe('Additional tags (e.g. [["t", "bitcoin"], ["d", "my-article"]])'),
      validationMode: eventValidationModeSchema.describe('Semantic validation policy before signing (default: strict-known)'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  }, async ({ content, scheduled_at, kind, tags, validationMode, output }) => {
    try {
      const result = await handlePostSchedule(deps.ctx, {
        content,
        scheduledAt: scheduled_at,
        kind,
        tags,
        validationMode,
        relays: deps.pool.getRelays(deps.ctx.activeNpub).write,
      })
      return toolResponse(result, output, fmt.formatScheduleResult)
    } catch (error) {
      return eventValidationErrorResponse(error)
    }
  })

  server.registerTool('post-queue-list', {
    description: 'List all scheduled posts waiting to be published.',
    inputSchema: {
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ output }) => {
    const entries = handlePostQueueList()
    return toolResponse(entries, output, fmt.formatScheduledQueue)
  })

  // --- Arbitrary event publishing ---

  server.registerTool('publish-event', {
    description: 'Validate, sign and publish a Nostr event with any kind, content and tags. Known kinds are checked against Bray\'s pinned Registry of Kinds before signing; unknown kinds are allowed with a warning.',
    inputSchema: {
      kind: z.number().int().min(0).describe('Event kind number'),
      content: z.string().describe('Event content'),
      tags: z.array(z.array(z.string())).optional().describe('Event tags as [[key, value, ...], ...]'),
      validationMode: eventValidationModeSchema.describe('strict-known rejects malformed known kinds; off is an explicit escape hatch'),
      pow: z.number().int().min(1).max(MAX_POW_DIFFICULTY).optional()
        .describe(`NIP-13 proof-of-work difficulty in leading zero bits (1-${MAX_POW_DIFFICULTY}). Some relays require a minimum. Cost doubles per bit: 20 is roughly a second, 30 is roughly ten minutes.`),
      pow_timeout_ms: z.number().int().min(1000).max(300_000).optional()
        .describe('Wall-clock budget for mining, in milliseconds (default 30000). Mining aborts with an error rather than running forever.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ kind, content, tags, validationMode, pow, pow_timeout_ms }) => {
    try {
      const result = await handlePublishEvent(deps.ctx, deps.pool, {
        kind, content, tags, validationMode, pow, powTimeoutMs: pow_timeout_ms,
      })
      return {
        content: [{ type: 'text' as const, text: JSON.stringify({
          id: result.event.id,
          pubkey: result.event.pubkey,
          kind: result.event.kind,
          tags: result.event.tags,
          validation: result.validation,
          publish: result.publish,
          ...(result.pow ? { pow: result.pow } : {}),
        }, null, 2) }],
      }
    } catch (error) {
      return eventValidationErrorResponse(error)
    }
  })

  server.registerTool('post-queue-cancel', {
    description: 'Cancel a scheduled post by event ID. Removes it from the queue.',
    inputSchema: {
      event_id: z.string().describe('Event ID to cancel (from post-queue-list)'),
      output: z.enum(['json', 'human']).default('human').describe('Response format'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ event_id, output }) => {
    const result = handlePostQueueCancel(event_id)
    return toolResponse(result, output, (r: any) => `Cancelled ${r.eventId.slice(0, 12)}...`)
  })

}
