import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { APP_ROOT_REFRESH_SCOPES } from '../domain/appRefreshScopes'
import { refreshScopes } from '../domain/uiRefreshScope'

const APP_SOURCE = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8')
const FAVORITE_FOLDERS_SOURCE = readFileSync(new URL('./hooks/useFavoriteFolders.tsx', import.meta.url), 'utf8')

function splitAppColdAndHotSections(): { coldRoot: string; hotWorkspace: string } {
  const coldStart = APP_SOURCE.indexOf('export function AiChatApp(')
  const splitIndex = APP_SOURCE.indexOf('const ChatWorkspaceShell = React.memo(')
  expect(coldStart).toBeGreaterThan(0)
  expect(splitIndex).toBeGreaterThan(coldStart)
  return {
    coldRoot: APP_SOURCE.slice(coldStart, splitIndex),
    hotWorkspace: APP_SOURCE.slice(splitIndex),
  }
}

describe('App 精准通知订阅', () => {
  it('直接读取 controller 状态，不再使用全局订阅', () => {
    expect(APP_SOURCE).toContain('const s = controller.getState()')
    expect(APP_SOURCE).not.toContain('useAiChatState')
    expect(APP_SOURCE).not.toContain('useUiDataVersion')
    expect(APP_SOURCE).not.toContain('controller.subscribe(')
  })

  it('订阅 appData 地址，启动加载与整包换代可触发 App 重渲染', () => {
    expect(APP_SOURCE).toContain('useScopedUiVersion(controller, refreshScopes.appData())')
    expect(APP_SOURCE).toContain('[appDataVersion, settingsVersion, data?.settings?.wallpaper]')
  })

  it('订阅 navigation 地址', () => {
    expect(APP_SOURCE).toContain('const navigationVersion = useScopedUiVersion(controller, refreshScopes.navigation())')
  })

  it('按当前目标与会话构造 session 地址', () => {
    expect(APP_SOURCE).toContain('refreshScopes.session(activeTargetKind, activeChatTargetId, activeChatId)')
    expect(APP_SOURCE).toContain('useScopedUiVersion(controller, activeSessionScope, !!activeSessionScope)')
  })

  it('没有当前会话时不建立 session 订阅', () => {
    expect(APP_SOURCE).toContain('activeChatId && activeChatTargetId')
    expect(APP_SOURCE).toContain('useScopedUiVersion(controller, activeSessionScope, !!activeSessionScope)')
  })

  it('订阅当前 target 的 chatList，标题/列表元数据更新不漏刷', () => {
    expect(APP_SOURCE).toContain('refreshScopes.chatList(activeTargetKind, activeChatTargetId)')
    expect(APP_SOURCE).toContain('useScopedUiVersion(controller, activeChatListScope, !!activeChatListScope)')
  })

  it('收藏夹树只订阅 entities:favorites', () => {
    expect(FAVORITE_FOLDERS_SOURCE).toContain("useScopedUiVersion(controller, refreshScopes.entities('favorites'))")
    expect(FAVORITE_FOLDERS_SOURCE).not.toContain('useUiDataVersion')
  })

  it('订阅 settings，并通过注册表订阅 uiShell 与实体/库/插件地址', () => {
    expect(APP_SOURCE).toContain('useScopedUiVersion(controller, refreshScopes.settings())')
    expect(APP_SOURCE).toContain('useScopedUiVersions(controller, APP_ROOT_REFRESH_SCOPES)')
    expect(APP_ROOT_REFRESH_SCOPES).toContain(refreshScopes.uiShell())
    expect(APP_ROOT_REFRESH_SCOPES).toContain(refreshScopes.entities('roles'))
    expect(APP_ROOT_REFRESH_SCOPES).toContain(refreshScopes.entities('tools'))
    expect(APP_ROOT_REFRESH_SCOPES).toContain(refreshScopes.entities('plugins'))
  })

  it('冷壳层根 AiChatApp 只订阅 appData / settings / 壳层实体域，绝不订阅高频流式与导航地址', () => {
    const { coldRoot } = splitAppColdAndHotSections()
    expect(coldRoot).toContain('useScopedUiVersion(controller, refreshScopes.appData())')
    expect(coldRoot).toContain('useScopedUiVersion(controller, refreshScopes.settings())')
    expect(coldRoot).toContain('useScopedUiVersions(controller, APP_ROOT_REFRESH_SCOPES)')
    expect(coldRoot).not.toContain('refreshScopes.runCards()')
    expect(coldRoot).not.toContain('refreshScopes.chatList(')
    expect(coldRoot).not.toContain('refreshScopes.session(')
    expect(coldRoot).not.toContain('refreshScopes.navigation()')
    expect(coldRoot).not.toContain('refreshScopes.composer()')
    expect(coldRoot).not.toContain('useSessionRunObservations')
  })

  it('热工作区 ChatWorkspaceShell 承接 runCards / chatList / session / navigation 订阅，composer 仍由输入区自订阅', () => {
    const { hotWorkspace } = splitAppColdAndHotSections()
    expect(hotWorkspace).toContain('useScopedUiVersion(controller, refreshScopes.runCards())')
    expect(hotWorkspace).toContain('useScopedUiVersion(controller, refreshScopes.navigation())')
    expect(hotWorkspace).toContain('refreshScopes.chatList(activeTargetKind, activeChatTargetId)')
    expect(hotWorkspace).toContain('refreshScopes.session(activeTargetKind, activeChatTargetId, activeChatId)')
    expect(hotWorkspace).not.toContain('useScopedUiVersion(controller, refreshScopes.composer())')
    expect(hotWorkspace).toContain('[appDataVersion, runCardsVersion, activeChatListVersion, s, data]')
  })

  it('运行观测不再依赖全局数据版本', () => {
    expect(APP_SOURCE).not.toMatch(/useSessionRunObservations\(\{[\s\S]*?dataVersion/)
    expect(APP_SOURCE).toMatch(/activeChatId,\s*controller,\s*\}\)/)
  })
})
