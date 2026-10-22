---
title: 内置协议
sidebar:
  order: 40
---

Vois / Weila 应用提供以下内置协议：

```ts
import '@vois/webview-bridge/vois'
```

导入后即可使用：

```ts
bridge.send('close-page')
const result = await bridge.request('wechat-app-prepay', data)
```

这些协议都跑在 `uniBridgeCall` 通道上，只有请求/应答：没有原生 → H5 的事件或
推送；旧构建不认识的协议会回 `errcode: -1`、`errmsg: "Unsupported type: <type>"`。
把它当作「这个构建做不到」，走降级路径，不要去探测版本号。

| 协议                | 模式    | 首个可用版本                  |
| ------------------- | ------- | ----------------------------- |
| `close-page`        | send    | Android 5.0.4                 |
| `get-page-params`   | request | Android 5.0.4                 |
| `wechat-app-prepay` | request | Android 5.0.4                 |
| `ios-app-prepay`    | request | iOS，未验证 —— 暂不要依赖     |
| `start-location`    | request | Android 5.0.8，build 10151723 |
| `get-location`      | request | Android 5.0.8，build 10151723 |
| `get-permissions`   | request | Android 5.0.8，build 10191150 |
| `write-clipboard`   | request | Android 5.0.8，build 10201402 |
| `read-clipboard`    | request | Android 5.0.8，build 10201402 |

### close-page

关闭当前 WebView 页面。发完即止：没有 `callbackName`，也没有应答需要等待。

```ts
bridge.send('close-page')
```

### get-page-params

读取原生注入的页面参数（扁平标量映射，如 `login-id`、`device-type`、`lang` 等）。

```ts
// access-token 也是页面参数，按名字请求即可。
const result = await bridge.request('get-page-params', {
  page: 'settings',
  params: ['access-token'],
})

if (result.errcode === 0) {
  const token = result.data?.['access-token'] ?? ''
}
```

`page` 只用于原生日志，可以不给。`params` 在本包里是必填（原生本身允许省略）：
空列表等于索取原生注入的全部键，其中包含 `access-token`，页面不该顺手这么做。

### start-location

在手机本身（不是子设备）上开一个有时限的 GPS 会话。原生会把 `interval` 钳到
至少 5000 ms、`time` 钳进 [15000, 60000] ms，并在应答里回显生效值；按返回的
间隔轮询 `get-location`，并在会话到期前重新发 `start-location` 续期。

```ts
const session = await bridge.request('start-location', { interval: 5000, time: 30000 })

if (session.errcode === 0) {
  const { interval = 5000, time = 30000 } = session.data ?? {}
  // 每 `interval` 轮询一次 get-location，在 `time` 到期前续期。
}
```

没有 stop 协议：会话到期自动停止。权限弹窗挂起期间再发 `start-location` 会得到
`errcode: -1` 和精确字符串 `errmsg: 'location permission request in progress'`；
用户拒绝则是 `errcode: 1001`。

### get-location

读取当前会话内最后一次定位。只读：不会启动定位，也不会延长会话。没有会话时回
`errcode: -1`（`location not running`）；还没拿到第一帧时回 `errcode: 0` 且
`data.location: null`。

```ts
const fix = await bridge.request('get-location', {})

if (fix.errcode === 0 && fix.data?.location) {
  const { latitude, longitude } = fix.data.location
}
```

`data.coordType` 在国内包是 `gcj02`。坐标不做转换：若回的是 `wgs84`，调用方必须
先做偏移再画到 GCJ-02 地图上。

### get-permissions

权限组的纯查询：不弹窗、不阻塞。

```ts
const permissions = await bridge.request('get-permissions', { params: ['location'] })

if (permissions.data?.location === false) {
  // 展示「去设置」引导；缺失的键表示「不知道」，不是「拒绝」。
}
```

已知组名：`location`、`background-location`、`audio-recording`、`camera`、
`nearby-devices`、`notification`。未知组名会被省略而不是回 `false`，所以不要
把缺失的键当成拒绝。

### write-clipboard

由原生写入系统剪贴板。`sensitive` 在 Android 13+ 上把剪贴内容标记为敏感、预览
中隐藏；旧构建忽略该字段。

```ts
const written = await bridge.request('write-clipboard', { text: '861490079048881' })

if (written.errcode !== 0) {
  // 回落到 navigator.clipboard，再回落到临时选区。
}
```

没有该协议的构建会回 `errcode: -1`、`errmsg: 'Unsupported type: write-clipboard'`
—— 与「写入被拒」无法区分，两者含义相同：走网页路径。

### read-clipboard

读取当前剪贴板文本。`data.text` 永远是字符串；剪贴板为空或不可读时是 `''`。
第一方应用暂未调用；iOS 上读取可能触发系统粘贴提示。

```ts
const clip = await bridge.request('read-clipboard', {})
const text = clip.data?.text ?? ''
```

### wechat-app-prepay

发起微信 App 支付（Android）。字段名以原生实际读取的为准：是 `prepayid`，不是
`prepay_id`。原生不签名，微信 app id 由 App 自己提供，所以 `appid` 只是兼容字段，
会被忽略。

```ts
const result = await bridge.request('wechat-app-prepay', {
  partnerid: '...',
  prepayid: '...',
  noncestr: '...',
  timestamp: 1234567890,
  sign: '...',
})
```

待处理的支付以 `prepayid` 为键，应答可能在很久之后才到（用户从微信返回后）：
页面要保持存活，并在应答到达时重新读自己的状态。缺必填字段时原生回
`Missing: <字段列表>`。

### ios-app-prepay

发起应用内购买请求（iOS）。真实字段、响应形状和 StoreKit 完成时机都还没在真机
上验证；在确认之前请把它当作不可用。

```ts
const result = await bridge.request('ios-app-prepay', {
  product_id: 'vip',
  product_name: 'VIP 月卡',
  product_desc: '...',
  amount: 1990,
  currency: 'CNY',
})
```

完整接口定义可在包源码中查看。
