import { describe, expect, it, vi } from 'vitest'
import { createRelaySettingsController, defaultRelaySettingsState } from './relaySettingsController'
import { createRelayActions } from './actions/relayActions'

function createHarness(responder: (req: any) => Promise<any> | any) {
  const state: any = { relaySettings: defaultRelaySettingsState() }
  const requests: any[] = []
  const toasts: Array<{ message: string; opts?: any }> = []
  const emitScope = vi.fn()
  const netRequest = vi.fn(async (req: any) => {
    requests.push(req)
    return await responder(req)
  })
  const controller = createRelaySettingsController({
    getState: () => state,
    netRequest,
    emitScope,
    showToast: (message: string, opts?: any) => {
      toasts.push({ message, opts })
    },
  })
  const actions = createRelayActions({ relaySettingsController: controller })
  return { state, requests, toasts, emitScope, netRequest, controller, actions }
}

describe('relaySettingsController', () => {
  it('refreshKeys 加载并缓存，force=true 时强制拉取', async () => {
    const h = createHarness(async (req) => {
      if (req.method === 'GET' && req.path === '/api/access/relay-keys') {
        return {
          status: 200,
          body: [
            {
              id: 'rk-1',
              name: 'Claude Code',
              enabled: true,
              expiresAt: null,
              createdAt: '2026-12-12T00:00:00Z',
              lastUsedAt: null,
            },
          ],
        }
      }
      return { status: 404 }
    })

    const first = await h.controller.refreshKeys(false)
    expect(first).toHaveLength(1)
    expect(first[0].id).toBe('rk-1')
    expect(h.state.relaySettings.loaded).toBe(true)
    expect(h.state.relaySettings.forbidden).toBe(false)
    expect(h.emitScope).toHaveBeenCalledWith('entities:relaySettings')
    expect(h.requests).toHaveLength(1)

    // 缓存命中，不重复请求
    const cached = await h.controller.refreshKeys(false)
    expect(cached).toHaveLength(1)
    expect(h.requests).toHaveLength(1)

    // force=true 强制刷新
    await h.controller.refreshKeys(true)
    expect(h.requests).toHaveLength(2)
  })

  it('refreshKeys 遇到 403 时标记 forbidden 且不重复弹 toast', async () => {
    const h = createHarness(async () => ({
      status: 403,
      body: { error: { message: '长期 Key 无权管理访问设置' } },
    }))

    await h.controller.refreshKeys(true)
    expect(h.state.relaySettings.forbidden).toBe(true)
    expect(h.state.relaySettings.error).toBe('长期 Key 无权管理访问设置')
    expect(h.toasts).toHaveLength(0)
  })

  it('refreshKeys 遇到 500 时保留原列表并弹错误提示', async () => {
    let call = 0
    const h = createHarness(async () => {
      call += 1
      if (call === 1) {
        return { status: 200, body: [{ id: 'rk-1', name: 'k1', enabled: true, expiresAt: null, createdAt: '2026-12-12T00:00:00Z', lastUsedAt: null }] }
      }
      return { status: 500, body: { error: { message: '磁盘读取失败' } } }
    })

    await h.controller.refreshKeys(true)
    await h.controller.refreshKeys(true)
    expect(h.state.relaySettings.keys).toHaveLength(1)
    expect(h.state.relaySettings.error).toBe('磁盘读取失败')
    expect(h.toasts[0]?.message).toBe('磁盘读取失败')
  })

  it('支持新增、查看、启停、修改有效期与删除完整生命周期', async () => {
    let stored = [] as any[]
    const h = createHarness(async (req) => {
      if (req.method === 'GET' && req.path === '/api/access/relay-keys') {
        return { status: 200, body: stored }
      }
      if (req.method === 'POST' && req.path === '/api/access/relay-keys') {
        stored = [
          {
            id: 'rk-new',
            name: req.body.name,
            enabled: true,
            expiresAt: req.body.expiresAt,
            createdAt: '2026-12-12T00:00:00Z',
            lastUsedAt: null,
          },
        ]
        return {
          status: 201,
          body: {
            ...stored[0],
            plainKey: 'ebr_test_mock_key_001',
          },
        }
      }
      if (req.method === 'GET' && req.path === '/api/access/relay-keys/rk-new/reveal') {
        return { status: 200, body: { id: 'rk-new', plainKey: 'ebr_test_mock_key_001' } }
      }
      if (req.method === 'PUT' && req.path === '/api/access/relay-keys/rk-new/disable') {
        stored[0].enabled = false
        return { status: 200, body: { enabled: false } }
      }
      if (req.method === 'PUT' && req.path === '/api/access/relay-keys/rk-new/enable') {
        stored[0].enabled = true
        return { status: 200, body: { enabled: true } }
      }
      if (req.method === 'PUT' && req.path === '/api/access/relay-keys/rk-new/expiration') {
        stored[0].expiresAt = req.body.expiresAt
        return { status: 200, body: { expiresAt: req.body.expiresAt } }
      }
      if (req.method === 'DELETE' && req.path === '/api/access/relay-keys/rk-new') {
        stored = []
        return { status: 204 }
      }
      return { status: 404 }
    })

    const created = await h.actions.addRelayKey('测试中转', '2026-12-31T12:00:00.000Z')
    expect(created?.plainKey).toBe('ebr_test_mock_key_001')
    expect(h.state.relaySettings.keys).toHaveLength(1)

    const plain = await h.actions.revealRelayKey('rk-new')
    expect(plain).toBe('ebr_test_mock_key_001')

    expect(await h.actions.setRelayKeyEnabled('rk-new', false)).toBe(true)
    expect(h.state.relaySettings.keys[0].enabled).toBe(false)

    expect(await h.actions.setRelayKeyEnabled('rk-new', true)).toBe(true)
    expect(h.state.relaySettings.keys[0].enabled).toBe(true)

    expect(await h.actions.setRelayKeyExpiration('rk-new', null)).toBe(true)
    expect(h.state.relaySettings.keys[0].expiresAt).toBeNull()

    expect(await h.actions.deleteRelayKey('rk-new')).toBe(true)
    expect(h.state.relaySettings.keys).toHaveLength(0)
  })
})
