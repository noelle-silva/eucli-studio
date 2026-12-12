// @vitest-environment happy-dom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRelaySettingsPanel, type ApiRelaySettingsPanelProps } from './ApiRelaySettingsPanel'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function setInputValue(input: HTMLInputElement, value: string) {
  const proto = Object.getPrototypeOf(input)
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value')
  descriptor?.set?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

function findButton(root: ParentNode, label: string): HTMLButtonElement {
  const buttons = Array.from(root.querySelectorAll('button')) as HTMLButtonElement[]
  const found = buttons.find((btn) => btn.textContent?.trim() === label)
  if (!found) {
    throw new Error(`找不到按钮：${label}（当前按钮：${buttons.map((b) => b.textContent?.trim()).join(', ')}）`)
  }
  return found
}

function createMockController() {
  const writeText = vi.fn().mockResolvedValue(undefined)
  const showToast = vi.fn()
  const actions = {
    refreshAccessPorts: vi.fn().mockResolvedValue([]),
    refreshRelayKeys: vi.fn().mockResolvedValue([]),
    refreshModelGroups: vi.fn().mockResolvedValue([]),
    addRelayKey: vi.fn().mockResolvedValue({
      id: 'rk_created_1',
      name: 'Claude Code 本机',
      enabled: true,
      plainKey: 'ebr_test_created_plain_key_001',
    }),
    revealRelayKey: vi.fn().mockResolvedValue('ebr_test_revealed_plain_key_001'),
    setRelayKeyEnabled: vi.fn().mockResolvedValue(true),
    setRelayKeyExpiration: vi.fn().mockResolvedValue(true),
    deleteRelayKey: vi.fn().mockResolvedValue(true),
  }
  return {
    controller: {
      actions,
      capabilities: {
        clipboard: { writeText },
        ui: { showToast },
      },
    } as any,
    actions,
    writeText,
    showToast,
  }
}

