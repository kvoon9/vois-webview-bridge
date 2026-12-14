import { afterEach, describe, expect, test } from 'vite-plus/test'

import { resetDebugBridge } from '../src/bridge/debug.ts'
import { resetDebugPageParams } from '../src/debug/bridge.ts'
import { enableDebugBridge } from '../src/debug/index.ts'
import { createDebugSimulator } from '../src/debug/simulator.ts'
import { setupBridgeTestLifecycle } from './helpers.ts'

setupBridgeTestLifecycle()

function request(
  nativeCall: (type: string, data: unknown, onResponse?: (raw: string) => void) => void,
  type: string,
  data?: unknown,
): Promise<unknown> {
  return new Promise((resolve) => {
    nativeCall(type, data, (raw) => resolve(JSON.parse(raw) as unknown))
  })
}

describe('debug simulator envelopes', () => {
  test('unknown types answer the framework unsupported envelope and are not recorded', async () => {
    const sim = createDebugSimulator()

    await expect(request(sim.call, 'nope')).resolves.toEqual({
      type: 'nope',
      errcode: -1,
      errmsg: 'Unsupported type: nope',
      data: {},
    })
    expect(sim.state().calls).toEqual([])
  })

  test('a request without a type answers Missing type field (contract §1.4)', async () => {
    const sim = createDebugSimulator()

    await expect(request(sim.call, '')).resolves.toEqual({
      errcode: -1,
      errmsg: 'Missing type field',
      data: {},
    })
  })

  test('a non-object data payload answers the handler-exception envelope', async () => {
    const sim = createDebugSimulator()

    await expect(request(sim.call, 'get-location', 'not-an-object')).resolves.toEqual({
      type: 'get-location',
      errcode: -1,
      errmsg: 'Handler exception: data must be an object',
      data: {},
    })
    await expect(request(sim.call, 'get-location', [])).resolves.toEqual({
      type: 'get-location',
      errcode: -1,
      errmsg: 'Handler exception: data must be an object',
      data: {},
    })
  })

  test('every built-in answer echoes the request type (contract §1.3)', async () => {
    const sim = createDebugSimulator()
    const shapes: Array<[string, unknown]> = [
      ['start-location', { interval: 5000, time: 30000 }],
      ['get-location', {}],
      ['get-permissions', { params: ['location'] }],
      ['write-clipboard', { text: 'x' }],
      ['read-clipboard', {}],
      ['open-session', { 'session-id': '7', 'session-type': 1 }],
      ['navigate-to', { longitude: 114, latitude: 22.6, coordType: 'gcj02' }],
      ['get-feature-support', { features: ['open-session'] }],
    ]
    for (const [type, data] of shapes) {
      const answer = (await request(sim.call, type, data)) as { type?: string }
      expect(answer.type).toBe(type)
    }
  })
})

describe('debug simulator clipboard', () => {
  test('write/read round-trips and validates text', async () => {
    const sim = createDebugSimulator()

    await expect(
      request(sim.call, 'write-clipboard', { text: '861490079048881' }),
    ).resolves.toEqual({ type: 'write-clipboard', errcode: 0, errmsg: '', data: {} })
    await expect(request(sim.call, 'read-clipboard', {})).resolves.toEqual({
      type: 'read-clipboard',
      errcode: 0,
      errmsg: '',
      data: { text: '861490079048881' },
    })
    await expect(request(sim.call, 'write-clipboard', { text: '' })).resolves.toEqual({
      type: 'write-clipboard',
      errcode: -1,
      errmsg: 'text is required',
      data: {},
    })
    await expect(request(sim.call, 'write-clipboard', {})).resolves.toEqual({
      type: 'write-clipboard',
      errcode: -1,
      errmsg: 'text is required',
      data: {},
    })
    sim.clearClipboard()
    await expect(request(sim.call, 'read-clipboard', {})).resolves.toEqual({
      type: 'read-clipboard',
      errcode: 0,
      errmsg: '',
      data: { text: '' },
    })
  })
})

