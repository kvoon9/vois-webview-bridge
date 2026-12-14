import type { NativeCall } from '../types.ts'

/**
 * Browser simulations of the Vois app's native protocols, driven by the debug
 * bridge.
 *
 * The simulator speaks the same wire shapes the real native side answers with —
 * envelopes, clamping, exact failure strings, session semantics — so the H5
 * fallback paths that key on `Unsupported type: <type>` or `1001` are
 * exercisable in a plain browser, and the capture shows what native would have
 * said, not a debug convenience.
 *
 * Behavior follows `/native/bridge-contract` (framework errors §1.4, protocols
 * §3.3–3.12). Failure strings are contract values; do not reword them.
 */

/** One recorded native-side call, in call order. */
export interface SimulatorCall {
  type: string
  data: unknown
  /** Wall-clock ms since the simulator was created. */
  at: number
}

/** Overridable answers per protocol; `undefined` restores the built-in simulation. */
export interface SimulatorOverrides {
  'open-session'?: unknown
  'navigate-to'?: unknown
  'start-location'?: unknown
  'get-location'?: unknown
  'get-permissions'?: unknown
  'write-clipboard'?: unknown
  'read-clipboard'?: unknown
  'get-feature-support'?: unknown
  'wechat-app-prepay'?: unknown
  'ios-app-prepay'?: unknown
  'close-page'?: unknown
}

/** Immutable state snapshot for assertions. */
export interface SimulatorState {
  enabled: boolean
  calls: readonly SimulatorCall[]
  clipboard: string
  permissions: Readonly<Record<string, boolean>>
  location: { latitude: number; longitude: number } | null
  sessionOpen: boolean
}

/** Response the framework answers for an unknown type (contract §1.4). */
export function unsupportedAnswer(type: string): string {
  return JSON.stringify({ type, errcode: -1, errmsg: `Unsupported type: ${type}`, data: {} })
}

export interface DebugSimulator {
  /**
   * Script the location fix. A non-null fix updates the reported frame while a
   * session is open; `null` closes the session, the simulator's stand-in for
   * native expiry.
   */
  setLocation(point: { latitude: number; longitude: number } | null): void
  /** Script permission states; unknown groups keep their current value. */
  setPermissions(next: Record<string, boolean>): void
  /** Override the answer of a protocol; pass `undefined` to restore. */
  override(protocol: keyof SimulatorOverrides, answer: unknown): void
  /**
   * Turn the simulator on or off. Off answers every protocol with the framework
   * `Unsupported type` envelope, the old-build persona (`?sim=0`).
   */
  setEnabled(enabled: boolean): void
  /** Restore all scripting (overrides, permissions, fix, session) to defaults. */
  resetScript(): void
  /** Wipe the simulated clipboard. */
  clearClipboard(): void
  /** Recorded calls and current mutable state. */
  state(): SimulatorState
  /** Forget recorded calls (clipboard and permissions are kept). */
  resetCalls(): void
  /** The native-side dispatcher: hand `get-page-params` to the local bridge first. */
  call: NativeCall
}

export interface SimulatorOptions {
  /** Initial clipboard content, read by `read-clipboard`. */
  clipboard?: string
  /** Initial permission map; unscripted groups default to granted. */
  permissions?: Record<string, boolean>
  /** Initial scripted fix; `null` (default) means no fix yet. */
  location?: { latitude: number; longitude: number } | null
}

const frame = (
  type: string,
  errcode: number,
  errmsg: string,
  data: Record<string, unknown>,
): string => JSON.stringify({ type, errcode, errmsg, data })

const err = (type: string, errmsg: string, errcode = -1): string => frame(type, errcode, errmsg, {})

const ok = (type: string, data: Record<string, unknown> = {}): string => frame(type, 0, '', data)

const handlerException = (type: string, message: string): string =>
  err(type, `Handler exception: ${message}`)

/**
 * Types the simulator answers natively. Unknown types fall through to the
 * framework `Unsupported type` answer, matching an old native build — which is
 * what lets H5's `unsupported` fallback paths run in a browser.
 *
 * `wechat-app-prepay` and `ios-app-prepay` are deliberately absent: a browser
 * cannot complete a payment, so the simulator reports them unsupported (an old
 * build's persona for those keys) while `override` can script any envelope a
 * test needs.
 */
