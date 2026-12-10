import { registerPreset } from './engine/registry.mjs'

// 自由叠层封装：预设只声明「主题组合 + 主题缺省值」，
// 不携带任何生成逻辑，具体产物完全由被引用的主题原子负责。
// fresh-onboarding 已在 engine/registry.mjs 预注册，这里只登记新增三套。

registerPreset({
  name: 'connected-ready',
  description: '连接指定 eucli-box 并铺设完整偏好投影、引导标记与壁纸资产',
  topics: ['connection', 'preferences'],
})

registerPreset({
  name: 'disconnected',
  description: '保留连接地址与钥匙但处于主动断连挂起态',
  topics: ['connection', 'preferences'],
  defaults: { disconnected: true },
})

registerPreset({
  name: 'stress-layout',
  description: '连接与偏好之上叠加大规模侧栏分组与活跃会话投影',
  topics: ['connection', 'preferences', 'bulk-layout'],
})