describe('debug simulator location session (contract §3.3/§3.4)', () => {
  test('a valid start opens the session even without a scripted fix; reads answer location:null', async () => {
    const sim = createDebugSimulator()

    await expect(
      request(sim.call, 'start-location', { interval: 5000, time: 30000 }),
    ).resolves.toEqual({
      type: 'start-location',
      errcode: 0,
      errmsg: '',
      data: { interval: 5000, time: 30000 },
    })
    await expect(request(sim.call, 'get-location', {})).resolves.toEqual({
      type: 'get-location',
      errcode: 0,
      errmsg: '',
      data: { coordType: 'gcj02', location: null },
    })
  })

  test('clamps interval and time and echoes the clamped values', async () => {
    const sim = createDebugSimulator()

    await expect(
      request(sim.call, 'start-location', { interval: 1000, time: 1000 }),
    ).resolves.toEqual({
      type: 'start-location',
      errcode: 0,
      errmsg: '',
      data: { interval: 5000, time: 15000 },
    })
    await expect(
      request(sim.call, 'start-location', { interval: 9000, time: 90000 }),
    ).resolves.toEqual({
      type: 'start-location',
      errcode: 0,
      errmsg: '',
      data: { interval: 9000, time: 60000 },
    })
    await expect(
      request(sim.call, 'start-location', { interval: 0, time: 30000 }),
    ).resolves.toEqual({
      type: 'start-location',
      errcode: -1,
      errmsg: 'invalid interval/time',
      data: {},
    })
  })

  test('get-location without a session answers location not running', async () => {
    const sim = createDebugSimulator()

    await expect(request(sim.call, 'get-location', {})).resolves.toEqual({
      type: 'get-location',
      errcode: -1,
      errmsg: 'location not running',
      data: {},
    })
  })

  test('a fix scripted mid-session surfaces on the next read', async () => {
    const sim = createDebugSimulator()

    await request(sim.call, 'start-location', { interval: 5000, time: 30000 })
    await expect(request(sim.call, 'get-location', {})).resolves.toEqual({
      type: 'get-location',
      errcode: 0,
      errmsg: '',
      data: { coordType: 'gcj02', location: null },
    })

    sim.setLocation({ latitude: 22.6305, longitude: 114.0668 })
    await expect(request(sim.call, 'get-location', {})).resolves.toEqual({
      type: 'get-location',
      errcode: 0,
      errmsg: '',
      data: {
        coordType: 'gcj02',
        location: {
          latitude: 22.6305,
          longitude: 114.0668,
          altitude: null,
          accuracy: 30,
          speed: null,
          bearing: null,
          time: expect.any(Number),
          name: null,
          address: null,
        },
      },
    })
  })

  test('setLocation(null) ends the session like native expiry', async () => {
    const sim = createDebugSimulator({ location: { latitude: 1, longitude: 2 } })

    await request(sim.call, 'start-location', { interval: 5000, time: 30000 })
    sim.setLocation(null)
    await expect(request(sim.call, 'get-location', {})).resolves.toEqual({
      type: 'get-location',
      errcode: -1,
      errmsg: 'location not running',
      data: {},
    })
  })

  test('a denied location permission makes start-location answer 1001', async () => {
    const sim = createDebugSimulator({ permissions: { location: false } })

    await expect(
      request(sim.call, 'start-location', { interval: 5000, time: 30000 }),
    ).resolves.toEqual({
      type: 'start-location',
      errcode: 1001,
      errmsg: 'permission denied',
      data: {},
    })
  })
})

describe('debug simulator permissions (contract §3.5)', () => {
  test('filters unknown groups and defaults known ones to granted', async () => {
    const sim = createDebugSimulator({ permissions: { location: true } })

    await expect(
      request(sim.call, 'get-permissions', { params: ['location', 'camera'] }),
    ).resolves.toEqual({
      type: 'get-permissions',
      errcode: 0,
      errmsg: '',
      data: { location: true, camera: true },
    })
    await expect(request(sim.call, 'get-permissions', { params: ['nope'] })).resolves.toEqual({
      type: 'get-permissions',
      errcode: 0,
      errmsg: '',
      data: {},
    })
    await expect(request(sim.call, 'get-permissions', { params: [] })).resolves.toEqual({
      type: 'get-permissions',
      errcode: 0,
      errmsg: '',
      data: {
        location: true,
        'background-location': true,
        'audio-recording': true,
        camera: true,
        'nearby-devices': true,
        notification: true,
      },
    })
    sim.setPermissions({ camera: false })
    await expect(
      request(sim.call, 'get-permissions', { params: ['location', 'camera'] }),
    ).resolves.toEqual({
      type: 'get-permissions',
      errcode: 0,
      errmsg: '',
      data: { location: true, camera: false },
    })
  })
})

