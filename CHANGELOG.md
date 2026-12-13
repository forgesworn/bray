# Changelog

## 3.16.1 (2026-12-13)

### Bug Fixes

- validate share thresholds in file and workflow recovery



## 3.16.0 (2026-12-13)

### Features

- check two-word calls with a known contact's public key (#192)



## 3.15.8 (2026-12-11)

### Bug Fixes

- never rewrite a list that could not be read (#191)



## 3.15.7 (2026-12-05)

### Bug Fixes

- resolve and report NIP-05 recipients consistently



## 3.15.6 (2026-12-04)

### Bug Fixes

- follow no redirect on the NIP-05 document fetch (#187)



## 3.15.5 (2026-12-04)

### Bug Fixes

- read relay and fetched URLs back before using them (#186)



## 3.15.4 (2026-11-29)

### Bug Fixes

- bump nostr-veil to ^0.43.0 (#181) (deps)



## 3.15.3 (2026-11-28)

### Bug Fixes

- bump nostr-veil to ^0.41.0 (#180) (deps)



## 3.15.2 (2026-11-28)

### Bug Fixes

- bump nostr-veil to ^0.40.4 (#179) (deps)



## 3.15.1 (2026-11-23)

### Bug Fixes

- take verify-person ring endorsements from kind 30382 proofs



## 3.15.0 (2026-11-15)

### Features

- add owner wrapped-account recovery (#173)



## 3.14.4 (2026-11-14)

### Bug Fixes

- survive a relay that closes while an AUTH is being signed (#172)



## 3.14.3 (2026-11-14)

### Bug Fixes

- keep the bunker daemon alive across relay drops, and give relay-auth time for a remote signer (#171)



## 3.14.2 (2026-11-13)

### Bug Fixes

- say why a relay or signer refused, instead of "undefined" (#168)



## 3.14.1 (2026-11-12)

### Bug Fixes

- have the wallet service subscribe again when a relay ends its subscription (#166)



## 3.14.0 (2026-11-12)

### Features

- keep each relay connection to one identity, and run relay-auth on the pool's own connection (#165)



## 3.13.0 (2026-11-12)

### Features

- send NIP-45 COUNT through the relay pool, so TOR_PROXY and NIP-42 apply to counts (#164)



## 3.12.2 (2026-11-12)

### Bug Fixes

- list the relays that refuse a relay-query REQ, and keep nostr-tools off 2.26.0 (#163)



## 3.12.1 (2026-11-12)

### Bug Fixes

- guard the bunker's automatic NIP-42 answers, and log undelivered responses (#162)



## 3.12.0 (2026-11-12)

### Features

- report why relays refuse or end a request, and fix eager AUTH crashes and false publish success (#161)



## 3.11.0 (2026-10-30)

### Features

- anchor Veil endorsement scoring to trusted parties (#149)



## 3.10.1 (2026-10-30)

### Bug Fixes

- count each endorser and ring signer once, and keep an unreadable bunker key file (#148)



## 3.10.0 (2026-10-29)

### Features

- bunker authorize targets the local daemon and takes effect while it runs (#147)



## 3.9.0 (2026-10-29)

### Features

- bunker revoke withdraws a client's approval, even from a running daemon (#146)



## 3.8.0 (2026-10-29)

### Features

- bunker daemon requires a one-time connect secret for new clients (#145)



## 3.7.1 (2026-10-29)

### Bug Fixes

- update @hono/node-server to 2.1.5 for GHSA-rmxm-3fg6-px4f (#144)



## 3.7.0 (2026-10-29)

### Features

- pair with a signer app over nostrconnect:// (#142)



## 3.6.1 (2026-10-28)

### Bug Fixes

- pin nostr-tools to 2.24.1 so a slow relay cannot crash bray (#141)



## 3.6.0 (2026-10-28)

### Features

- start read-only when no signer is configured (#139)



## 3.5.4 (2026-10-28)

### Bug Fixes

- sign in to relays that ask (NIP-42) on bunker connections (#134)



## 3.5.3 (2026-10-16)

### Bug Fixes

- correct the published docs against the source (#128) (docs)



## 3.5.2 (2026-09-24)

### Bug Fixes

- match payment rails locally, since relays reject a #pmi filter (marketplace)



## 3.5.1 (2026-09-23)

### Bug Fixes

- register onboard-verified and correct the tool count



## 3.5.0 (2026-09-23)

### Features

- bray-side payment caps, human confirmation and isolated scoped connections (#114)



## 3.4.3 (2026-09-17)

### Bug Fixes

- raise NIP-46 timeouts and classify Heartwood probe denials/timeouts



## 3.4.2 (2026-09-03)

### Bug Fixes

- read the identity npub lazily in VeilScoring so bunker-mode MCP startup does not throw (#98)



## 3.4.1 (2026-09-03)

### Bug Fixes

- read the identity npub lazily in VeilScoring so bunker-mode MCP startup does not throw (#95)



## 3.4.0 (2026-09-03)

### Features

- refuse to sign as a key this process must never be



## 3.3.0 (2026-08-23)

### Features

- count the wallet-service tools in the headline (#93)



## 3.2.2 (2026-08-19)

### Bug Fixes

- swap the Fraunces roman and italic files (site)



## 3.2.1 (2026-08-18)

### Bug Fixes

- stop the site scrolling sideways on a phone



## 3.2.0 (2026-08-18)

### Features

- adopt the family type system and self-host the fonts



## 3.1.0 (2026-08-18)

### Features

- motion on the site, and a reduced-motion block it never had



## 3.0.0 (2026-08-13)

### Breaking Changes

- adopt nwc-kit for wallet payments



## 2.4.0 (2026-08-07)

### Features

- speak the compact signing dialect as well as NIP-46 (#87)

### Bug Fixes

- ship the hono CORS ReDoS fix in a published version (deps)



## 2.3.2 (2026-08-06)

### Bug Fixes

- send the real content type on upload (blossom). Every upload went out as
  application/octet-stream, which a server that sniffs the body rejects: a valid
  PNG returned 400 "Content-Type header does not match the file content".
  Detected from the leading bytes rather than the file name, since the bytes are
  what the server checks
- say which derivation path switch actually chose (cli). A bare name resolves to
  the persona path, so `switch work` and `derive work` are different keys, and
  printing only the npub made that invisible until something had been signed by
  the wrong identity
- pick up hono 4.13.0 for GHSA-8j4g-w8fx-2239, a ReDoS in its CORS middleware.
  The release gate refuses to publish with a runtime advisory, so 2.3.1 and the
  first 2.3.2 attempt could not reach npm



## 2.3.0 (2026-07-28)

### Features

- serve Blossom blob endpoints from the test relay



## 2.2.0 (2026-07-28)

### Features

- NIP-77 --ids-only and --only-missing on req
- nak-style flags and kind names on the event command



## 2.1.0 (2026-07-28)

### Features

- NIP-42 AUTH in the bundled test relay
- gift-wrap and gift-unwrap any event (NIP-59)
- expose the remaining blossom commands on the CLI



## 2.0.0 (2026-07-28)

### Breaking Changes

- require Node 22, test the floor in CI, and take undici 8
- Node 22.19 or newer is now required. Node 20 and 21 are



## 1.42.3 (2026-07-28)

### Bug Fixes

- exit the CLI instead of waiting on relay sockets



## 1.42.2 (2026-07-28)

### Bug Fixes

- resolve @hono/node-server onto 2.x, clearing the advisory that blocked
  publishing of 1.42.0 and 1.42.1


## 1.42.1 (2026-07-28)

### Bug Fixes

- bound bunker connect and make startup non-blocking



## 1.42.0 (2026-07-28)

### Features

- add kind-info lookup over the pinned registry
- mine NIP-13 proof of work before signing
- answer NIP-42 AUTH challenges, off by default
- paginate relay queries past the single-REQ cap

### Bug Fixes

- send NIP-86 spec method names and cover the full management API



## 1.41.0 (2026-07-18)

### Features

- end-holds scale to how much the last screen says



## 1.40.1 (2026-07-18)

### Bug Fixes

- prefer explicit local keys over saved bunker



## 1.40.0 (2026-07-18)

### Features

- add protocol validation, sync, and group foundations



## 1.39.1 (2026-07-18)

### Bug Fixes

- help brought in step with the real CLI



## 1.39.0 (2026-07-18)

### Features

- command atlas pairs every CLI command with its ask
- story recordings compressed to a watchable pace

### Bug Fixes

- shamir copy says the assistant never sees the shares



## 1.38.0 (2026-07-18)

### Features

- terminal one-liners join the tool panels



## 1.37.0 (2026-07-18)

### Features

- try-it-yourself panels replace the solo demo GIFs



## 1.36.0 (2026-07-17)

### Features

- sanitised story recordings for every demo on the site

### Bug Fixes

- await async vault handlers in MCP tool wrappers



## 1.35.1 (2026-07-17)

### Bug Fixes

- mint keys before any configuration exists



## 1.35.0 (2026-07-17)

### Features

- guides with real recordings and a humanised front page



## 1.34.1 (2026-07-12)

### Bug Fixes

- vault config reads follow dominion-protocol kinds (30481)



## 1.34.0 (2026-07-12)

### Features

- send client name metadata on bunker connect (#52)



## 1.33.0 (2026-07-04)

### Features

- bunker --profile <name>, auto-stable connection key, and relay fallback
- add bunker --persona <name> to sign as a derived nsec-tree identity
- route all HTTP fetches through Tor SOCKS proxy when configured
- BIP-327 compliant MuSig2 NonceGen with server-held nonce custody
- wallet subcommands for NIP-47 Nostr Wallet Connect (Phase 4 D)
- Phase 4A trust-aware req variants and trust-rank command
- Phase 4 G — bunker connect/authorize/status subcommands
- Phase 4 F — NIP-29 group admin write ops (create/update/add-user/remove-user/set-roles)
- Phase 4 E+H — output format flags (--jsonl/--csv/--tsv), NIP-65 outbox helpers
- Phase 4 B+C — publish-raw quorum/timeout/report, subscribe streaming
- Items 17-19 — sync pull/push, NIP-86 admin, relay curl
- add nostr-bray/types barrel and @experimental tags on unstable categories
- barrel exports + subpath entry points — Item 9
- add SDK factory (createBray / defaultBray) — Item 8
- normalise CLI verbs to space-separated subcommand style
- add req CLI verb for generic NIP-01 filter queries
- add event CLI verb for arbitrary event construction
- add per-command --relay flag to all publishing commands
- add bunker sign one-shot NIP-46 signing command
- add publish-raw command (sign+broadcast pre-built events)

### Bug Fixes

- update vault + attestation for dominion-protocol 0.1.0 and nostr-attestations API changes
- close security audit deferrals (Batches A, B, C)
- update musig2 2-of-2 flow test for server-held nonce custody
- validate default relays in RelayPool constructor
- add BRAY_ALLOW_PRIVATE_RELAYS opt-in for dev relays
- enforce Blossom upload cap on every input path
- secret zeroisation discipline and .gitignore hardening
- privacy leak in profile-set preview and resolveRecipient errors
- tighten input validation across tool boundaries
- HTTP transport bearer-auth and rate-limit hardening
- harden SSRF validation and relay URL checks



## 0.6.0 (2026-06-22)

### Features

- bunker --profile <name>, auto-stable connection key, and relay fallback
- add bunker --persona <name> to sign as a derived nsec-tree identity
- route all HTTP fetches through Tor SOCKS proxy when configured
- BIP-327 compliant MuSig2 NonceGen with server-held nonce custody
- wallet subcommands for NIP-47 Nostr Wallet Connect (Phase 4 D)
- Phase 4A trust-aware req variants and trust-rank command
- Phase 4 G — bunker connect/authorize/status subcommands
- Phase 4 F — NIP-29 group admin write ops (create/update/add-user/remove-user/set-roles)
- Phase 4 E+H — output format flags (--jsonl/--csv/--tsv), NIP-65 outbox helpers
- Phase 4 B+C — publish-raw quorum/timeout/report, subscribe streaming
- Items 17-19 — sync pull/push, NIP-86 admin, relay curl
- add nostr-bray/types barrel and @experimental tags on unstable categories
- barrel exports + subpath entry points — Item 9
- add SDK factory (createBray / defaultBray) — Item 8
- normalise CLI verbs to space-separated subcommand style
- add req CLI verb for generic NIP-01 filter queries
- add event CLI verb for arbitrary event construction
- add per-command --relay flag to all publishing commands
- add bunker sign one-shot NIP-46 signing command
- add publish-raw command (sign+broadcast pre-built events)

### Bug Fixes

- update vault + attestation for dominion-protocol 0.1.0 and nostr-attestations API changes
- close security audit deferrals (Batches A, B, C)
- update musig2 2-of-2 flow test for server-held nonce custody
- validate default relays in RelayPool constructor
- add BRAY_ALLOW_PRIVATE_RELAYS opt-in for dev relays
- enforce Blossom upload cap on every input path
- secret zeroisation discipline and .gitignore hardening
- privacy leak in profile-set preview and resolveRecipient errors
- tighten input validation across tool boundaries
- HTTP transport bearer-auth and rate-limit hardening
- harden SSRF validation and relay URL checks



## 0.5.0 (2026-06-22)

### Features

- bunker --profile <name>, auto-stable connection key, and relay fallback
- add bunker --persona <name> to sign as a derived nsec-tree identity
- route all HTTP fetches through Tor SOCKS proxy when configured
- BIP-327 compliant MuSig2 NonceGen with server-held nonce custody
- wallet subcommands for NIP-47 Nostr Wallet Connect (Phase 4 D)
- Phase 4A trust-aware req variants and trust-rank command
- Phase 4 G — bunker connect/authorize/status subcommands
- Phase 4 F — NIP-29 group admin write ops (create/update/add-user/remove-user/set-roles)
- Phase 4 E+H — output format flags (--jsonl/--csv/--tsv), NIP-65 outbox helpers
- Phase 4 B+C — publish-raw quorum/timeout/report, subscribe streaming
- Items 17-19 — sync pull/push, NIP-86 admin, relay curl
- add nostr-bray/types barrel and @experimental tags on unstable categories
- barrel exports + subpath entry points — Item 9
- add SDK factory (createBray / defaultBray) — Item 8
- normalise CLI verbs to space-separated subcommand style
- add req CLI verb for generic NIP-01 filter queries
- add event CLI verb for arbitrary event construction
- add per-command --relay flag to all publishing commands
- add bunker sign one-shot NIP-46 signing command
- add publish-raw command (sign+broadcast pre-built events)

### Bug Fixes

- update vault + attestation for dominion-protocol 0.1.0 and nostr-attestations API changes
- close security audit deferrals (Batches A, B, C)
- update musig2 2-of-2 flow test for server-held nonce custody
- validate default relays in RelayPool constructor
- add BRAY_ALLOW_PRIVATE_RELAYS opt-in for dev relays
- enforce Blossom upload cap on every input path
- secret zeroisation discipline and .gitignore hardening
- privacy leak in profile-set preview and resolveRecipient errors
- tighten input validation across tool boundaries
- HTTP transport bearer-auth and rate-limit hardening
- harden SSRF validation and relay URL checks



## 0.4.0 (2026-06-22)

### Features

- add bunker --persona <name> to sign as a derived nsec-tree identity
- route all HTTP fetches through Tor SOCKS proxy when configured
- BIP-327 compliant MuSig2 NonceGen with server-held nonce custody
- wallet subcommands for NIP-47 Nostr Wallet Connect (Phase 4 D)
- Phase 4A trust-aware req variants and trust-rank command
- Phase 4 G — bunker connect/authorize/status subcommands
- Phase 4 F — NIP-29 group admin write ops (create/update/add-user/remove-user/set-roles)
- Phase 4 E+H — output format flags (--jsonl/--csv/--tsv), NIP-65 outbox helpers
- Phase 4 B+C — publish-raw quorum/timeout/report, subscribe streaming
- Items 17-19 — sync pull/push, NIP-86 admin, relay curl
- add nostr-bray/types barrel and @experimental tags on unstable categories
- barrel exports + subpath entry points — Item 9
- add SDK factory (createBray / defaultBray) — Item 8
- normalise CLI verbs to space-separated subcommand style
- add req CLI verb for generic NIP-01 filter queries
- add event CLI verb for arbitrary event construction
- add per-command --relay flag to all publishing commands
- add bunker sign one-shot NIP-46 signing command
- add publish-raw command (sign+broadcast pre-built events)

### Bug Fixes

- update vault + attestation for dominion-protocol 0.1.0 and nostr-attestations API changes
- close security audit deferrals (Batches A, B, C)
- update musig2 2-of-2 flow test for server-held nonce custody
- validate default relays in RelayPool constructor
- add BRAY_ALLOW_PRIVATE_RELAYS opt-in for dev relays
- enforce Blossom upload cap on every input path
- secret zeroisation discipline and .gitignore hardening
- privacy leak in profile-set preview and resolveRecipient errors
- tighten input validation across tool boundaries
- HTTP transport bearer-auth and rate-limit hardening
- harden SSRF validation and relay URL checks



## 0.3.0 (2026-04-17)

### Features

- route all HTTP fetches through Tor SOCKS proxy when configured
- BIP-327 compliant MuSig2 NonceGen with server-held nonce custody
- wallet subcommands for NIP-47 Nostr Wallet Connect (Phase 4 D)
- Phase 4A trust-aware req variants and trust-rank command
- Phase 4 G — bunker connect/authorize/status subcommands
- Phase 4 F — NIP-29 group admin write ops (create/update/add-user/remove-user/set-roles)
- Phase 4 E+H — output format flags (--jsonl/--csv/--tsv), NIP-65 outbox helpers
- Phase 4 B+C — publish-raw quorum/timeout/report, subscribe streaming
- Items 17-19 — sync pull/push, NIP-86 admin, relay curl
- add nostr-bray/types barrel and @experimental tags on unstable categories
- barrel exports + subpath entry points — Item 9
- add SDK factory (createBray / defaultBray) — Item 8
- normalise CLI verbs to space-separated subcommand style
- add req CLI verb for generic NIP-01 filter queries
- add event CLI verb for arbitrary event construction
- add per-command --relay flag to all publishing commands
- add bunker sign one-shot NIP-46 signing command
- add publish-raw command (sign+broadcast pre-built events)

### Bug Fixes

- close security audit deferrals (Batches A, B, C)
- update musig2 2-of-2 flow test for server-held nonce custody
- validate default relays in RelayPool constructor
- add BRAY_ALLOW_PRIVATE_RELAYS opt-in for dev relays
- enforce Blossom upload cap on every input path
- secret zeroisation discipline and .gitignore hardening
- privacy leak in profile-set preview and resolveRecipient errors
- tighten input validation across tool boundaries
- HTTP transport bearer-auth and rate-limit hardening
- harden SSRF validation and relay URL checks



## 0.2.0 (2026-04-16)

### Features

- route all HTTP fetches through Tor SOCKS proxy when configured
- BIP-327 compliant MuSig2 NonceGen with server-held nonce custody
- wallet subcommands for NIP-47 Nostr Wallet Connect (Phase 4 D)
- Phase 4A trust-aware req variants and trust-rank command
- Phase 4 G — bunker connect/authorize/status subcommands
- Phase 4 F — NIP-29 group admin write ops (create/update/add-user/remove-user/set-roles)
- Phase 4 E+H — output format flags (--jsonl/--csv/--tsv), NIP-65 outbox helpers
- Phase 4 B+C — publish-raw quorum/timeout/report, subscribe streaming
- Items 17-19 — sync pull/push, NIP-86 admin, relay curl
- add nostr-bray/types barrel and @experimental tags on unstable categories
- barrel exports + subpath entry points — Item 9
- add SDK factory (createBray / defaultBray) — Item 8
- normalise CLI verbs to space-separated subcommand style
- add req CLI verb for generic NIP-01 filter queries
- add event CLI verb for arbitrary event construction
- add per-command --relay flag to all publishing commands
- add bunker sign one-shot NIP-46 signing command
- add publish-raw command (sign+broadcast pre-built events)

### Bug Fixes

- update musig2 2-of-2 flow test for server-held nonce custody
- validate default relays in RelayPool constructor
- add BRAY_ALLOW_PRIVATE_RELAYS opt-in for dev relays
- enforce Blossom upload cap on every input path
- secret zeroisation discipline and .gitignore hardening
- privacy leak in profile-set preview and resolveRecipient errors
- tighten input validation across tool boundaries
- HTTP transport bearer-auth and rate-limit hardening
- harden SSRF validation and relay URL checks



## [0.1.0] — 2026-04-14

First public release. Covers CLI parity with nak, the SDK surface, and trust-aware extensions.

### New CLI commands

| Command | Description |
|---------|-------------|
| `publish-raw` | Sign and broadcast a pre-built event from stdin (NIP-01) |
| `bunker sign` | One-shot NIP-46 signing without storing a bunker session |
| `bunker connect` | Start a persistent bunker session |
| `bunker authorize` | Approve a pending NIP-46 authorisation request |
| `bunker status` | Show active bunker session |
| `event` | Construct and publish an arbitrary Nostr event |
| `req` | Generic NIP-01 filter query |
| `subscribe` | Long-running subscription with streamed output |
| `trust-rank` | Compute and display WoT trust rank for a pubkey |
| `wallet connect` | Register a NIP-47 NWC connection URI |
| `wallet disconnect` | Remove a stored NWC connection |
| `wallet status` | Show active wallet connection |
| `wallet pay` | Pay a Lightning invoice via NWC |
| `wallet balance` | Query wallet balance |
| `wallet history` | List recent payment history |
| `outbox-relays` | Fetch NIP-65 outbox relay list for a pubkey |
| `outbox-publish` | Publish to a pubkey's outbox relays |
| `sync-pull` | Pull events from a relay into local storage |
| `sync-push` | Push locally-held events to a relay |
| `relay-curl` | Raw relay WebSocket probe |
| `admin-*` | NIP-86 relay admin commands (allow/ban pubkey, kind, IP) |
| `group-create` | NIP-29 group creation |
| `group-update` | NIP-29 group metadata update |
| `group-add-user` | Add user to NIP-29 group |
| `group-remove-user` | Remove user from NIP-29 group |
| `group-set-roles` | Set roles on a NIP-29 group member |
| `musig2-key` | MuSig2 BIP-327 key aggregation |
| `musig2-nonce` | MuSig2 nonce generation |
| `musig2-partial-sign` | MuSig2 partial signature |
| `musig2-aggregate` | MuSig2 signature aggregation |

### New flags

- `--relay <url>` — per-command relay override on all publishing commands
- `--min-trust <score>` — filter `req` results by minimum trust score
- `--report` — print per-relay outcome after `publish-raw`
- `--timeout <ms>` — relay timeout for `publish-raw`
- `--quorum <n>` — require `n` relay confirmations for `publish-raw`
- `--jsonl` / `--csv` / `--tsv` — output format on every command

### CLI changes

**Verb style**: compound verbs now use space-separated subcommand style everywhere. Pass the noun and subverb as separate arguments — `bray key encrypt` rather than `bray key-encrypt`. Both forms are accepted; the space form is canonical.

**Migration table** for callers that previously passed a hyphenated single argument:

| Old (single hyphenated arg) | New (space-separated) |
|-----------------------------|----------------------|
| `key-encrypt` | `key encrypt` |
| `key-decrypt` | `key decrypt` |
| `dm-read` | `dm read` |
| `proof-publish` | `proof publish` |
| `profile-set` | `profile set` |
| `encode-npub` | `encode npub` |
| `encode-note` | `encode note` |
| `encode-nprofile` | `encode nprofile` |
| `encode-nevent` | `encode nevent` |
| `encode-nsec` | `encode nsec` |
| `trust-read` | `trust read` |
| `trust-verify` | `trust verify` |
| `trust-revoke` | `trust revoke` |
| `trust-request` | `trust request` |
| `nip-publish` | `nip publish` |
| `nip-read` | `nip read` |
| `relay-set` | `relay set` |
| `ring-prove` | `ring prove` |
| `ring-verify` | `ring verify` |

**`cli.ts` split**: the monolithic 947-line `src/cli.ts` has been split into per-category modules under `src/cli/commands/`. No user-visible change.

### SDK (new in 0.1.0)

`nostr-bray` now exports a full SDK surface. Import patterns:

```ts
// Full factory
import { createBray, defaultBray } from 'nostr-bray'
const bray = await defaultBray()
const result = await bray.identity.whoami()

// Category subpath (tree-shakeable)
import { whoami } from 'nostr-bray/identity'
import { dmRead } from 'nostr-bray/social'

// Types only
import type { BrayConfig, IdentityResult } from 'nostr-bray/types'
```

Subpath exports: `nostr-bray/identity`, `nostr-bray/social`, `nostr-bray/trust`,
`nostr-bray/relay`, `nostr-bray/zap`, `nostr-bray/vault`, `nostr-bray/dispatch`,
`nostr-bray/signet`, `nostr-bray/moderation`, `nostr-bray/privacy`,
`nostr-bray/marketplace`, `nostr-bray/workflow`, `nostr-bray/types`.

Package is marked `"sideEffects": false` for bundler tree-shaking.

Categories marked `@experimental` in TSDoc may change shape in 0.1.x patches.

### `loadConfig` bunker-URI fallback

`loadConfig()` now accepts a `NOSTR_BUNKER_URI` environment variable as a
fallback when no `NOSTR_SECRET_KEY` is present. The CLI picks this up
automatically; SDK callers can pass `{ bunkerUri }` to `createBray()`.
