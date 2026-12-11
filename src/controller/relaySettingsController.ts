import { now } from '../core/utils'
import { refreshScopes } from '../domain/uiRefreshScope'
import type { AiChatShowToast } from '../gateway/capabilities'

const RELAY_SETTINGS_REFRESH_SCOPE = refreshScopes.entities('relaySettings')
import {
  normalizeRelayKeyCreated,
  normalizeRelayKeyView,
  type RelayKeyCreated,
  type RelayKeyView,
} from '../domain/apiRelaySettings'

export type RelaySettingsState = {
  keys: RelayKeyView[]
  loading: boolean
  saving: boolean
  error: string
  forbidden: boolean
  loaded: boolean
  refreshedAt: number
}

export function defaultRelaySettingsState(): RelaySettingsState {
  return {
    keys: [],
    loading: false,
    saving: false,
    error: '',
    forbidden: false,
    loaded: false,
    refreshedAt: 0,
  }
}

function extractResponseError(response: any, fallback: string): string {
  const status = Number(response?.status || 0)
  const body = response?.body
  const nested = body && typeof body === 'object' ? (body as any).error : null
  const candidate =
    (nested && typeof nested === 'object' ? nested.message : '')
    || (body && typeof body === 'object' ? (body as any).message : '')
    || (typeof response?.error === 'string' ? response.error : '')
  const trimmed = String(candidate || '').trim()
  if (trimmed) return trimmed
  if (status > 0) return `HTTP ${status}`
  return fallback
}