describe('debug simulator open-session and navigate-to', () => {
  test('open-session validates id and type, then answers success', async () => {
    const sim = createDebugSimulator()

    await expect(request(sim.call, 'open-session', {})).resolves.toEqual({
      type: 'open-session',
      errcode: -1,
      errmsg: 'invalid session-id',
      data: {},
    })
    await expect(
      request(sim.call, 'open-session', { 'session-id': '10100464', 'session-type': 3 }),
    ).resolves.toEqual({
      type: 'open-session',
      errcode: -1,
      errmsg: 'invalid session-type',
      data: {},
    })
    await expect(
      request(sim.call, 'open-session', { 'session-id': '10100464', 'session-type': 1 }),
    ).resolves.toEqual({ type: 'open-session', errcode: 0, errmsg: '', data: {} })
  })

  test('navigate-to validates destination and coordinate type', async () => {
    const sim = createDebugSimulator()

    await expect(
      request(sim.call, 'navigate-to', { latitude: 22.6305, coordType: 'gcj02' }),
    ).resolves.toEqual({
      type: 'navigate-to',
      errcode: -1,
      errmsg: 'invalid destination',
      data: {},
    })
    await expect(
      request(sim.call, 'navigate-to', { longitude: 114, latitude: 91, coordType: 'gcj02' }),
    ).resolves.toEqual({
      type: 'navigate-to',
      errcode: -1,
      errmsg: 'invalid destination',
      data: {},
    })
    await expect(
      request(sim.call, 'navigate-to', { longitude: 114, latitude: 22.6, coordType: 'bd09' }),
    ).resolves.toEqual({ type: 'navigate-to', errcode: -1, errmsg: 'invalid coord-type', data: {} })
    await expect(
      request(sim.call, 'navigate-to', { longitude: 114, latitude: 22.6, coordType: 'gcj02' }),
    ).resolves.toEqual({ type: 'navigate-to', errcode: 0, errmsg: '', data: {} })
  })
})

describe('debug simulator get-feature-support (contract §3.11)', () => {
  test('answers every requested key, true for simulated protocols, false for unknown', async () => {
    const sim = createDebugSimulator()

    await expect(
      request(sim.call, 'get-feature-support', {
        features: ['open-session', 'navigate-to', 'wechat-app-prepay', 'nope'],
      }),
    ).resolves.toEqual({
      type: 'get-feature-support',
      errcode: 0,
      errmsg: '',
      data: {
        features: {
          'open-session': true,
          'navigate-to': true,
          'wechat-app-prepay': false,
          nope: false,
        },
      },
    })
  })

  test('no request returns every key the simulated build knows', async () => {
    const sim = createDebugSimulator()

    const answer = (await request(sim.call, 'get-feature-support', {})) as {
      data: { features: Record<string, boolean> }
    }
    expect(answer.data.features['get-page-params']).toBe(true)
    expect(answer.data.features['open-session']).toBe(true)
    expect(answer.data.features['get-feature-support']).toBe(true)
    expect('wechat-app-prepay' in answer.data.features).toBe(false)
  })

  test('a malformed features field answers invalid features', async () => {
    const sim = createDebugSimulator()

    await expect(
      request(sim.call, 'get-feature-support', { features: 'open-session' }),
    ).resolves.toEqual({
      type: 'get-feature-support',
      errcode: -1,
      errmsg: 'invalid features',
      data: {},
    })
    await expect(request(sim.call, 'get-feature-support', { features: [''] })).resolves.toEqual({
      type: 'get-feature-support',
      errcode: -1,
      errmsg: 'invalid features',
      data: {},
    })
  })
})

