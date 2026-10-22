// ── Built-in Vois / Weila app payload types ──

/** Request body for protocol `get-page-params`. */
export interface GetPageParams {
  /** Which page is asking, for native's own logging; Android ignores it. */
  page?: string
  /**
   * Names to read; an empty list means everything native injects by default.
   *
   * Required on purpose: omitting it asks for every key, `access-token` included.
   */
  params: readonly string[]
}

/** Response body for protocol `get-page-params`; values are flat scalars by contract. */
export interface PageParamsRes {
  errcode: number
  errmsg: string
  /** Always present on native, `{}` when nothing matched; non-scalar values are dropped. */
  data?: Record<string, string | number | boolean>
}

/** Request body for protocol `start-location`. App 5.0.8+, Android build 10151723+. */
export interface StartLocation {
  /** Desired poll interval in ms; native clamps it to at least 5000. */
  interval: number
  /** Session length in ms; native clamps it into [15000, 60000]. */
  time: number
}

/** Response body for protocol `start-location`; echoes the clamped values. */
export interface StartLocationRes {
  errcode: number
  errmsg: string
  data?: {
    /** Effective interval after clamping, ms. */
    interval?: number
    /** Effective session length after clamping, ms. */
    time?: number
  }
}

/** One GPS fix as the app reports it. */
export interface BridgeLocation {
  latitude: number
  longitude: number
  altitude: number | null
  /** Accuracy radius in meters. */
  accuracy: number | null
  /** Meters per second. */
  speed: number | null
  /** Heading in degrees. */
  bearing: number | null
  /** Fix time, ms since epoch. */
  time: number
  name: string | null
  address: string | null
}

/** Response body for protocol `get-location`; the last fix of the live session. */
export interface GetLocationRes {
  errcode: number
  errmsg: string
  data?: {
    /** Native's coordinate system; the H5 realtime dot draws it without conversion. */
    coordType?: 'gcj02' | 'wgs84'
    /** The last known fix, possibly stale; `null` until the first fix arrives. */
    location?: BridgeLocation | null
  }
}

/**
 * Permission groups `get-permissions` understands. Native maps each name onto its
 * own group; an unknown name is silently skipped rather than answered `false`.
 */
export type BridgePermissionName =
  | 'location'
  | 'background-location'
  | 'audio-recording'
  | 'camera'
  | 'nearby-devices'
  | 'notification'

/** Request body for protocol `get-permissions`; omitted or empty asks every group. */
export interface GetPermissions {
  params?: readonly BridgePermissionName[]
}

/**
 * Response body for protocol `get-permissions`. Pure query: it never raises a
 * dialog, and a missing key means "unknown", not "denied".
 */
export interface GetPermissionsRes {
  errcode: number
  errmsg: string
  data?: Partial<Record<BridgePermissionName, boolean>>
}

/** Request body for protocol `write-clipboard`. App 5.0.8+, build 10201402+. */
export interface WriteClipboard {
  text: string
  /** Android 13+ marks the clip sensitive so its preview stays hidden; older builds ignore it. */
  sensitive?: boolean
}

/** Response body for protocol `write-clipboard`; any `errcode` but 0 means no write happened. */
export interface WriteClipboardRes {
  errcode: number
  errmsg: string
}

/** Response body for protocol `read-clipboard`; `text` is `''` when the clip is empty or unreadable. */
export interface ReadClipboardRes {
  errcode: number
  errmsg: string
  data?: { text?: string }
}

/**
 * Request body for protocol `wechat-app-prepay`.
 *
 * Field names follow what native reads (`prepayid`, not `prepay_id`). Native
 * supplies its own WeChat app id when it calls the OpenSDK, so `appid` is only
 * accepted for compatibility and is ignored.
 */
export interface WechatPrepay {
  /** Ignored by native; the App passes its own build-configured app id to WeChat. */
  appid?: string
  partnerid: string
  /** Also the correlation key of the pending payment. */
  prepayid: string
  noncestr: string
  /** WeChat expects seconds; native forwards the value as given. */
  timestamp: string | number
  sign: string
  extdata?: string
}

/** Response body for protocol `wechat-app-prepay`; the deferred result arrives after WeChat returns. */
export interface WechatPayRes {
  errcode: number
  errmsg: string
  /** `{}` on an immediate failure; the deferred result carries at least `wxpaycode`. */
  data?: {
    /** Raw WeChat errCode, so `0` here plus `errcode: 0` is the success pair. */
    wxpaycode?: number
    prepayId?: string
    extdata?: string
    wxtransaction?: string
    wxopenId?: string
  }
}

/** Request body for protocol `ios-app-prepay`. */
export interface IOSPrepay {
  product_id: string
  product_name: string
  product_desc: string
  /** Observed unit in realname-auth: fen. */
  amount: number
  currency: string
  order_no?: string
}

/** Response body for protocol `ios-app-prepay` (no nested `data`). */
export interface IOSPayRes {
  errcode: number
  errmsg: string
}

// ── Built-in Vois app protocol map ──

/**
 * Protocol entries provided by the official Vois/Weila app.
 *
 * Import this module (or extend manually) to make these protocols
 * available on `bridge.send()` / `bridge.request()`.
 *
 * @example
 * ```ts
 * // Recommended (easiest)
 * import '@vois/webview-bridge/vois';
 *
 * // Alternative (explicit)
 * import type { VoisAppProtocolMap } from '@vois/webview-bridge/vois';
 * declare module '@vois/webview-bridge' {
 *   interface BridgeProtocolMap extends VoisAppProtocolMap {}
 * }
 * ```
 */
export interface VoisAppProtocolMap {
  'close-page': {}
  'get-page-params': { data: GetPageParams; response: PageParamsRes }
  'start-location': { data: StartLocation; response: StartLocationRes }
  'get-location': { data: Record<string, never>; response: GetLocationRes }
  'get-permissions': { data: GetPermissions; response: GetPermissionsRes }
  'write-clipboard': { data: WriteClipboard; response: WriteClipboardRes }
  'read-clipboard': { data: Record<string, never>; response: ReadClipboardRes }
  'wechat-app-prepay': { data: WechatPrepay; response: WechatPayRes }
  'ios-app-prepay': { data: IOSPrepay; response: IOSPayRes }
}

// Side-effect augmentation so that a simple import brings in the protocols.
declare module '@vois/webview-bridge' {
  interface BridgeProtocolMap extends VoisAppProtocolMap {}
}
