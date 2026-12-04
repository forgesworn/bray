/**
 * Whether the URL parser reads a URL back as it writes it.
 *
 * Some URL parsers write a host holding characters outside ASCII in a form
 * they then refuse to read. bray refuses a relay or public URL whose host does
 * not read back. Reading the URL's `href` back is the check: it fails with a
 * `TypeError`, where a parser that reads back every host it writes gives the
 * same URL again.
 */

/**
 * What the URL parser makes of the URL as it writes it: none where it reads
 * it back with the same host, or the error it gives, a `TypeError` where it
 * reads it back with another host.
 */
export function readBackError(url: URL): unknown {
  try {
    return new URL(url.href).hostname === url.hostname ? undefined : new TypeError('Invalid URL')
  } catch (error) {
    return error
  }
}

/**
 * Whether the URL given as text has a host the URL parser reads back as it
 * writes it. A URL that does not parse is left to the checks that read it:
 * the parser writes no host for it.
 */
export function hostReadsBack(text: string): boolean {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return true
  }
  return readBackError(url) === undefined
}

/**
 * Whether the relay URL given has a host the URL parser reads back as it
 * writes it, read as a relay pool reads one: a relay written without a scheme
 * is read as a wss:// URL.
 */
export function relayHostReadsBack(relay: string): boolean {
  return hostReadsBack(relay.includes('://') ? relay : `wss://${relay}`)
}

/**
 * The first relay a URI names in its `relay` parameters, as a bunker:// or a
 * nostr+walletconnect:// URI names them, whose host the URL parser cannot
 * read back, or none. A URI that does not parse is left to the checks that
 * read it.
 */
export function unreadableRelayParameter(uri: string): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(uri)
  } catch {
    return undefined
  }
  return parsed.searchParams.getAll('relay').find(relay => !hostReadsBack(relay))
}

/**
 * URLs whose host a parser with that fault writes in a form it cannot read
 * back. One is written in ASCII alone, with percent escapes, and one in
 * full-width letters, which the parser maps to the same label, so a URL class
 * that refuses the plainer forms does not hide the parser behind it. The
 * decision asks this list, which nothing outside the module can reach.
 */
const PROBES: readonly string[] = Object.freeze([
  'https://üxn--.example/',
  'https://간xn--/',
  'https://Қxn---XN--Ƌ/',
  'https://zPⅆￎ.วxn--/',
  'https://kva.※xn--ⒻʒX.com/',
  'https://%C3%BCxn--.example/',
  'https://üｘｎ－－.example/',
])

/** The probe URLs, as a frozen copy: changing it cannot change the decision */
export const READ_BACK_PROBES: readonly string[] = Object.freeze([...PROBES])

/**
 * Whether the URL parser reads the probe URL back as it writes it. A probe it
 * does not parse, or whose reading throws, counts as one it cannot read back.
 */
export function probeReadsBack(input: string): boolean {
  try {
    return readBackError(new URL(input)) === undefined
  } catch {
    return false
  }
}

/**
 * The decision for a platform with the version list given, and the probe
 * check given. The URL parser may write such a host where the list names its
 * version and that version is from the line whose releases the probe URLs
 * have shown to write one, or is not written as major.minor.patch, and
 * wherever a probe URL does not read back. The probe URLs are asked on every
 * platform, whatever its version list names or leaves out. A version list or
 * a probe check that throws counts as one that may.
 */
export function mayWriteUnreadableHosts(versions: unknown, readsBack: (input: string) => boolean): boolean {
  try {
    const parser = (versions as { ada?: unknown } | null | undefined)?.ada
    if (parser !== undefined) {
      const major = typeof parser === 'string' ? /^(\d+)\.\d+\.\d+/.exec(parser)?.[1] : undefined
      if (major === undefined || major === '3') return true
    }
    return PROBES.some(input => !readsBack(input))
  } catch {
    return true
  }
}

let decided: boolean | undefined

/**
 * Whether this platform's URL parser may write a host it cannot read back,
 * decided once. A process or version list that cannot be read counts as one
 * that may; one that is not there leaves the decision to the probe URLs.
 */
export function hostsMayNotReadBack(): boolean {
  if (decided === undefined) {
    try {
      decided = mayWriteUnreadableHosts((globalThis as { process?: { versions?: unknown } }).process?.versions, probeReadsBack)
    } catch {
      decided = true
    }
  }
  return decided
}