const SIMULATED_TYPES: ReadonlySet<string> = new Set([
  'close-page',
  'start-location',
  'get-location',
  'get-permissions',
  'write-clipboard',
  'read-clipboard',
  'open-session',
  'navigate-to',
  'get-feature-support',
])

/** Feature keys this simulated build reports as implemented (contract §3.11). */
const SUPPORTED_FEATURES: ReadonlySet<string> = new Set([
  'close-page',
  'get-page-params',
  'start-location',
  'get-location',
  'get-permissions',
  'write-clipboard',
  'read-clipboard',
  'open-session',
  'navigate-to',
  'get-feature-support',
])

/** Session types `open-session` accepts (contract §3.10). */
const SESSION_TYPES = [1, 2, 8, 17, 18, 19, 20]

/** Every permission group the app's contract defines (contract §3.5). */
const KNOWN_PERMISSION_GROUPS = [
  'location',
  'background-location',
  'audio-recording',
  'camera',
  'nearby-devices',
  'notification',
] as const

function isObjectData(data: unknown): data is Record<string, unknown> {
  return typeof data === 'object' && data !== null && !Array.isArray(data)
}

/**
 * Create the native-side simulator behind a debug bridge.
 *
 * `call` is meant to be composed with the local bridge: `get-page-params` goes
 * there, every simulated type comes here, and unknown types answer the framework
 * `Unsupported type` envelope. The composition lives in
 * `enableDebugBridge({ simulate })`; `createDebugSimulator` stays standalone for
 * tests that want the dispatcher raw.
 *
 * Location semantics follow contract §3.3/§3.4: `start-location` clamps
 * `interval` to ≥5000 and `time` into [15000, 60000], echoes the clamped values,
 * and always opens a session; `get-location` answers the scripted fix, or
 * `location: null` before the first fix arrives; `location not running` only
 * applies with no live session. There is no stop protocol and no session timer,
 * so `setLocation(null)` is the stand-in for native expiry.
 *
 * A denied `location` permission makes `start-location` answer the contract's
 * `1001` envelope. The permission-dialog suspension path (`permission request in
 * progress`) has no browser equivalent and can be scripted through `override`.
 */
