import { describe, expectTypeOf, test } from 'vite-plus/test'

import type {
  VoisAppProtocolMap as RootVoisAppProtocolMap,
  WechatPrepay as RootWechatPrepay,
  WebviewBridge,
} from '../src/index.ts'
import type {
  GetLocationRes,
  StartLocationRes,
  VoisAppProtocolMap,
  WechatPrepay,
} from '../src/vois.ts'

/**
 * The built-in map is the wire contract of the shipped apps, so the set of keys
 * is asserted rather than assumed: a protocol native implements belongs here,
 * and a consumer should never have to augment the map to call it.
 */
const BUILT_IN_PROTOCOLS = [
  'close-page',
  'get-page-params',
  'start-location',
  'get-location',
  'get-permissions',
  'write-clipboard',
  'read-clipboard',
  'wechat-app-prepay',
  'ios-app-prepay',
] as const

/**
 * Consumer-side view: the package's own augmentation targets the published entry
 * (`'@vois/webview-bridge'`, resolved to `dist`), which is a different declaration
 * than the sources under test. Merging the map here reproduces what a page sees.
 */
declare module '../src/protocol.ts' {
  interface BridgeProtocolMap extends VoisAppProtocolMap {}
}

/**
 * Compile-only: every assertion here is a type, and running one would need a real
 * bridge while proving nothing, so the body is never called.
 */
function assertCallableThroughMap(bridge: WebviewBridge): void {
  bridge.send('close-page')
  void bridge.request('get-page-params', { params: ['access-token'] })
  void bridge.request('start-location', { interval: 5000, time: 30000 })
  void bridge.request('get-location', {})
  void bridge.request('get-permissions', { params: ['location'] })
  void bridge.request('write-clipboard', { text: '861490079048881', sensitive: true })
  void bridge.request('read-clipboard', {})

  expectTypeOf(
    bridge.request('start-location', { interval: 5000, time: 30000 }),
  ).resolves.toEqualTypeOf<StartLocationRes>()
  expectTypeOf(bridge.request('get-location', {})).resolves.toEqualTypeOf<GetLocationRes>()
}
void assertCallableThroughMap

describe('protocol map types', () => {
  test('send / request compile (smoke)', () => {
    expectTypeOf<WebviewBridge['send']>().toBeFunction()
    expectTypeOf<WebviewBridge['request']>().returns.toEqualTypeOf<Promise<unknown>>()
  })

  test('every shipped protocol is registered', () => {
    expectTypeOf<keyof VoisAppProtocolMap>().toEqualTypeOf<(typeof BUILT_IN_PROTOCOLS)[number]>()
  })

  test('the root entry exports the Vois protocol types', () => {
    expectTypeOf<RootVoisAppProtocolMap>().toEqualTypeOf<VoisAppProtocolMap>()
    expectTypeOf<RootWechatPrepay>().toEqualTypeOf<WechatPrepay>()
  })
})