describe('ApiRelaySettingsPanel', () => {
  let host: HTMLDivElement | null = null
  let root: any = null

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    if (root) {
      act(() => root.unmount())
      root = null
    }
    host?.remove()
    host = null
    document.body.innerHTML = ''
  })

  function renderPanel(overrides: Partial<ApiRelaySettingsPanelProps> = {}) {
    const mock = createMockController()
    const props: ApiRelaySettingsPanelProps = {
      controller: mock.controller,
      relaySettings: { loading: false, saving: false, error: '', forbidden: false, keys: [] },
      accessSettings: { portsLoading: false, ports: [] },
      providers: [],
      modelGroupItems: [],
      eucliBoxUrl: 'http://127.0.0.1:43210',
      onOpenAccessSettings: vi.fn(),
      ...overrides,
    }
    act(() => {
      root.render(<ApiRelaySettingsPanel {...props} />)
    })
    return { ...mock, props }
  }

  it('无运行中长期端口时默认直接复用 eucli-box 主网关入口，并提供跨设备长期端口快捷入口', async () => {
    const onOpenAccessSettings = vi.fn()
    const { writeText, showToast } = renderPanel({
      accessSettings: {
        ports: [{ id: 'p1', name: '已停用端口', port: 18080, desiredState: 'disabled', actualState: 'stopped' }],
      },
      eucliBoxUrl: 'http://127.0.0.1:8765',
      onOpenAccessSettings,
    })

    expect(host!.textContent).toContain('本机默认入口 :8765')
    expect(host!.textContent).toContain('http://127.0.0.1:8765/v1')
    expect(host!.textContent).toContain('http://127.0.0.1:8765/v1/messages')
    expect(host!.textContent).toContain('当前复用 eucli-box 默认固定入口')

    const copyButtons = Array.from(host!.querySelectorAll('button')).filter(
      (btn) => btn.textContent?.trim() === '复制 Base URL',
    ) as HTMLButtonElement[]
    expect(copyButtons.length).toBe(2)

    await act(async () => {
      copyButtons[0].click()
    })
    expect(writeText).toHaveBeenCalledWith('http://127.0.0.1:8765/v1')
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('OpenAI'), { kind: 'success' })

    const goButton = findButton(host!, '前往端口开放设置')
    act(() => {
      goButton.click()
    })
    expect(onOpenAccessSettings).toHaveBeenCalledTimes(1)
  })

  it('既无连接地址又无运行中长期端口时显示回退提示', () => {
    const onOpenAccessSettings = vi.fn()
    renderPanel({
      accessSettings: { ports: [] },
      eucliBoxUrl: '',
      onOpenAccessSettings,
    })

    expect(host!.textContent).toContain('当前未检测到可用的业务端接入地址')
    act(() => {
      findButton(host!, '前往端口开放设置').click()
    })
    expect(onOpenAccessSettings).toHaveBeenCalledTimes(1)
  })

  it('同时存在默认入口与运行中长期端口时可自由切换并一键复制 Base URL', async () => {
    const { writeText, showToast } = renderPanel({
      accessSettings: {
        ports: [
          { id: 'p1', name: '局域网主口', port: 18080, desiredState: 'enabled', actualState: 'running' },
          { id: 'p2', name: '备用端口', port: 19090, desiredState: 'enabled', actualState: 'running' },
        ],
      },
      eucliBoxUrl: 'http://127.0.0.1:8765',
    })

    // 默认选中本机默认入口
    expect(host!.textContent).toContain('http://127.0.0.1:8765/v1')
    expect(host!.textContent).toContain('http://127.0.0.1:8765/v1/messages')

    // 切换到局域网长期端口
    act(() => {
      findButton(host!, '局域网主口 :18080').click()
    })
    expect(host!.textContent).toContain('http://127.0.0.1:18080/v1')
    expect(host!.textContent).toContain('http://127.0.0.1:18080/v1/messages')

    const copyButtons = Array.from(host!.querySelectorAll('button')).filter(
      (btn) => btn.textContent?.trim() === '复制 Base URL',
    ) as HTMLButtonElement[]
    expect(copyButtons.length).toBe(2)

    await act(async () => {
      copyButtons[0].click()
    })
    expect(writeText).toHaveBeenCalledWith('http://127.0.0.1:18080/v1')
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('OpenAI'), { kind: 'success' })

    await act(async () => {
      copyButtons[1].click()
    })
    expect(writeText).toHaveBeenCalledWith('http://127.0.0.1:18080')

    // 再切换到备用端口
    act(() => {
      findButton(host!, '备用端口 :19090').click()
    })
    expect(host!.textContent).toContain('http://127.0.0.1:19090/v1')
    expect(host!.textContent).not.toContain('http://127.0.0.1:18080/v1')
  })

  it('新增中转 Key（永不过期与指定过期）并展示创建结果弹窗', async () => {
    const { actions, writeText } = renderPanel()

    act(() => {
      findButton(host!, '新增中转 Key').click()
    })
    expect(document.body.textContent).toContain('新增中转 Key')

    const nameInput = document.body.querySelector('input[placeholder*="Claude Code"]') as HTMLInputElement
    expect(nameInput).not.toBeNull()
    act(() => {
      setInputValue(nameInput, 'Claude Code 本机')
    })

    await act(async () => {
      findButton(document.body, '创建').click()
    })
    expect(actions.addRelayKey).toHaveBeenCalledWith('Claude Code 本机', null)
    expect(document.body.textContent).toContain('中转 Key 已创建')
    expect(document.body.textContent).toContain('ebr_test_created_plain_key_001')

    await act(async () => {
      findButton(document.body, '复制').click()
    })
    expect(writeText).toHaveBeenCalledWith('ebr_test_created_plain_key_001')

    // 关闭弹窗后，再次以指定过期时间创建
    act(() => {
      findButton(host!, '新增中转 Key').click()
    })
    const nameInput2 = document.body.querySelector('input[placeholder*="Claude Code"]') as HTMLInputElement
    act(() => {
      setInputValue(nameInput2, '临时调试 Key')
      findButton(document.body, '指定过期').click()
    })
    const dtInput = document.body.querySelector('input[type="datetime-local"]') as HTMLInputElement
    expect(dtInput).not.toBeNull()
    act(() => {
      setInputValue(dtInput, '2099-06-01T12:30')
    })
    await act(async () => {
      findButton(document.body, '创建').click()
    })
    expect(actions.addRelayKey).toHaveBeenLastCalledWith(
      '临时调试 Key',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
    )
  })

  it('支持查看、直接复制、启停、修改有效期与删除中转 Key，并展示过期状态', async () => {
    const { actions, writeText } = renderPanel({
      relaySettings: {
        loading: false,
        saving: false,
        error: '',
        forbidden: false,
        keys: [
          {
            id: 'rk_1',
            name: '主力 Key',
            enabled: true,
            expiresAt: '2099-12-31T23:59:00.000Z',
            lastUsedAt: '2026-12-10T10:00:00.000Z',
          },
          {
            id: 'rk_2',
            name: '已过期 Key',
            enabled: true,
            expiresAt: '2020-01-01T00:00:00.000Z',
          },
        ],
      },
    })

    expect(host!.textContent).toContain('主力 Key')
    expect(host!.textContent).toContain('已启用')
    expect(host!.textContent).toContain('已过期 Key')
    expect(host!.textContent).toContain('已过期')

    // 查看完整 Key
    const revealButtons = Array.from(host!.querySelectorAll('button')).filter(
      (btn) => btn.textContent?.trim() === '查看',
    ) as HTMLButtonElement[]
    await act(async () => {
      revealButtons[0].click()
    })
    expect(actions.revealRelayKey).toHaveBeenCalledWith('rk_1')
    expect(document.body.textContent).toContain('ebr_test_revealed_plain_key_001')

    // 直接复制 Key
    const copyButtons = Array.from(host!.querySelectorAll('button')).filter(
      (btn) => btn.textContent?.trim() === '复制',
    ) as HTMLButtonElement[]
    await act(async () => {
      copyButtons[0].click()
    })
    expect(writeText).toHaveBeenCalledWith('ebr_test_revealed_plain_key_001')

    // 停用 Key
    const disableButtons = Array.from(host!.querySelectorAll('button')).filter(
      (btn) => btn.textContent?.trim() === '停用',
    ) as HTMLButtonElement[]
    await act(async () => {
      disableButtons[0].click()
    })
    expect(actions.setRelayKeyEnabled).toHaveBeenCalledWith('rk_1', false)

    // 修改有效期为永不过期
    const expiryButtons = Array.from(host!.querySelectorAll('button')).filter(
      (btn) => btn.textContent?.trim() === '修改有效期',
    ) as HTMLButtonElement[]
    act(() => {
      expiryButtons[0].click()
    })
    expect(document.body.textContent).toContain('修改有效期：主力 Key')
    act(() => {
      findButton(document.body, '永不过期').click()
    })
    await act(async () => {
      findButton(document.body, '保存有效期').click()
    })
    expect(actions.setRelayKeyExpiration).toHaveBeenCalledWith('rk_1', null)

    // 删除 Key（经由 MoreActionsMenu 二次确认）
    const moreButtons = Array.from(host!.querySelectorAll('button[aria-label="更多操作"]')) as HTMLButtonElement[]
    act(() => {
      moreButtons[0].click()
    })
    const menuItems = Array.from(document.body.querySelectorAll('[role="menuitem"]')) as HTMLElement[]
    const deleteMenuItem = menuItems.find((item) => item.textContent?.includes('删除'))
    expect(deleteMenuItem).toBeTruthy()
    act(() => {
      deleteMenuItem!.click()
    })
    expect(document.body.textContent).toContain('确认删除中转 Key？')
    await act(async () => {
      findButton(document.body, '删除').click()
    })
    expect(actions.deleteRelayKey).toHaveBeenCalledWith('rk_1')
  })

  it('非直连管理模式（forbidden）下显示提示并禁用新增按钮', () => {
    renderPanel({
      relaySettings: { loading: false, saving: false, error: '', forbidden: true, keys: [] },
    })

    expect(host!.textContent).toContain('当前连接无权管理中转密钥')
    const addButton = findButton(host!, '新增中转 Key')
    expect(addButton.disabled).toBe(true)
  })

  it('展示可用模型 ID 列表（模型组优先于供应商）并支持一键复制', async () => {
    const { writeText } = renderPanel({
      modelGroupItems: [
        {
          id: 'mg1',
          name: '主力组',
          models: [
            { id: 'claude-main', members: [{ providerId: 'p1', modelId: 'claude-sonnet' }] },
            { id: 'empty-group-model', members: [] },
          ],
        },
      ],
      providers: [
        {
          id: 'p1',
          name: 'OpenAI官方',
          registeredModels: [
            { id: 'gpt-4o', sourceModelId: 'gpt-4o-2024-11-20' },
            { id: 'incomplete-model', sourceModelId: '' },
          ],
        },
      ],
    })

    const text = host!.textContent || ''
    const groupIdx = text.indexOf('group/主力组/claude-main')
    const providerIdx = text.indexOf('provider/OpenAI官方/gpt-4o')
    expect(groupIdx).toBeGreaterThan(-1)
    expect(providerIdx).toBeGreaterThan(groupIdx)
    expect(text).not.toContain('empty-group-model')
    expect(text).not.toContain('incomplete-model')

    const copyButtons = Array.from(host!.querySelectorAll('button')).filter(
      (btn) => btn.textContent?.trim() === '复制',
    ) as HTMLButtonElement[]
    expect(copyButtons.length).toBe(2)

    await act(async () => {
      copyButtons[0].click()
    })
    expect(writeText).toHaveBeenCalledWith('group/主力组/claude-main')

    await act(async () => {
      copyButtons[1].click()
    })
    expect(writeText).toHaveBeenCalledWith('provider/OpenAI官方/gpt-4o')
  })
})