describe('debug simulator overrides and switches', () => {
  test('override replaces an answer until cleared, including unimplemented catalog types', async () => {
    const sim = createDebugSimulator()

    sim.override('wechat-app-prepay', {
      type: 'wechat-app-prepay',
      errcode: 0,
      errmsg: '',
      data: { wxpaycode: 0 },
    })
    await expect(
      request(sim.call, 'wechat-app-prepay', {
        partnerid: 'p',
        prepayid: 'q',
        noncestr: 'n',
        timestamp: 1,
        sign: 's',
      }),
    ).resolves.toEqual({
      type: 'wechat-app-prepay',
      errcode: 0,
      errmsg: '',
      data: { wxpaycode: 0 },
    })

    sim.override('wechat-app-prepay', undefined)
    await expect(request(sim.call, 'wechat-app-prepay', {})).resolves.toEqual({
      type: 'wechat-app-prepay',
      errcode: -1,
      errmsg: 'Unsupported type: wechat-app-prepay',
      data: {},
    })
  })

  test('an override reaches the wire without a simulator type registration', async () => {
    const sim = createDebugSimulator()

    sim.override('open-session', {
      type: 'open-session',
      errcode: -1,
      errmsg: 'Unsupported type: open-session',
      data: {},
    })
    await expect(
      request(sim.call, 'open-session', { 'session-id': '7', 'session-type': 1 }),
    ).resolves.toEqual({
      type: 'open-session',
      errcode: -1,
      errmsg: 'Unsupported type: open-session',
      data: {},
    })
  })

  test('setEnabled(false) answers the old-build unsupported envelope for every type', async () => {
    const sim = createDebugSimulator()

    sim.setEnabled(false)
    await expect(request(sim.call, 'get-location', {})).resolves.toEqual({
      type: 'get-location',
      errcode: -1,
      errmsg: 'Unsupported type: get-location',
      data: {},
    })
    sim.setEnabled(true)
    await expect(
      request(sim.call, 'start-location', { interval: 5000, time: 30000 }),
    ).resolves.toEqual({
      type: 'start-location',
      errcode: 0,
      errmsg: '',
      data: { interval: 5000, time: 30000 },
    })
  })

  test('resetScript clears overrides, permissions, fix, and the session', async () => {
    const sim = createDebugSimulator()

    sim.setPermissions({ location: false })
    sim.setLocation({ latitude: 1, longitude: 2 })
    sim.override('navigate-to', { errcode: 0, errmsg: '', data: {} })
    sim.resetScript()

    expect(sim.state()).toMatchObject({
      permissions: {},
      location: null,
      sessionOpen: false,
    })
    await expect(
      request(sim.call, 'start-location', { interval: 5000, time: 30000 }),
    ).resolves.toEqual({
      type: 'start-location',
      errcode: 0,
      errmsg: '',
      data: { interval: 5000, time: 30000 },
    })
    await expect(request(sim.call, 'get-location', {})).resolves.toMatchObject({
      errcode: 0,
      data: { location: null },
    })
  })

  test('calls are recorded in order for handled types only', async () => {
    const sim = createDebugSimulator()

    await request(sim.call, 'get-permissions', { params: ['location'] })
    await request(sim.call, 'close-page', {})
    await request(sim.call, 'nope', {})

    expect(sim.state().calls.map((call) => call.type)).toEqual(['get-permissions', 'close-page'])
    sim.resetCalls()
    expect(sim.state().calls).toEqual([])
  })
})

describe('enableDebugBridge with simulate', () => {
  afterEach(() => {
    enableDebugBridge()
    resetDebugBridge()
    resetDebugPageParams()
  })

  test('routes simulated protocols to the simulator handle', async () => {
    const sim = enableDebugBridge(undefined, true)

    await expect(request(sim!.call, 'read-clipboard', {})).resolves.toEqual({
      type: 'read-clipboard',
      errcode: 0,
      errmsg: '',
      data: { text: '' },
    })
    expect(sim!.state().calls.map((call) => call.type)).toEqual(['read-clipboard'])
  })

  test('re-enabling reuses the same simulator, so the wire and the handle agree', () => {
    const first = enableDebugBridge(undefined, true)
    const second = enableDebugBridge(undefined, true)

    expect(second).toBe(first)
    second!.setLocation({ latitude: 1, longitude: 2 })
    expect(first!.state().location).toEqual({ latitude: 1, longitude: 2 })
  })

  test('without simulate, no simulator handle comes back', () => {
    expect(enableDebugBridge()).toBeUndefined()
  })
})
