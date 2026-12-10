import {
  configFilePath,
  readClientConfig,
  writeClientConfig,
} from '../engine/config-io.mjs'
import { TestDataError } from '../engine/errors.mjs'
import { registerTopic } from '../engine/registry.mjs'
import { isNonEmptyString } from '../engine/validation.mjs'

export const PLACEHOLDER_BOX_URL = 'http://127.0.0.1:19001'

function resolveBoxUrl(context) {
  if (!isNonEmptyString(context.boxUrl)) {
    return { url: PLACEHOLDER_BOX_URL, isPlaceholder: true }
  }
  return { url: context.boxUrl.trim().replace(/\/+$/u, ''), isPlaceholder: false }
}

function resolveBoxKey(context) {
  if (isNonEmptyString(context.boxKey)) {
    return { key: context.boxKey.trim(), isPlaceholder: false }
  }
  return { key: `td-studio-placeholder-key-${context.seed}`, isPlaceholder: true }
}

// 连接态主题只改三个连接字段，projection 与 clientState 原样保留，
// 因此 --append 追加连接信息不会冲掉既有偏好与本地状态。
export const connectionTopic = {
  name: 'connection',
  category: 'curated',
  description: '参数化连接态：写入 eucli-box 地址、密钥与挂起标记',
  standaloneRaw: false,
  generate(context) {
    const existing = readClientConfig(context.outDir)
    if (existing === null) {
      throw new TestDataError(`connection 主题要求客户端配置已存在：${configFilePath(context.outDir)}`)
    }

    const boxUrl = resolveBoxUrl(context)
    const boxKey = resolveBoxKey(context)
    const disconnected = Boolean(context.disconnected || context.state?.presetDefaults?.disconnected)

    writeClientConfig(context.outDir, {
      ...existing,
      eucliBoxUrl: boxUrl.url,
      eucliBoxKey: boxKey.key,
      eucliBoxDisconnected: disconnected,
    })

    const notes = []
    if (boxUrl.isPlaceholder) {
      notes.push(
        `未提供 --box-url，使用占位地址 ${PLACEHOLDER_BOX_URL}；` +
          '联调真机请传 --box-url 指向 eucli-box 隔离实例',
      )
    }
    if (boxKey.isPlaceholder) {
      notes.push(`未提供 --box-key，使用确定性占位密钥 td-studio-placeholder-key-${context.seed}`)
    }
    return { counts: { url: 1, key: 1, disconnected: 1 }, notes }
  },
}

registerTopic(connectionTopic)
