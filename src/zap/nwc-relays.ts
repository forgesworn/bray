import { NwcError } from '@forgesworn/nwc-kit'
import { unreadableRelayParameter } from '../url-readback.js'

/**
 * Refuses an NWC connection URI that names a relay whose host the URL parser
 * cannot read back, before an NWC client is made from it, as nwc-kit refuses
 * a relay URL that does not parse.
 */
export function checkNwcRelays(uri: string): void {
  if (unreadableRelayParameter(uri) !== undefined) {
    throw new NwcError('INVALID_CONNECTION', 'NWC relay URL is invalid')
  }
}
