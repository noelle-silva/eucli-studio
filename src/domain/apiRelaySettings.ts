// API 中转设置的纯领域模型。
//
// 只承载可独立测试的派生计算：中转 Key 视图归一化与状态、长期端口选取、
// 各协议 Base URL 构造、暴露模型目录派生与有效期表单转换。
// 不依赖 UI / React / Tauri，也不持有任何命令式定时器。
import type { PersistentPort } from './accessSettings'

// ---------------------------------------------------------------------------
// 中转 Key：视图归一化与状态
// ---------------------------------------------------------------------------

export type RelayKeyView = {
  id: string
  name: string
  enabled: boolean
  expiresAt: string | null
  createdAt: string
  lastUsedAt: string | null
}

export type RelayKeyCreated = {
  id: string
  name: string
  plainKey: string
  expiresAt: string | null
  createdAt: string
}

export type RelayKeyStatus = 'active' | 'disabled' | 'expired'

export function normalizeRelayKeyView(value: unknown): RelayKeyView {
  const source = objectValue(value)
  return {
    id: text(source.id),
    name: text(source.name),
    enabled: source.enabled === true,
    expiresAt: optionalText(source.expiresAt),
    createdAt: text(source.createdAt),
    lastUsedAt: optionalText(source.lastUsedAt),
  }
}

export function normalizeRelayKeyCreated(value: unknown): RelayKeyCreated {
  const source = objectValue(value)
  return {
    id: text(source.id),
    name: text(source.name),
    plainKey: text(source.plainKey),
    expiresAt: optionalText(source.expiresAt),
    createdAt: text(source.createdAt),
  }
}

/** 无过期时间视为永不过期；无法解析的时间按已过期处理，避免失效 Key 被误放行。 */
export function isRelayKeyExpired(key: Pick<RelayKeyView, 'expiresAt'>, nowMs: number = Date.now()): boolean {
  if (key.expiresAt == null) return false
  const expiresAtMs = Date.parse(key.expiresAt)
  if (Number.isNaN(expiresAtMs)) return true
  return expiresAtMs <= nowMs
}

/** 停用状态优先于过期状态：被停用的 Key 无论是否到期都不可用。 */
export function relayKeyStatus(
  key: Pick<RelayKeyView, 'enabled' | 'expiresAt'>,
  nowMs?: number,
): RelayKeyStatus {
  if (!key.enabled) return 'disabled'
  if (isRelayKeyExpired(key, nowMs)) return 'expired'
  return 'active'
}

const RELAY_KEY_STATUS_LABELS: Record<RelayKeyStatus, string> = {
  active: '已启用',
  disabled: '已停用',
  expired: '已过期',
}

export function relayKeyStatusLabel(
  key: Pick<RelayKeyView, 'enabled' | 'expiresAt'>,
  nowMs?: number,
): string {
  return RELAY_KEY_STATUS_LABELS[relayKeyStatus(key, nowMs)]
}

// ---------------------------------------------------------------------------
// 长期端口选取与协议 Base URL 构造
// ---------------------------------------------------------------------------

export type RelayProtocolEndpoint = {
  protocol: 'openai' | 'anthropic'
  label: string
  baseUrl: string
  endpointHint: string
  modelsEndpoint: string
  authHeaderHint: string
}

const RELAY_FALLBACK_PROTOCOL = 'http:'
const RELAY_FALLBACK_HOSTNAME = '127.0.0.1'
const RELAY_PORT_MIN = 1
const RELAY_PORT_MAX = 65535

export function runningRelayPorts(ports: readonly PersistentPort[]): PersistentPort[] {
  return ports.filter(
    (port) =>
      port.actualState === 'running'
      && Number.isInteger(port.port)
      && port.port >= RELAY_PORT_MIN
      && port.port <= RELAY_PORT_MAX,
  )
}

export function selectDefaultRelayPort(
  ports: readonly PersistentPort[],
  selectedPortId?: string,
): PersistentPort | null {
  const running = runningRelayPorts(ports)
  const targetId = String(selectedPortId ?? '').trim()
  if (targetId) {
    const selected = running.find((port) => port.id === targetId)
    if (selected) return selected
  }
  return running[0] ?? null
}

/**
 * 以业务端连接地址的协议与主机名为源，拼出指定长期端口的服务根地址。
 * 空地址或无法解析时回退到本机回环地址，保证 UI 始终有可复制的形态。
 */
export function buildRelayOrigin(eucliBoxUrl: string | undefined, portNumber: number): string {
  const parts = resolveRelayOriginParts(eucliBoxUrl)
  return `${parts.protocol}//${formatOriginHostname(parts.hostname)}:${portNumber}`
}

export function buildRelayEndpoints(
  eucliBoxUrl: string | undefined,
  port: Pick<PersistentPort, 'port'>,
): RelayProtocolEndpoint[] {
  const origin = buildRelayOrigin(eucliBoxUrl, port.port)
  return [
    {
      protocol: 'openai',
      label: 'OpenAI 兼容（Chat Completions）',
      baseUrl: `${origin}/v1`,
      endpointHint: `${origin}/v1/chat/completions`,
      modelsEndpoint: `${origin}/v1/models`,
      authHeaderHint: 'Authorization: Bearer <中转 Key>',
    },
    {
      protocol: 'anthropic',
      label: 'Anthropic Messages',
      // Anthropic SDK 与 Claude Code 会在 Base URL 后自动拼接 /v1/messages。
      baseUrl: origin,
      endpointHint: `${origin}/v1/messages`,
      modelsEndpoint: `${origin}/v1/models`,
      authHeaderHint: 'x-api-key: <中转 Key> 或 Authorization: Bearer <中转 Key>',
    },
  ]
}

