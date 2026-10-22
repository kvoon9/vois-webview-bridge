---
title: Built-in Protocols
sidebar:
  order: 40
---

The Vois / Weila application provides the following built-in protocols:

```ts
import '@vois/webview-bridge/vois'
```

After importing, the protocols become available:

```ts
bridge.send('close-page')
const result = await bridge.request('wechat-app-prepay', data)
```

Standing on the `uniBridgeCall` channel means every call is a request/answer:
there is no native → H5 event or push, and a protocol an older build does not
know answers `errcode: -1`, `errmsg: "Unsupported type: <type>"`. Treat that
answer as "this build cannot do it" and fall back, rather than probing a version
number.

| Protocol            | Mode    | First shipped in                          |
| ------------------- | ------- | ----------------------------------------- |
| `close-page`        | send    | Android 5.0.4                             |
| `get-page-params`   | request | Android 5.0.4                             |
| `wechat-app-prepay` | request | Android 5.0.4                             |
| `ios-app-prepay`    | request | iOS, unverified — do not depend on it yet |
| `start-location`    | request | Android 5.0.8, build 10151723             |
| `get-location`      | request | Android 5.0.8, build 10151723             |
| `get-permissions`   | request | Android 5.0.8, build 10191150             |
| `write-clipboard`   | request | Android 5.0.8, build 10201402             |
| `read-clipboard`    | request | Android 5.0.8, build 10201402             |

### close-page

Closes the current WebView page. Fire-and-forget: there is no `callbackName` and
no answer to wait for.

```ts
bridge.send('close-page')
```

### get-page-params

Reads native-injected page parameters as a flat map of scalars (`login-id`, `device-type`, `lang`, …).

```ts
// The access token is a page parameter; ask for it by name.
const result = await bridge.request('get-page-params', {
  page: 'settings',
  params: ['access-token'],
})

if (result.errcode === 0) {
  const token = result.data?.['access-token'] ?? ''
}
```

`page` is informational — native logs it and otherwise ignores it. `params` is
required here even though native treats it as optional: an empty list asks for
every key, `access-token` included, which no page should do by accident.

### start-location

Opens a bounded GPS session on the phone itself (not a bound device). Native
clamps `interval` to at least 5000 ms and `time` into [15000, 60000] ms, and
echoes the effective values; poll `get-location` at the returned interval and
re-send `start-location` before the session expires.

```ts
const session = await bridge.request('start-location', { interval: 5000, time: 30000 })

if (session.errcode === 0) {
  const { interval = 5000, time = 30000 } = session.data ?? {}
  // Poll get-location every `interval` and renew shortly before `time` elapses.
}
```

There is no stop protocol: the session simply expires. While a permission dialog
is pending, another `start-location` answers `errcode: -1` with the exact
`errmsg: 'location permission request in progress'`; a denied permission answers
`errcode: 1001`.

### get-location

Reads the last fix of the live session. Read-only: it never starts positioning or
extends the session. Without a session it answers `errcode: -1`
(`location not running`); before the first fix it answers `errcode: 0` with
`data.location: null`.

```ts
const fix = await bridge.request('get-location', {})

if (fix.errcode === 0 && fix.data?.location) {
  const { latitude, longitude } = fix.data.location
}
```

`data.coordType` is `gcj02` for the CN build. Coordinates are not converted, so a
`wgs84` answer must be offset by the caller before it is drawn over a GCJ-02 map.

### get-permissions

Pure query of permission groups: it never raises a dialog and never blocks.

```ts
const permissions = await bridge.request('get-permissions', { params: ['location'] })

if (permissions.data?.location === false) {
  // Show the "open settings" guidance; a missing key means unknown, not denied.
}
```

Known groups: `location`, `background-location`, `audio-recording`, `camera`,
`nearby-devices`, `notification`. Unknown names are omitted from the answer
instead of being reported as `false`, so never read a missing key as a refusal.

### write-clipboard

Writes the system clipboard from native. `sensitive` marks the clip on Android
13+ so its preview stays hidden; older builds ignore it.

```ts
const written = await bridge.request('write-clipboard', { text: '861490079048881' })

if (written.errcode !== 0) {
  // Fall back to navigator.clipboard, then to a temporary selection.
}
```

A build without this protocol answers `errcode: -1` with
`errmsg: 'Unsupported type: write-clipboard'` — indistinguishable from a refusal,
and both mean the same thing: use the web path.

### read-clipboard

Reads the current clipboard text. `data.text` is always a string, `''` when the
clip is empty or unreadable. There is no caller in the first-party app yet;
reading may raise the system paste banner on iOS.

```ts
const clip = await bridge.request('read-clipboard', {})
const text = clip.data?.text ?? ''
```

### wechat-app-prepay

Initiates a WeChat app payment (Android). Field names are the ones native reads:
`prepayid`, not `prepay_id`. Native signs nothing and supplies its own WeChat app
id, so `appid` is accepted but ignored.

```ts
const result = await bridge.request('wechat-app-prepay', {
  partnerid: '...',
  prepayid: '...',
  noncestr: '...',
  timestamp: 1234567890,
  sign: '...',
})
```

A pending payment is keyed by `prepayid`, and the answer can arrive long after
the request (after the user returns from WeChat): keep the page alive and
re-read its own state on the answer. Native answers `Missing: <fields>` when a
required field is absent.

### ios-app-prepay

Initiates an in-app purchase request (on iOS). The real field set, response shape
and StoreKit completion semantics are still unverified on device; treat this
protocol as unavailable until that is confirmed.

```ts
const result = await bridge.request('ios-app-prepay', {
  product_id: 'vip',
  product_name: 'VIP Monthly',
  product_desc: '...',
  amount: 1990,
  currency: 'CNY',
})
```

Complete interface definitions are available in the package source.
