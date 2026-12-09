export type * from './vois-protocol.ts'

import type { VoisAppProtocolMap } from './vois-protocol.ts'

// Side-effect augmentation so that a simple import brings in the protocols.
declare module '@vois/webview-bridge' {
  interface BridgeProtocolMap extends VoisAppProtocolMap {}
}