function resolveRelayOriginParts(eucliBoxUrl: string | undefined): {
  protocol: 'http:' | 'https:'
  hostname: string
} {
  const fallback = { protocol: RELAY_FALLBACK_PROTOCOL, hostname: RELAY_FALLBACK_HOSTNAME } as const
  const raw = String(eucliBoxUrl ?? '').trim()
  if (!raw) return fallback
  try {
    const url = new URL(raw)
    return {
      protocol: url.protocol === 'https:' ? 'https:' : 'http:',
      hostname: url.hostname || RELAY_FALLBACK_HOSTNAME,
    }
  } catch {
    return fallback
  }
}

/** WHATWG URL 会保留 IPv6 方括号；这里兜底只有裸 IPv6 主机名时补上括号。 */
function formatOriginHostname(hostname: string): string {
  if (!hostname.includes(':')) return hostname
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname : `[${hostname}]`
}

// ---------------------------------------------------------------------------
// 暴露模型 ID 派生（与 eucli-box/src/api-relay-system/catalog.go 1:1 对齐）
// ---------------------------------------------------------------------------

export type ExposedRelayModel = {
  id: string
  kind: 'group' | 'provider'
  ownerLabel: string
  modelLabel: string
}

/**
 * 按中转目录规则展开可用模型 ID：模型组在前、供应商在后。
 * 模型 ID 不做任何分隔符切分，注册 ID 本身可能包含 "/" 或 ":"。
 * 非法输入一律安全跳过，不抛异常。
 */
export function deriveExposedRelayModels(
  modelGroups: readonly any[],
  providers: readonly any[],
): ExposedRelayModel[] {
  const models: ExposedRelayModel[] = []

  if (Array.isArray(modelGroups)) {
    for (const group of modelGroups) {
      const groupName = text(group?.name)
      if (!groupName || !Array.isArray(group?.models)) continue
      for (const model of group.models) {
        const modelId = text(model?.id)
        if (!modelId || !Array.isArray(model?.members) || model.members.length === 0) continue
        models.push({
          id: `group/${groupName}/${modelId}`,
          kind: 'group',
          ownerLabel: groupName,
          modelLabel: modelId,
        })
      }
    }
  }

  if (Array.isArray(providers)) {
    for (const provider of providers) {
      const providerName = text(provider?.name)
      if (!providerName || !Array.isArray(provider?.registeredModels)) continue
      for (const registered of provider.registeredModels) {
        const modelId = text(registered?.id)
        if (!modelId || !text(registered?.sourceModelId)) continue
        models.push({
          id: `provider/${providerName}/${modelId}`,
          kind: 'provider',
          ownerLabel: providerName,
          modelLabel: modelId,
        })
      }
    }
  }

  return models
}

// ---------------------------------------------------------------------------
// 有效期表单转换（<input type="datetime-local"> 使用本地时间）
// ---------------------------------------------------------------------------

const DATETIME_LOCAL_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/

/** 将 ISO 时间字符串转为 datetime-local 所需的本地时间 YYYY-MM-DDTHH:mm；空值或非法值返回 ''。 */
export function formatRelayExpirationInput(isoString: string | null | undefined): string {
  const raw = String(isoString ?? '').trim()
  if (!raw) return ''
  const timestamp = Date.parse(raw)
  if (Number.isNaN(timestamp)) return ''
  const date = new Date(timestamp)
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${year}-${month}-${day}T${hours}:${minutes}`
}

/**
 * 将 datetime-local 值按本地时区解析为 UTC ISO 字符串；空值或非法时间返回 null。
 * 逐字段回读校验，拒绝 2 月 30 日这类会被 Date 静默进位的非法日历时间。
 */
export function parseRelayExpirationInput(
  localDateTimeValue: string | null | undefined,
): string | null {
  const raw = String(localDateTimeValue ?? '').trim()
  if (!raw) return null
  const match = DATETIME_LOCAL_PATTERN.exec(raw)
  if (!match) return null

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, millisecondText] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const hours = Number(hourText)
  const minutes = Number(minuteText)
  const seconds = secondText ? Number(secondText) : 0
  const milliseconds = millisecondText ? Number(millisecondText.padEnd(3, '0')) : 0

  const date = new Date(0)
  date.setFullYear(year, month - 1, day)
  date.setHours(hours, minutes, seconds, milliseconds)
  const isValid =
    date.getFullYear() === year
    && date.getMonth() === month - 1
    && date.getDate() === day
    && date.getHours() === hours
    && date.getMinutes() === minutes
    && date.getSeconds() === seconds
    && date.getMilliseconds() === milliseconds
  return isValid ? date.toISOString() : null
}

// ---------------------------------------------------------------------------
// 通用容错工具
// ---------------------------------------------------------------------------

function objectValue(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

function text(value: unknown): string {
  return String(value ?? '').trim()
}

function optionalText(value: unknown): string | null {
  const normalized = text(value)
  return normalized === '' ? null : normalized
}
