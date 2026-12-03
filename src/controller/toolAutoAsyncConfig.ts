import { now } from '../core/utils'
import { refreshScopes } from '../domain/uiRefreshScope'

// 工具自动转异步的边界与业务端保持一致：1 秒 ~ 1 小时，默认 15 秒。
// 客户端只做输入合法性提示，配置事实与最终裁决都在业务端。
export const TOOL_AUTO_ASYNC_TIMEOUT_LIMITS = {
  // 秒是用户输入单位，业务端存毫秒。
  minSeconds: 1,
  maxSeconds: 3600,
  defaultSeconds: 15,
} as const

// 本控制器的变更只影响这一个实体域：发地址通知，不发全局广播。
const TOOL_AUTO_ASYNC_REFRESH_SCOPE = refreshScopes.entities('toolAutoAsyncConfig')

const CONFIG_PATH = '/api/tools/auto-async/config'
// 配置读回来一分钟内复用，避免每次切回设置页都重新请求。
const REFRESH_TTL_MS = 60 * 1000

// createToolAutoAsyncConfigController 是「会话设置 - 工具自动转异步」的视窗：
// 配置事实与机制全在业务端，本控制器只负责读取、编辑草稿与保存。
export function createToolAutoAsyncConfigController(deps: {
  getState: () => any
  netRequest: (req: any) => Promise<any>
  emitScope: (scope: string) => void
  showToast?: (msg: string) => void
}) {
  const notify = () => deps.emitScope(TOOL_AUTO_ASYNC_REFRESH_SCOPE)

  function currentBox() {
    const state = deps.getState()
    const raw = state.toolAutoAsyncConfig
    const box = raw && typeof raw === 'object' ? raw : {}
    return { state, box: { ...defaultToolAutoAsyncConfigState(), ...box } }
  }

  function patchBox(patch: Record<string, any>) {
    const { state, box } = currentBox()
    state.toolAutoAsyncConfig = { ...box, ...patch }
  }

  async function refreshToolAutoAsyncConfig(force = false) {
    const { box } = currentBox()
    const age = now() - Number(box.fetchedAt || 0)
    if (!force && box.value && age < REFRESH_TTL_MS) return box.value

    patchBox({ loading: true, error: '' })
    notify()

    try {
      const response = await deps.netRequest({ method: 'GET', path: CONFIG_PATH })
      const status = Number(response?.status || 0)
      if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`)
      const value = normalizeToolAutoAsyncConfig(response?.body)
      patchBox({ loading: false, error: '', value, draft: draftFromConfig(value), fetchedAt: now() })
      return value
    } catch (e: any) {
      const error = String(e?.message || e || '加载工具自动转异步配置失败')
      patchBox({ loading: false, error })
      deps.showToast?.(error)
      return null
    } finally {
      notify()
    }
  }

  function setToolAutoAsyncConfigDraft(fieldRaw: any, value: any) {
    const field = String(fieldRaw || '').trim()
    if (!isDraftField(field)) return
    const { box } = currentBox()
    patchBox({ draft: { ...defaultDraft(), ...(box.draft || {}), [field]: value }, saveError: '' })
    notify()
  }

  function resetToolAutoAsyncConfigDraftToDefaults() {
    patchBox({ draft: draftFromConfig(defaultToolAutoAsyncConfig()), saveError: '' })
    notify()
  }

  async function saveToolAutoAsyncConfig() {
    const { box } = currentBox()
    let config: any
    try {
      config = configFromDraft(box.draft)
    } catch (e: any) {
      const error = String(e?.message || e || '工具自动转异步配置无效')
      patchBox({ saveError: error })
      deps.showToast?.(error)
      notify()
      return false
    }

    patchBox({ saving: true, saveError: '' })
    notify()
    try {
      const response = await deps.netRequest({ method: 'PUT', path: CONFIG_PATH, body: config })
      const status = Number(response?.status || 0)
      if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`)
      const value = normalizeToolAutoAsyncConfig(response?.body)
      patchBox({ saving: false, saveError: '', value, draft: draftFromConfig(value), fetchedAt: now() })
      deps.showToast?.('工具自动转异步配置已保存')
      return true
    } catch (e: any) {
      const error = String(e?.message || e || '保存工具自动转异步配置失败')
      patchBox({ saving: false, saveError: error })
      deps.showToast?.(error)
      return false
    } finally {
      notify()
    }
  }

  return {
    refreshToolAutoAsyncConfig,
    setToolAutoAsyncConfigDraft,
    resetToolAutoAsyncConfigDraftToDefaults,
    saveToolAutoAsyncConfig,
  }
}

export function defaultToolAutoAsyncConfigState() {
  const value = defaultToolAutoAsyncConfig()
  return {
    loading: false,
    error: '',
    saving: false,
    saveError: '',
    value,
    draft: draftFromConfig(value),
    fetchedAt: 0,
  }
}

// normalizeToolAutoAsyncConfig 把业务端回执归一成客户端读数：
// 开关缺省为开（与业务端默认一致），秒数越界夹到边界，界面不显示不可提交的值。
export function normalizeToolAutoAsyncConfig(value: any) {
  const source = value && typeof value === 'object' ? value : {}
  return {
    enabled: source.enabled !== false,
    timeoutMs: normalizeTimeoutMs(Number(source.timeoutMs)),
    updatedAt: source.updatedAt,
  }
}

function defaultToolAutoAsyncConfig() {
  return { enabled: true, timeoutMs: TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.defaultSeconds * 1000 }
}

function draftFromConfig(config: any) {
  const value = normalizeToolAutoAsyncConfig(config)
  return { enabled: value.enabled, timeoutSeconds: String(Math.round(value.timeoutMs / 1000)) }
}

function defaultDraft() {
  return draftFromConfig(defaultToolAutoAsyncConfig())
}

function configFromDraft(draftRaw: any) {
  const draft = { ...defaultDraft(), ...(draftRaw && typeof draftRaw === 'object' ? draftRaw : {}) }
  const seconds = parseSeconds(draft.timeoutSeconds)
  return { enabled: draft.enabled !== false, timeoutMs: seconds * 1000 }
}

function parseSeconds(value: any) {
  const seconds = Number(String(value ?? '').trim())
  if (!Number.isInteger(seconds)) throw new Error('时长上限必须是整数秒')
  if (seconds < TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.minSeconds || seconds > TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.maxSeconds) {
    throw new Error(`时长上限必须在 ${TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.minSeconds}-${TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.maxSeconds} 秒之间`)
  }
  return seconds
}

function normalizeTimeoutMs(timeoutMs: number) {
  const seconds = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs / 1000 : TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.defaultSeconds
  const clamped = Math.min(
    TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.maxSeconds,
    Math.max(TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.minSeconds, Math.round(seconds)),
  )
  return clamped * 1000
}

function isDraftField(value: string) {
  return value === 'enabled' || value === 'timeoutSeconds'
}