export function createDebugSimulator(options: SimulatorOptions = {}): DebugSimulator {
  const startedAt = Date.now()
  let enabled = true
  let calls: SimulatorCall[] = []
  let clipboard = options.clipboard ?? ''
  let permissions: Record<string, boolean> = { ...options.permissions }
  let location = options.location ?? null
  let sessionOpen = false
  const overrides: Record<string, unknown> = {}

  function simulate(type: string, data: Record<string, unknown>): string {
    switch (type) {
      case 'close-page':
        // Send protocol: native closes the page and never answers. The debug
        // page cannot close itself; an answer is produced only for a caller that
        // supplied a callback (a `request()` misuse, kept from hanging).
        return ok(type)
      case 'start-location': {
        const body = data as { interval?: unknown; time?: unknown }
        const { interval, time } = body
        if (
          typeof interval !== 'number' ||
          typeof time !== 'number' ||
          !Number.isInteger(interval) ||
          !Number.isInteger(time) ||
          interval <= 0 ||
          time <= 0
        ) {
          return err(type, 'invalid interval/time')
        }
        if (permissions.location === false) return err(type, 'permission denied', 1001)
        // Contract §3.3 rule 1: a valid start always opens the session, with or
        // without a fix; reads answer `location: null` until the first frame.
        sessionOpen = true
        return ok(type, {
          interval: Math.max(5000, interval),
          time: Math.min(60000, Math.max(15000, time)),
        })
      }
      case 'get-location': {
        if (!sessionOpen) return err(type, 'location not running')
        return ok(type, {
          coordType: 'gcj02',
          // Contract §3.4: every field present, null where the sim has no value.
          location: location && {
            latitude: location.latitude,
            longitude: location.longitude,
            altitude: null,
            accuracy: 30,
            speed: null,
            bearing: null,
            time: Date.now(),
            name: null,
            address: null,
          },
        })
      }
      case 'get-permissions': {
        const asked = (data as { params?: unknown }).params
        // Omitted or empty asks every known group; the sim's default is a fully
        // granted app (a scripted value overrides it per group).
        const names =
          Array.isArray(asked) && asked.length > 0
            ? asked.filter((name): name is string => typeof name === 'string')
            : [...KNOWN_PERMISSION_GROUPS]
        // Unknown groups are silently omitted (contract §3.5), not answered false.
        return ok(
          type,
          Object.fromEntries(
            names
              .filter((name) => (KNOWN_PERMISSION_GROUPS as readonly string[]).includes(name))
              .map((name) => [name, permissions[name] ?? true]),
          ),
        )
      }
      case 'write-clipboard': {
        const text = (data as { text?: unknown }).text
        if (typeof text !== 'string' || text === '') return err(type, 'text is required')
        clipboard = text
        return ok(type)
      }
      case 'read-clipboard':
        return ok(type, { text: clipboard })
      case 'open-session': {
        const body = data as { 'session-id'?: unknown; 'session-type'?: unknown }
        const id = body['session-id']
        const sessionType = body['session-type']
        if (typeof id !== 'string' || !/^\d+$/.test(id)) return err(type, 'invalid session-id')
        if (typeof sessionType !== 'number' || !SESSION_TYPES.includes(sessionType)) {
          return err(type, 'invalid session-type')
        }
        return ok(type)
      }
      case 'navigate-to': {
        const { longitude, latitude, coordType } = data as {
          longitude?: unknown
          latitude?: unknown
          coordType?: unknown
        }
        if (
          typeof longitude !== 'number' ||
          typeof latitude !== 'number' ||
          Number.isNaN(longitude) ||
          Number.isNaN(latitude) ||
          longitude < -180 ||
          longitude > 180 ||
          latitude < -90 ||
          latitude > 90
        ) {
          return err(type, 'invalid destination')
        }
        if (coordType !== 'gcj02' && coordType !== 'wgs84') return err(type, 'invalid coord-type')
        return ok(type)
      }
      case 'get-feature-support': {
        const asked = (data as { features?: unknown }).features
        if (
          asked !== undefined &&
          (!Array.isArray(asked) || asked.some((key) => typeof key !== 'string' || key === ''))
        ) {
          return err(type, 'invalid features')
        }
        // Contract §3.11: every requested key gets a value; a build never heard
        // of a key answers false. No request returns every key it knows.
        const features =
          asked === undefined || asked.length === 0
            ? Object.fromEntries([...SUPPORTED_FEATURES].map((key) => [key, true]))
            : Object.fromEntries(
                (asked as string[]).map((key) => [key, SUPPORTED_FEATURES.has(key)]),
              )
        return ok(type, { features })
      }
      default:
        return unsupportedAnswer(type)
    }
  }

  const nativeCall: NativeCall = (type, data, onResponse) => {
    if (typeof type !== 'string' || type === '') {
      // Contract §1.4/§6.1: a request without a type gets its own framework answer.
      onResponse?.(JSON.stringify({ errcode: -1, errmsg: 'Missing type field', data: {} }))
      return
    }
    // Overrides win over everything, including types the simulator does not
    // implement, so tests can script any catalog protocol (e.g. prepay).
    if (type in overrides) {
      if (!enabled) {
        onResponse?.(unsupportedAnswer(type))
        return
      }
      calls.push({ type, data, at: Date.now() - startedAt })
      onResponse?.(JSON.stringify(overrides[type]))
      return
    }
    if (!enabled || !SIMULATED_TYPES.has(type)) {
      onResponse?.(unsupportedAnswer(type))
      return
    }
    if (!isObjectData(data)) {
      calls.push({ type, data, at: Date.now() - startedAt })
      onResponse?.(handlerException(type, 'data must be an object'))
      return
    }
    calls.push({ type, data, at: Date.now() - startedAt })
    onResponse?.(simulate(type, data))
  }

  return {
    setLocation(point) {
      location = point
      if (point === null) sessionOpen = false
    },
    setPermissions(next) {
      permissions = { ...permissions, ...next }
    },
    override(protocol, answer) {
      if (answer === undefined) delete overrides[protocol]
      else overrides[protocol] = answer
    },
    setEnabled(next) {
      enabled = next
    },
    resetScript() {
      for (const key of Object.keys(overrides)) delete overrides[key]
      permissions = {}
      location = null
      sessionOpen = false
    },
    clearClipboard() {
      clipboard = ''
    },
    state() {
      return { enabled, calls: [...calls], clipboard, permissions, location, sessionOpen }
    },
    resetCalls() {
      calls = []
    },
    call: nativeCall,
  }
}
