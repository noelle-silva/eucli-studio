import {
  configFilePath,
  nextRevision,
  readClientConfig,
  writeClientConfig,
} from '../engine/config-io.mjs'
import { TestDataError } from '../engine/errors.mjs'
import { registerTopic } from '../engine/registry.mjs'
import { isNonEmptyString, isPlainObject } from '../engine/validation.mjs'

const TOP_LEVEL_KEYS = ['connection', 'projection', 'clientState']
const CONNECTION_FIELDS = ['eucliBoxUrl', 'eucliBoxKey', 'eucliBoxDisconnected']

const SPEC_EXAMPLE = `{
  "connection": { "eucliBoxUrl": "http://127.0.0.1:20000", "eucliBoxKey": "demo-key", "eucliBoxDisconnected": false },
  "projection": { "ui": { "theme": "dark" }, "roleFolders": { "role-1": "研发组" } },
  "clientState": { "tool-work-directory-prompted": true }
}`

function specError(message, cause) {
  return new TestDataError(`${message}\n示例：\n${SPEC_EXAMPLE}`, cause === undefined ? undefined : { cause })
}

function cloneJsonValue(value) {
  if (Array.isArray(value)) return value.map(cloneJsonValue)
  if (isPlainObject(value)) {
    const cloned = {}
    for (const [key, item] of Object.entries(value)) cloned[key] = cloneJsonValue(item)
    return cloned
  }
  return value
}

// 定向注入的合并语义：对象深合并，数组与标量整体覆盖。
function mergeOverride(base, override) {
  if (isPlainObject(base) && isPlainObject(override)) {
    const merged = cloneJsonValue(base)
    for (const [key, value] of Object.entries(override)) {
      merged[key] = key in merged ? mergeOverride(merged[key], value) : cloneJsonValue(value)
    }
    return merged
  }
  return cloneJsonValue(override)
}

function parseSpec(raw) {
  if (!isNonEmptyString(raw)) {
    throw specError('custom-inject 需要 JSON 规格：请通过 --custom-file 或 --custom-json 提供。')
  }

  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw specError(`custom-inject 规格不是合法 JSON：${detail}`, error)
  }
  if (!isPlainObject(parsed)) {
    throw specError('custom-inject 规格必须是 JSON 对象。')
  }

  const unknownKeys = Object.keys(parsed).filter((key) => !TOP_LEVEL_KEYS.includes(key))
  if (unknownKeys.length > 0) {
    throw specError(
      `custom-inject 规格含未知顶层键：${unknownKeys.join('、')}；` +
        `仅允许 ${TOP_LEVEL_KEYS.join('、')}。`,
    )
  }
  for (const key of TOP_LEVEL_KEYS) {
    if (parsed[key] !== undefined && !isPlainObject(parsed[key])) {
      throw specError(`custom-inject 规格的 ${key} 必须是对象。`)
    }
  }

  const hasContent = TOP_LEVEL_KEYS.some(
    (key) => parsed[key] !== undefined && Object.keys(parsed[key]).length > 0,
  )
  if (!hasContent) {
    throw specError(`custom-inject 规格为空：${TOP_LEVEL_KEYS.join('、')} 至少需要一个非空对象。`)
  }
  return parsed
}

function validateConnectionFields(connection) {
  if (connection === undefined) return
  for (const key of Object.keys(connection)) {
    if (!CONNECTION_FIELDS.includes(key)) {
      throw specError(
        `custom-inject 规格的 connection 含未知字段：${key}；仅允许 ${CONNECTION_FIELDS.join('、')}。`,
      )
    }
  }
  if ('eucliBoxUrl' in connection && typeof connection.eucliBoxUrl !== 'string') {
    throw specError('custom-inject 规格的 connection.eucliBoxUrl 必须是字符串。')
  }
  if ('eucliBoxKey' in connection && typeof connection.eucliBoxKey !== 'string') {
    throw specError('custom-inject 规格的 connection.eucliBoxKey 必须是字符串。')
  }
  if ('eucliBoxDisconnected' in connection && typeof connection.eucliBoxDisconnected !== 'boolean') {
    throw specError('custom-inject 规格的 connection.eucliBoxDisconnected 必须是布尔值。')
  }
}

function applyConnection(config, connection) {
  if (connection === undefined) return 0
  if ('eucliBoxUrl' in connection) config.eucliBoxUrl = connection.eucliBoxUrl
  if ('eucliBoxKey' in connection) config.eucliBoxKey = connection.eucliBoxKey
  if ('eucliBoxDisconnected' in connection) config.eucliBoxDisconnected = connection.eucliBoxDisconnected
  return Object.keys(connection).length
}

export const customInjectTopic = {
  name: 'custom-inject',
  category: 'custom',
  description: '参数化定向手调注入：按 JSON 规格覆写连接态并深合并投影与本地状态',
  standaloneRaw: false,
  generate(context) {
    const spec = parseSpec(context.customSpecRaw)
    validateConnectionFields(spec.connection)

    const existing = readClientConfig(context.outDir)
    if (existing === null) {
      throw new TestDataError(`custom-inject 主题要求客户端配置已存在：${configFilePath(context.outDir)}`)
    }

    const nextConfig = { ...existing }
    const connectionFields = applyConnection(nextConfig, spec.connection)
    const projectionProvided = spec.projection !== undefined
    const clientStateProvided = spec.clientState !== undefined

    if (projectionProvided) {
      nextConfig.projection = mergeOverride(existing.projection, spec.projection)
    }
    if (clientStateProvided) {
      nextConfig.clientState = mergeOverride(existing.clientState, spec.clientState)
    }
    if (projectionProvided || clientStateProvided) {
      nextConfig.projection = {
        ...nextConfig.projection,
        revision: nextRevision(nextConfig.projection.revision, context.baseTimeMs),
      }
    }

    writeClientConfig(context.outDir, nextConfig)

    const appliedSections = []
    if (connectionFields > 0) appliedSections.push('connection')
    if (projectionProvided) appliedSections.push('projection')
    if (clientStateProvided) appliedSections.push('clientState')

    return {
      counts: {
        connectionFields,
        projectionKeys: projectionProvided ? Object.keys(spec.projection).length : 0,
        clientStateKeys: clientStateProvided ? Object.keys(spec.clientState).length : 0,
      },
      notes: [`已定向注入：${appliedSections.join('、')}`],
    }
  },
}

registerTopic(customInjectTopic)
