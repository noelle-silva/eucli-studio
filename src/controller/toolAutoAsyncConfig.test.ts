import { describe, expect, it } from 'vitest'
import {
  TOOL_AUTO_ASYNC_TIMEOUT_LIMITS,
  createToolAutoAsyncConfigController,
  normalizeToolAutoAsyncConfig,
} from './toolAutoAsyncConfig'

function createHarness(initialBody: any = {}, initialStatus = 200) {
  const state: any = {}
  const requests: any[] = []
  const toasts: string[] = []
  let emitCount = 0
  const controller = createToolAutoAsyncConfigController({
    getState: () => state,
    netRequest: async (request: any) => {
      requests.push(request)
      return { status: initialStatus, body: initialBody }
    },
    emitScope: () => {
      emitCount += 1
    },
    showToast: (message: string) => {
      toasts.push(message)
    },
  })
  return { state, requests, toasts, controller, emitCount: () => emitCount }
}

describe('tool auto async config controller', () => {
  it('normalizes a missing config to the business defaults (enabled, 15s)', () => {
    expect(normalizeToolAutoAsyncConfig(undefined)).toMatchObject({
      enabled: true,
      timeoutMs: TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.defaultSeconds * 1000,
    })
    expect(normalizeToolAutoAsyncConfig({ enabled: false, timeoutMs: 3600 * 1000 })).toMatchObject({
      enabled: false,
      timeoutMs: 3600 * 1000,
    })
    // 越界秒数夹到边界：界面不显示不可提交的值。
    expect(normalizeToolAutoAsyncConfig({ timeoutMs: 7200 * 1000 }).timeoutMs).toBe(TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.maxSeconds * 1000)
    expect(normalizeToolAutoAsyncConfig({ timeoutMs: 10 }).timeoutMs).toBe(TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.minSeconds * 1000)
  })

  it('loads from the business endpoint and saves the edited draft in milliseconds', async () => {
    const harness = createHarness({ enabled: true, timeoutMs: 20000 })
    await harness.controller.refreshToolAutoAsyncConfig(true)
    expect(harness.requests[0]).toMatchObject({ method: 'GET', path: '/api/tools/auto-async/config' })
    expect(harness.state.toolAutoAsyncConfig.value).toMatchObject({ enabled: true, timeoutMs: 20000 })
    expect(harness.state.toolAutoAsyncConfig.draft).toMatchObject({ enabled: true, timeoutSeconds: '20' })

    harness.controller.setToolAutoAsyncConfigDraft('timeoutSeconds', '30')
    const saved = await harness.controller.saveToolAutoAsyncConfig()
    expect(saved).toBe(true)
    expect(harness.requests[1]).toMatchObject({
      method: 'PUT',
      path: '/api/tools/auto-async/config',
      body: { enabled: true, timeoutMs: 30000 },
    })
  })

  it('saves the switch state together with the timeout', async () => {
    const harness = createHarness({ enabled: true, timeoutMs: 15000 })
    await harness.controller.refreshToolAutoAsyncConfig(true)
    harness.controller.setToolAutoAsyncConfigDraft('enabled', false)
    const saved = await harness.controller.saveToolAutoAsyncConfig()
    expect(saved).toBe(true)
    expect(harness.requests[1]).toMatchObject({ body: { enabled: false, timeoutMs: 15000 } })
  })

  it('rejects an out-of-range timeout before making a request', async () => {
    const harness = createHarness({ enabled: true, timeoutMs: 15000 })
    await harness.controller.refreshToolAutoAsyncConfig(true)
    harness.controller.setToolAutoAsyncConfigDraft('timeoutSeconds', '0')
    const saved = await harness.controller.saveToolAutoAsyncConfig()
    expect(saved).toBe(false)
    expect(harness.requests.length).toBe(1)
    expect(harness.toasts.at(-1)).toContain('时长上限必须在 1-3600 秒之间')
  })

  it('rejects a non-integer timeout before making a request', async () => {
    const harness = createHarness({ enabled: true, timeoutMs: 15000 })
    await harness.controller.refreshToolAutoAsyncConfig(true)
    harness.controller.setToolAutoAsyncConfigDraft('timeoutSeconds', '1.5')
    const saved = await harness.controller.saveToolAutoAsyncConfig()
    expect(saved).toBe(false)
    expect(harness.requests.length).toBe(1)
    expect(harness.toasts.at(-1)).toContain('时长上限必须是整数秒')
  })

  it('resets the draft back to the defaults', async () => {
    const harness = createHarness({ enabled: false, timeoutMs: 30000 })
    await harness.controller.refreshToolAutoAsyncConfig(true)
    harness.controller.resetToolAutoAsyncConfigDraftToDefaults()
    expect(harness.state.toolAutoAsyncConfig.draft).toMatchObject({
      enabled: true,
      timeoutSeconds: String(TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.defaultSeconds),
    })
    // 已保存的事实不受草稿重置影响。
    expect(harness.state.toolAutoAsyncConfig.value).toMatchObject({ enabled: false, timeoutMs: 30000 })
  })

  it('keeps the failure visible when the business side rejects the save', async () => {
    const state: any = {}
    const controller = createToolAutoAsyncConfigController({
      getState: () => state,
      netRequest: async () => ({ status: 400, body: {} }),
      emitScope: () => {},
    })
    controller.setToolAutoAsyncConfigDraft('enabled', true)
    const saved = await controller.saveToolAutoAsyncConfig()
    expect(saved).toBe(false)
    expect(String(state.toolAutoAsyncConfig.saveError)).toContain('HTTP 400')
  })
})