export function createRelaySettingsController(deps: {
  getState: () => any
  netRequest: (req: any) => Promise<any>
  emitScope: (scope: string) => void
  showToast?: AiChatShowToast
}) {
  const notify = () => deps.emitScope(RELAY_SETTINGS_REFRESH_SCOPE)
  function currentSection(): { state: any; section: RelaySettingsState } {
    const state = deps.getState()
    if (!state.relaySettings || typeof state.relaySettings !== 'object') {
      state.relaySettings = defaultRelaySettingsState()
    }
    return { state, section: state.relaySettings as RelaySettingsState }
  }

  function patchSection(patch: Partial<RelaySettingsState>) {
    const { state, section } = currentSection()
    state.relaySettings = { ...defaultRelaySettingsState(), ...section, ...patch }
  }

  async function refreshKeys(force = false): Promise<RelayKeyView[]> {
    const { section } = currentSection()
    if (!force && section.loaded && !section.error && !section.loading) {
      return section.keys
    }
    patchSection({ loading: true, error: '' })
    notify()
    try {
      const response = await deps.netRequest({ method: 'GET', path: '/api/access/relay-keys' })
      const status = Number(response?.status || 0)
      if (status === 403) {
        const error = extractResponseError(response, '当前连接无权管理中转密钥')
        patchSection({
          loading: false,
          forbidden: true,
          error,
          loaded: true,
          keys: Array.isArray(section.keys) ? section.keys : [],
        })
        return section.keys || []
      }
      if (status < 200 || status >= 300) {
        throw new Error(extractResponseError(response, '中转密钥列表加载失败'))
      }
      const keys = Array.isArray(response?.body) ? response.body.map(normalizeRelayKeyView) : []
      patchSection({
        loading: false,
        error: '',
        forbidden: false,
        loaded: true,
        keys,
        refreshedAt: now(),
      })
      return keys
    } catch (e: any) {
      const error = String(e?.message || e || '中转密钥列表加载失败')
      patchSection({
        loading: false,
        error,
        keys: Array.isArray(section.keys) ? section.keys : [],
      })
      deps.showToast?.(error, { kind: 'error' })
      return section.keys || []
    } finally {
      notify()
    }
  }

  async function addKey(name: string, expiresAt: string | null): Promise<RelayKeyCreated | null> {
    patchSection({ saving: true, error: '' })
    notify()
    try {
      const response = await deps.netRequest({
        method: 'POST',
        path: '/api/access/relay-keys',
        body: { name, expiresAt },
      })
      const status = Number(response?.status || 0)
      if (status === 403) {
        const error = extractResponseError(response, '当前连接无权管理中转密钥')
        patchSection({ forbidden: true, error })
        deps.showToast?.(error, { kind: 'error' })
        return null
      }
      if (status < 200 || status >= 300) {
        throw new Error(extractResponseError(response, '新增中转 Key 失败'))
      }
      const created = normalizeRelayKeyCreated(response?.body)
      await refreshKeys(true)
      return created
    } catch (e: any) {
      const error = String(e?.message || e || '新增中转 Key 失败')
      patchSection({ error })
      deps.showToast?.(error, { kind: 'error' })
      return null
    } finally {
      patchSection({ saving: false })
      notify()
    }
  }

  async function revealKey(id: string): Promise<string | null> {
    patchSection({ loading: true, error: '' })
    notify()
    try {
      const response = await deps.netRequest({
        method: 'GET',
        path: `/api/access/relay-keys/${encodeURIComponent(id)}/reveal`,
      })
      const status = Number(response?.status || 0)
      if (status === 403) {
        const error = extractResponseError(response, '当前连接无权查看中转密钥')
        patchSection({ forbidden: true, error })
        deps.showToast?.(error, { kind: 'error' })
        return null
      }
      if (status < 200 || status >= 300) {
        throw new Error(extractResponseError(response, '查看中转 Key 失败'))
      }
      const body = response?.body && typeof response.body === 'object' ? response.body : {}
      const plainKey = String(body.plainKey || '').trim()
      if (!plainKey) throw new Error('业务端未返回完整中转 Key')
      return plainKey
    } catch (e: any) {
      const error = String(e?.message || e || '查看中转 Key 失败')
      patchSection({ error })
      deps.showToast?.(error, { kind: 'error' })
      return null
    } finally {
      patchSection({ loading: false })
      notify()
    }
  }

  async function mutateKey(
    req: { method: string; path: string; body?: any },
    fallbackMessage: string,
  ): Promise<boolean> {
    patchSection({ saving: true, error: '' })
    notify()
    try {
      const response = await deps.netRequest(req)
      const status = Number(response?.status || 0)
      if (status === 403) {
        const error = extractResponseError(response, '当前连接无权管理中转密钥')
        patchSection({ forbidden: true, error })
        deps.showToast?.(error, { kind: 'error' })
        return false
      }
      if (status < 200 || status >= 300) {
        throw new Error(extractResponseError(response, fallbackMessage))
      }
      await refreshKeys(true)
      return true
    } catch (e: any) {
      const error = String(e?.message || e || fallbackMessage)
      patchSection({ error })
      deps.showToast?.(error, { kind: 'error' })
      return false
    } finally {
      patchSection({ saving: false })
      notify()
    }
  }

  function setKeyEnabled(id: string, enabled: boolean): Promise<boolean> {
    return mutateKey(
      {
        method: 'PUT',
        path: `/api/access/relay-keys/${encodeURIComponent(id)}/${enabled ? 'enable' : 'disable'}`,
        body: {},
      },
      enabled ? '启用中转 Key 失败' : '停用中转 Key 失败',
    )
  }

  function setKeyExpiration(id: string, expiresAt: string | null): Promise<boolean> {
    return mutateKey(
      {
        method: 'PUT',
        path: `/api/access/relay-keys/${encodeURIComponent(id)}/expiration`,
        body: { expiresAt },
      },
      '修改中转 Key 有效期失败',
    )
  }

  function deleteKey(id: string): Promise<boolean> {
    return mutateKey(
      {
        method: 'DELETE',
        path: `/api/access/relay-keys/${encodeURIComponent(id)}`,
      },
      '删除中转 Key 失败',
    )
  }

  return {
    refreshKeys,
    addKey,
    revealKey,
    setKeyEnabled,
    setKeyExpiration,
    deleteKey,
  }
}
