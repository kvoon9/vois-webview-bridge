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

describe('debug simulator (raw dispatcher)', () => {
  test('unknown types answer the framework unsupported envelope and are not recorded', async () => {
    const sim = createDebugSimulator()

    await expect(request(sim.call, 'close-page')).resolves.toEqual({
      type: 'close-page',
      errcode: -1,
      errmsg: 'Unsupported type: close-page',
      data: {},
    })
    expect(sim.state().calls).toEqual([])
  })

  test('clipboard write/read round-trips and validates text', async () => {
    const sim = createDebugSimulator()

    await expect(
      request(sim.call, 'write-clipboard', { text: '861490079048881' }),
    ).resolves.toEqual({ errcode: 0, errmsg: '', data: {} })
    await expect(request(sim.call, 'read-clipboard')).resolves.toEqual({
      errcode: 0,
      errmsg: '',
      data: { text: '861490079048881' },
    })
    await expect(request(sim.call, 'write-clipboard', { text: '' })).resolves.toEqual({
      errcode: -1,
      errmsg: 'text is required',
      data: {},
    })
    await expect(request(sim.call, 'write-clipboard', {})).resolves.toEqual({
      errcode: -1,
      errmsg: 'text is required',
      data: {},
    })
    sim.clearClipboard()
    await expect(request(sim.call, 'read-clipboard')).resolves.toEqual({
      errcode: 0,
      errmsg: '',
      data: { text: '' },
    })
  })

  test('start-location validates, clamps, and echoes; get-location needs a session', async () => {
    const sim = createDebugSimulator({ location: { latitude: 22.6305, longitude: 114.0668 } })

    await expect(
      request(sim.call, 'start-location', { interval: 0, time: 30000 }),
    ).resolves.toEqual({ errcode: -1, errmsg: 'invalid interval/time', data: {} })
    await expect(
      request(sim.call, 'start-location', { interval: 1000, time: 1000 }),
    ).resolves.toEqual({ errcode: 0, errmsg: '', data: { interval: 5000, time: 15000 } })
    await expect(
      request(sim.call, 'start-location', { interval: 5000, time: 30000 }),
    ).resolves.toEqual({ errcode: 0, errmsg: '', data: { interval: 5000, time: 30000 } })

    await expect(request(sim.call, 'get-location')).resolves.toEqual({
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

    // No scripted fix: a valid start opens no session, reads say not running.
    const empty = createDebugSimulator()
    await expect(request(empty.call, 'get-location')).resolves.toEqual({
      errcode: -1,
      errmsg: 'location not running',
      data: {},
    })
    await expect(
      request(empty.call, 'start-location', { interval: 5000, time: 30000 }),
    ).resolves.toEqual({ errcode: 0, errmsg: '', data: { interval: 5000, time: 30000 } })
    await expect(request(empty.call, 'get-location')).resolves.toEqual({
      errcode: -1,
      errmsg: 'location not running',
      data: {},
    })
  })

  test('setLocation(null) ends the session like native expiry', async () => {
    const sim = createDebugSimulator({ location: { latitude: 1, longitude: 2 } })

    await expect(
      request(sim.call, 'start-location', { interval: 5000, time: 30000 }),
    ).resolves.toEqual({ errcode: 0, errmsg: '', data: { interval: 5000, time: 30000 } })
    await expect(request(sim.call, 'get-location')).resolves.toEqual({
      errcode: 0,
      errmsg: '',
      data: { coordType: 'gcj02', location: expect.objectContaining({ latitude: 1 }) },
    })

    sim.setLocation(null)
    await expect(request(sim.call, 'get-location')).resolves.toEqual({
      errcode: -1,
      errmsg: 'location not running',
      data: {},
    })
  })

  test('get-permissions filters unknown groups and defaults known ones to granted', async () => {
    const sim = createDebugSimulator({ permissions: { location: true } })

    await expect(
      request(sim.call, 'get-permissions', { params: ['location', 'camera'] }),
    ).resolves.toEqual({ errcode: 0, errmsg: '', data: { location: true, camera: true } })
    await expect(request(sim.call, 'get-permissions', { params: ['nope'] })).resolves.toEqual({
      errcode: 0,
      errmsg: '',
      data: {},
    })

    // Empty params means "every known group" (contract §3.5): all six answer,
    // scripted values overriding the granted default.
    await expect(request(sim.call, 'get-permissions', { params: [] })).resolves.toEqual({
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
    ).resolves.toEqual({ errcode: 0, errmsg: '', data: { location: true, camera: false } })
    await expect(request(sim.call, 'get-permissions', { params: ['camera'] })).resolves.toEqual({
      errcode: 0,
      errmsg: '',
      data: { camera: false },
    })
  })

  test('open-session validates id and type, then answers success', async () => {
    const sim = createDebugSimulator()

    await expect(request(sim.call, 'open-session')).resolves.toEqual({
      errcode: -1,
      errmsg: 'invalid session-id',
      data: {},
    })
    await expect(
      request(sim.call, 'open-session', { 'session-id': '10100464', 'session-type': 3 }),
    ).resolves.toEqual({ errcode: -1, errmsg: 'invalid session-type', data: {} })
    await expect(
      request(sim.call, 'open-session', { 'session-id': '10100464', 'session-type': 1 }),
    ).resolves.toEqual({ errcode: 0, errmsg: '', data: {} })
  })

  test('navigate-to validates destination and coordinate type', async () => {
    const sim = createDebugSimulator()

    await expect(
      request(sim.call, 'navigate-to', { latitude: 22.6305, coordType: 'gcj02' }),
    ).resolves.toEqual({ errcode: -1, errmsg: 'invalid destination', data: {} })
    await expect(
      request(sim.call, 'navigate-to', { longitude: 114.0668, latitude: 91, coordType: 'gcj02' }),
    ).resolves.toEqual({ errcode: -1, errmsg: 'invalid destination', data: {} })
    await expect(
      request(sim.call, 'navigate-to', {
        longitude: 114.0668,
        latitude: 22.6305,
        coordType: 'bd09',
      }),
    ).resolves.toEqual({ errcode: -1, errmsg: 'invalid coord-type', data: {} })
    await expect(
      request(sim.call, 'navigate-to', {
        longitude: 114.0668,
        latitude: 22.6305,
        coordType: 'gcj02',
      }),
    ).resolves.toEqual({ errcode: 0, errmsg: '', data: {} })
  })

  test('override replaces an answer until cleared; calls are recorded in order', async () => {
    const sim = createDebugSimulator()

    sim.override('open-session', {
      errcode: -1,
      errmsg: 'Unsupported type: open-session',
      data: {},
    })
    await expect(
      request(sim.call, 'open-session', { 'session-id': '7', 'session-type': 1 }),
    ).resolves.toEqual({ errcode: -1, errmsg: 'Unsupported type: open-session', data: {} })

    sim.override('open-session', undefined)
    await expect(
      request(sim.call, 'open-session', { 'session-id': '7', 'session-type': 1 }),
    ).resolves.toEqual({ errcode: 0, errmsg: '', data: {} })

    const calls = sim.state().calls
    expect(calls.map((call) => call.type)).toEqual(['open-session', 'open-session'])
    expect(calls[0]).toMatchObject({ data: { 'session-id': '7', 'session-type': 1 } })
    expect(calls[0]!.at).toBeTypeOf('number')
    sim.resetCalls()
    expect(sim.state().calls).toEqual([])
  })

  test('state exposes clipboard, permissions, and location for assertions', () => {
    const sim = createDebugSimulator({
      clipboard: 'seed',
      permissions: { location: false },
      location: { latitude: 3, longitude: 4 },
    })
    expect(sim.state()).toEqual({
      calls: [],
      clipboard: 'seed',
      permissions: { location: false },
      location: { latitude: 3, longitude: 4 },
    })
  })
})

describe('enableDebugBridge with simulate', () => {
  afterEach(() => {
    resetDebugBridge()
    resetDebugPageParams()
  })

  test('routes simulated protocols to the simulator handle', async () => {
    const sim = enableDebugBridge(undefined, true)

    await expect(request(sim!.call, 'read-clipboard')).resolves.toEqual({
      errcode: 0,
      errmsg: '',
      data: { text: '' },
    })
    expect(sim!.state().calls.map((call) => call.type)).toEqual(['read-clipboard'])
    expect(sim!.state().clipboard).toBe('')
  })

  test('without simulate, no simulator handle comes back', () => {
    expect(enableDebugBridge()).toBeUndefined()
  })
})
