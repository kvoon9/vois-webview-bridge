import type { NativeCall } from '../types.ts'

/**
 * Browser simulations of the Vois app's native protocols, driven by the debug
 * bridge.
 *
 * The simulator speaks the same wire shapes the real native side answers with —
 * envelopes, clamping, exact failure strings — so the H5 fallback paths that key
 * on `Unsupported type: <type>` or `1001` are exercisable in a plain browser, and
 * the capture shows what native would have said, not a debug convenience.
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
}

/** Immutable state snapshot for assertions. */
export interface SimulatorState {
  calls: readonly SimulatorCall[]
  clipboard: string
  permissions: Readonly<Record<string, boolean>>
  location: { latitude: number; longitude: number } | null
}

/** Response the framework answers for an unknown type (contract §1.4). */
export function unsupportedAnswer(type: string): string {
  return JSON.stringify({ type, errcode: -1, errmsg: `Unsupported type: ${type}`, data: {} })
}

export interface DebugSimulator {
  /** Script the location fix; `null` ends the session like native expiry. */
  setLocation(point: { latitude: number; longitude: number } | null): void
  /** Script permission states; unknown groups keep their current value. */
  setPermissions(next: Record<string, boolean>): void
  /** Override the answer of a protocol; pass `undefined` to restore. */
  override(protocol: keyof SimulatorOverrides, answer: unknown): void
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
  /** Initial permission map; unscripted groups stay omitted from answers. */
  permissions?: Record<string, boolean>
  /** Initial scripted fix; `null` (default) means no fix yet. */
  location?: { latitude: number; longitude: number } | null
}

const err = (errmsg: string, errcode = -1): string => JSON.stringify({ errcode, errmsg, data: {} })

const ok = (data: Record<string, unknown> = {}): string =>
  JSON.stringify({ errcode: 0, errmsg: '', data })

/**
 * Types the simulator answers natively. Unknown types fall through to the
 * framework `Unsupported type` answer, matching an old native build — which is
 * what lets H5's `unsupported` fallback paths run in a browser.
 */
const SIMULATED_TYPES: ReadonlySet<string> = new Set([
  'start-location',
  'get-location',
  'get-permissions',
  'write-clipboard',
  'read-clipboard',
  'open-session',
  'navigate-to',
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
 * `interval` to ≥5000 and `time` into [15000, 60000] and echoes the clamped
 * values; `get-location` reports the scripted fix and errors `location not
 * running` without a session. There is no stop protocol and no session timer —
 * the session stays alive until `setLocation(null)`, which is the simulator's
 * stand-in for expiry.
 */
export function createDebugSimulator(options: SimulatorOptions = {}): DebugSimulator {
  const startedAt = Date.now()
  let calls: SimulatorCall[] = []
  let clipboard = options.clipboard ?? ''
  let permissions: Record<string, boolean> = { ...options.permissions }
  let location = options.location ?? null
  let locationSessionOpen = false
  const overrides: Record<string, unknown> = {}

  function simulate(type: string, data: unknown): string | undefined {
    switch (type) {
      case 'start-location': {
        const body = data as { interval?: unknown; time?: unknown } | undefined
        const interval = body?.interval
        const time = body?.time
        if (
          typeof interval !== 'number' ||
          typeof time !== 'number' ||
          !Number.isInteger(interval) ||
          !Number.isInteger(time) ||
          interval <= 0 ||
          time <= 0
        ) {
          return err('invalid interval/time')
        }
        // Without a scripted fix there is nothing to locate, so a valid start
        // opens no session and reads say not running — the same observable state
        // native reaches when GPS never produces a frame.
        locationSessionOpen = location !== null
        const clamped = {
          interval: Math.max(5000, interval),
          time: Math.min(60000, Math.max(15000, time)),
        }
        return ok(clamped)
      }
      case 'get-location':
        if (!locationSessionOpen) return err('location not running')
        return ok({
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
      case 'get-permissions': {
        const asked = (data as { params?: unknown } | undefined)?.params
        // Omitted or empty asks every known group; the sim's default is a fully
        // granted app (a scripted value overrides it per group).
        const names =
          Array.isArray(asked) && asked.length > 0
            ? asked.filter((name): name is string => typeof name === 'string')
            : [...KNOWN_PERMISSION_GROUPS]
        // Unknown groups are silently omitted (contract §3.5), not answered false.
        return ok(
          Object.fromEntries(
            names
              .filter((name) => (KNOWN_PERMISSION_GROUPS as readonly string[]).includes(name))
              .map((name) => [name, permissions[name] ?? true]),
          ),
        )
      }
      case 'write-clipboard': {
        const text = (data as { text?: unknown } | undefined)?.text
        if (typeof text !== 'string' || text === '') return err('text is required')
        clipboard = text
        return ok()
      }
      case 'read-clipboard':
        return ok({ text: clipboard })
      case 'open-session': {
        const body = data as { 'session-id'?: unknown; 'session-type'?: unknown } | undefined
        const id = body?.['session-id']
        const sessionType = body?.['session-type']
        if (typeof id !== 'string' || !/^\d+$/.test(id)) return err('invalid session-id')
        if (typeof sessionType !== 'number' || !SESSION_TYPES.includes(sessionType)) {
          return err('invalid session-type')
        }
        return ok()
      }
      case 'navigate-to': {
        const body = data as
          | { longitude?: unknown; latitude?: unknown; coordType?: unknown }
          | undefined
        const { longitude, latitude, coordType } = body ?? {}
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
          return err('invalid destination')
        }
        if (coordType !== 'gcj02' && coordType !== 'wgs84') return err('invalid coord-type')
        return ok()
      }
      default:
        return undefined
    }
  }

  const nativeCall: NativeCall = (type, data, onResponse) => {
    if (!SIMULATED_TYPES.has(type)) {
      // A type neither the local bridge nor the simulator knows gets the
      // framework answer, exactly as an old native build would.
      onResponse?.(unsupportedAnswer(type))
      return
    }
    calls.push({ type, data, at: Date.now() - startedAt })
    if (type in overrides) {
      onResponse?.(JSON.stringify(overrides[type]))
      return
    }
    const answer = simulate(type, data)
    if (answer !== undefined) onResponse?.(answer)
  }

  return {
    setLocation(point) {
      location = point
      if (point === null) locationSessionOpen = false
    },
    setPermissions(next) {
      permissions = { ...permissions, ...next }
    },
    override(protocol, answer) {
      if (answer === undefined) delete overrides[protocol]
      else overrides[protocol] = answer
    },
    clearClipboard() {
      clipboard = ''
    },
    state() {
      return { calls: [...calls], clipboard, permissions, location }
    },
    resetCalls() {
      calls = []
    },
    call: nativeCall,
  }
}
