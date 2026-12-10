import fs from 'node:fs'
import path from 'node:path'
import { writeJsonAtomic } from './atomic-file.mjs'
import { TestDataError } from './errors.mjs'
import { assertPlainObject, isNonEmptyString } from './validation.mjs'

export const CLIENT_CONFIG_FILE = 'eucli-studio-client-config.json'

function normalizeStringMap(value, label) {
  if (value === undefined || value === null) return {}
  assertPlainObject(value, label)
  const normalized = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string') {
      throw new TestDataError(`${label} 中键「${key}」的值必须是字符串`)
    }
    normalized[key] = item
  }
  return normalized
}

function normalizeObjectMap(value, label) {
  if (value === undefined || value === null) return {}
  assertPlainObject(value, label)
  return { ...value }
}

function normalizeStringArray(value, label) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    throw new TestDataError(`${label} 必须是字符串数组`)
  }
  return value.map((item, index) => {
    if (typeof item !== 'string') {
      throw new TestDataError(`${label}[${index}] 必须是字符串`)
    }
    return item
  })
}

function normalizeTimestamp(value, label) {
  if (value === undefined || value === null) return 0
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TestDataError(`${label} 必须是非负安全整数`)
  }
  return value
}

export function configFilePath(outDir) {
  if (!isNonEmptyString(outDir)) {
    throw new TestDataError('输出目录不能为空')
  }
  return path.join(outDir, CLIENT_CONFIG_FILE)
}

// 偏好版本严格单调推进，与 Go 侧 nextRevision 的语义保持一致。
export function nextRevision(current, at) {
  if (!Number.isSafeInteger(current)) {
    throw new TestDataError('nextRevision 的 current 必须是安全整数')
  }
  if (!Number.isSafeInteger(at)) {
    throw new TestDataError('nextRevision 的 at 必须是安全整数')
  }
  let next = at
  if (next <= current) next = current + 1
  if (next <= 0) next = 1
  if (!Number.isSafeInteger(next)) {
    throw new TestDataError('nextRevision 自增结果超出安全整数范围')
  }
  return next
}

// 规范化客户端配置：字段名与 backend-go/config.go 的 clientConfig 完全对齐，
// 并保证 projection 的各容器字段完整且非 null。
export function normalizeClientConfig(raw) {
  assertPlainObject(raw, '客户端配置')

  const rawProjection = raw.projection === undefined || raw.projection === null ? {} : raw.projection
  assertPlainObject(rawProjection, '客户端配置 projection')

  const eucliBoxUrl = raw.eucliBoxUrl === undefined ? '' : raw.eucliBoxUrl
  if (typeof eucliBoxUrl !== 'string') {
    throw new TestDataError('客户端配置 eucliBoxUrl 必须是字符串')
  }
  const eucliBoxKey = raw.eucliBoxKey === undefined ? '' : raw.eucliBoxKey
  if (typeof eucliBoxKey !== 'string') {
    throw new TestDataError('客户端配置 eucliBoxKey 必须是字符串')
  }
  const eucliBoxDisconnected = raw.eucliBoxDisconnected === undefined ? false : raw.eucliBoxDisconnected
  if (typeof eucliBoxDisconnected !== 'boolean') {
    throw new TestDataError('客户端配置 eucliBoxDisconnected 必须是布尔值')
  }

  const rawClientState = raw.clientState === undefined || raw.clientState === null ? {} : raw.clientState
  assertPlainObject(rawClientState, '客户端配置 clientState')

  return {
    eucliBoxUrl: eucliBoxUrl.trim().replace(/\/+$/u, ''),
    eucliBoxKey: eucliBoxKey.trim(),
    eucliBoxDisconnected,
    projection: {
      updatedAt: normalizeTimestamp(rawProjection.updatedAt, 'projection.updatedAt'),
      revision: normalizeTimestamp(rawProjection.revision, 'projection.revision'),
      ui: normalizeObjectMap(rawProjection.ui, 'projection.ui'),
      settings: normalizeObjectMap(rawProjection.settings, 'projection.settings'),
      groupOrder: normalizeStringArray(rawProjection.groupOrder, 'projection.groupOrder'),
      roleFolders: normalizeStringMap(rawProjection.roleFolders, 'projection.roleFolders'),
      groupFolders: normalizeStringMap(rawProjection.groupFolders, 'projection.groupFolders'),
      providerFolders: normalizeStringMap(rawProjection.providerFolders, 'projection.providerFolders'),
      modelGroupFolders: normalizeStringMap(rawProjection.modelGroupFolders, 'projection.modelGroupFolders'),
      activeChatByRole: normalizeStringMap(rawProjection.activeChatByRole, 'projection.activeChatByRole'),
      activeChatByGroup: normalizeStringMap(rawProjection.activeChatByGroup, 'projection.activeChatByGroup'),
    },
    clientState: { ...rawClientState },
  }
}

// 全新引导态的客户端配置：未配置连接信息，projection 容器完整为空。
// 展示用时间戳与偏好版本由确定性基准时间派生，绝不使用当前时钟。
export function defaultClientConfig(baseTimeMs) {
  if (!Number.isSafeInteger(baseTimeMs)) {
    throw new TestDataError('defaultClientConfig 的 baseTimeMs 必须是安全整数')
  }
  return normalizeClientConfig({
    eucliBoxUrl: '',
    eucliBoxKey: '',
    eucliBoxDisconnected: false,
    projection: {
      updatedAt: baseTimeMs,
      revision: nextRevision(0, baseTimeMs),
    },
    clientState: {},
  })
}

// 读取并规范化配置；文件不存在时返回 null，交由调用方决定是否属于错误。
export function readClientConfig(outDir) {
  const filePath = configFilePath(outDir)
  let payload
  try {
    payload = fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw new TestDataError(`读取客户端配置失败：${filePath}`, { cause: error })
  }

  let parsed
  try {
    parsed = JSON.parse(payload)
  } catch (error) {
    throw new TestDataError(`客户端配置不是合法 JSON：${filePath}`, { cause: error })
  }
  return normalizeClientConfig(parsed)
}

// 原子落盘：两空格缩进 + 尾换行，与 Go 侧 json.MarshalIndent 输出一致。
export function writeClientConfig(outDir, config) {
  const normalized = normalizeClientConfig(config)
  writeJsonAtomic(configFilePath(outDir), normalized, { mode: 0o600 })
  return normalized
}
