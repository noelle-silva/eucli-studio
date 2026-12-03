// @vitest-environment happy-dom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./SessionRequestTimeoutSection', () => ({ SessionRequestTimeoutSection: () => null }))
vi.mock('./SessionConversationImageSection', () => ({ SessionConversationImageSection: () => null }))

import { SessionToolAutoAsyncSection } from './SessionToolAutoAsyncSection'
import { TOOL_AUTO_ASYNC_TIMEOUT_LIMITS } from '../../controller/toolAutoAsyncConfig'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function switchInput(host: HTMLElement) {
  const input = host.querySelector('input[type="checkbox"]')
  if (!input) throw new Error('auto async switch not found')
  return input as HTMLInputElement
}

function secondsInput(host: HTMLElement) {
  const input = host.querySelector('input[type="number"]')
  if (!input) throw new Error('timeout input not found')
  return input as HTMLInputElement
}

describe('会话设置·工具自动转异步分区', () => {
  let host: HTMLDivElement | null = null
  let root: any = null

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root.unmount()
      })
      root = null
    }
    host?.remove()
    host = null
  })

  function renderSection(config: any, actions: Record<string, any>) {
    return <SessionToolAutoAsyncSection controller={{ actions }} loading={false} toolAutoAsyncConfig={config} />
  }

  it('默认展示开启状态与 15 秒', async () => {
    const refreshToolAutoAsyncConfig = vi.fn()
    await act(async () => {
      root.render(
        renderSection(
          { draft: { enabled: true, timeoutSeconds: '15' }, value: { enabled: true, timeoutMs: 15000 } },
          { refreshToolAutoAsyncConfig },
        ),
      )
    })
    expect(refreshToolAutoAsyncConfig).toHaveBeenCalledWith(false)
    expect(switchInput(host!).checked).toBe(true)
    expect(secondsInput(host!).value).toBe('15')
    expect(secondsInput(host!).disabled).toBe(false)
    expect(host!.textContent).toContain(`默认 ${TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.defaultSeconds} 秒`)
  })

  it('拨动开关会把开关动作回传控制器', async () => {
    const setToolAutoAsyncConfigDraft = vi.fn()
    await act(async () => {
      root.render(
        renderSection(
          { draft: { enabled: true, timeoutSeconds: '15' }, value: { enabled: true, timeoutMs: 15000 } },
          { setToolAutoAsyncConfigDraft },
        ),
      )
    })
    const input = switchInput(host!)
    await act(async () => {
      input.click()
    })
    expect(setToolAutoAsyncConfigDraft).toHaveBeenCalledWith('enabled', false)
  })

  it('开关关闭时秒数输入被禁用', async () => {
    await act(async () => {
      root.render(
        renderSection({ draft: { enabled: false, timeoutSeconds: '30' }, value: { enabled: false, timeoutMs: 30000 } }, {}),
      )
    })
    expect(switchInput(host!).checked).toBe(false)
    expect(secondsInput(host!).disabled).toBe(true)
    expect(secondsInput(host!).value).toBe('30')
  })

  it('保存、刷新、默认值三个动作都能回传控制器', async () => {
    const refreshToolAutoAsyncConfig = vi.fn()
    const saveToolAutoAsyncConfig = vi.fn()
    const resetToolAutoAsyncConfigDraftToDefaults = vi.fn()
    await act(async () => {
      root.render(
        renderSection(
          { draft: { enabled: true, timeoutSeconds: '15' }, value: { enabled: true, timeoutMs: 15000 } },
          { refreshToolAutoAsyncConfig, saveToolAutoAsyncConfig, resetToolAutoAsyncConfigDraftToDefaults },
        ),
      )
    })
    const buttons = Array.from(host!.querySelectorAll('button'))
    const byText = (text: string) => buttons.find((button) => String(button.textContent || '').includes(text))
    await act(async () => {
      byText('刷新')?.click()
      byText('默认值')?.click()
      byText('保存')?.click()
    })
    expect(refreshToolAutoAsyncConfig).toHaveBeenCalledWith(true)
    expect(resetToolAutoAsyncConfigDraftToDefaults).toHaveBeenCalled()
    expect(saveToolAutoAsyncConfig).toHaveBeenCalled()
  })
})
