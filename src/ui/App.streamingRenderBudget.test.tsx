// @vitest-environment happy-dom
//
// 回归与性能预算：AI 输出「思维链刚开始」与「工具调用落入」两个瞬间的全局防卡顿契约。
//
// 覆盖真实运行链路：
//   1. 内置主题与自定义导入主题（防止未 memo 的主题派生击穿 ThemeProvider / GlobalStyles）；
//   2. 业务就绪预挂载 SettingsSurface（防止根重渲染波及隐藏设置页）；
//   3. 开启工作过程缩略显示与内部滚动（防止工具调用到来时卸载重建活消息 DOM）；
//   4. 并发到达的 eucliBox.run.event + eucliBox.session.change 落盘广播
//      （防止会话重载替换历史消息对象引用，引起整列 MessageRow 与 Composer 重渲染）。
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEbRunEventConsumer } from '../controller/ebRunEvents'
import { appendChatMessage } from '../domain/chatMessageCollection'
import { normalizeChatMessage } from '../domain/message'
import {
  disableRenderProbe,
  enableRenderProbe,
  resetRenderProbe,
  snapshotRenderProbe,
} from '../diagnostics/renderProbe'
import { createLazyChatStore } from '../storage/lazyChatStore'
import { normalizeStoredChat } from '../storage/normalizeStoredChat'
import { AiChatApp } from './App'
import { createUiCore } from './uiCore'
import { createUiPolling } from './uiPolling'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function makeNormalizedHistory(turns: number) {
  const msgs: any[] = []
  let prevId = ''
  for (let i = 1; i <= turns; i += 1) {
    const uid = `u-${i}`
    msgs.push({
      id: uid,
      role: 'user',
      type: 'user',
      content: `历史提问 ${i}`,
      parentMid: prevId,
      branchId: 'main',
      createdAt: 1_700_000_000_000 + i * 1000,
      updatedAt: 1_700_000_000_000 + i * 1000,
    })
    const aid = `a-${i}`
    msgs.push({
      id: aid,
      role: 'assistant',
      type: 'assistant',
      content: `第 ${i} 轮助手回复正文。`,
      parts:
        i % 3 === 0
          ? [
              { id: `${aid}:r`, type: 'reasoning', text: `第 ${i} 轮思考过程` },
              {
                id: `${aid}:t1`,
                callId: `call-${i}`,
                type: 'tool',
                toolName: 'read_file',
                state: 'completed',
                input: { path: `src/file-${i}.ts` },
                result: { status: 'succeeded', content: 'ok', durationMs: 42 },
              },
            ]
          : [],
      parentMid: uid,
      branchId: 'main',
      createdAt: 1_700_000_000_000 + i * 1000 + 500,
      updatedAt: 1_700_000_000_000 + i * 1000 + 500,
      contextTokens: i * 500,
    })
    prevId = aid
  }
  return msgs
}

function buildScenario(options: { customTheme: boolean; turns: number; withModelOverride?: boolean }) {
  const rawHistory = makeNormalizedHistory(options.turns)
  const uiCore = createUiCore()
  const directListeners = new Set<(event: any) => void>()

  const colorTheme = options.customTheme
    ? {
        activePresetId: 'imported-1',
        importedPresets: [
          {
            id: 'imported-1',
            name: '自定义测试主题',
            description: '验证导入主题不反复重建 ThemeProvider',
            mode: 'light',
            baseColors: {
              background: '#edf7ef',
              surface: '#fbfff7',
              surfaceCode: '#e6f2ea',
              primary: '#4f7f5b',
              secondary: '#0f766e',
              text: '#17351f',
              border: 'rgba(23,53,31,.14)',
              success: '#16a34a',
              warning: '#ca8a04',
              danger: '#dc2626',
            },
          },
        ],
      }
    : { activePresetId: 'moss-green', importedPresets: [] }

  // 与生产 lazyChatStore.ensureChatLoaded 对齐：已加载会话经过 normalizeStoredChat 归一化。
  const normalizedChat = normalizeStoredChat(
    {
      id: 'chat-1',
      title: '流式渲染预算测试会话',
      status: 'completed',
      createdAt: 1_700_000_000_000,
      updatedAt: rawHistory[rawHistory.length - 1].updatedAt,
      sessionVersion: 1,
      messages: rawHistory,
      branching: {
        activeBranchId: 'main',
        branches: [{ id: 'main', headMid: rawHistory[rawHistory.length - 1].id }],
      },
      ...(options.withModelOverride
        ? { modelOverride: { kind: 'provider', providerId: 'prov-1', groupId: '', modelId: 'gpt-4o-mini' } }
        : null),
    },
    'role',
  )
  normalizedChat.sessionVersion = 1

  const serverChatSnapshot = structuredClone(normalizedChat)
  let serverVersion = 1
  let simNow = 1_700_001_000_000
  const nextTs = () => {
    simNow += 100
    return simNow
  }

  const state: any = {
    loading: false,
    modal: '',
    activeRunCards: [],
    settledRuns: {},
    followRun: '',
    chatSettings: { savingByTarget: {} },
    chatLoadFailures: {},
    modelGroups: { items: [] },
    hookPrompts: { loading: false, error: '', library: { presets: [] } },
    placeholders: {
      loading: false,
      error: '',
      library: { placeholders: [], folders: [] },
      preview: { text: '', problems: [] },
      problems: [],
      dependencyTree: { name: '' },
    },
    systemPlugins: { loading: false, error: '', items: [], selectedPluginId: '', selectedPlugin: null, availableInterfaces: [] },
    providerCapabilities: { value: { protocols: [], reasoningEfforts: [] } },
    composerDrafts: {},
    activeSessionComposerDraftKey: 'role:role-1:chat-1',
    draft: {
      activeTargetKind: 'role',
      activeRoleId: 'role-1',
      activeGroupId: '',
      activeWorkspaceId: '',
      input: '',
      images: [],
    },
    data: {
      version: 2,
      roles: [
        {
          id: 'role-1',
          name: '测试角色',
          createdAt: 1,
          updatedAt: 1,
          modelCandidates: [{ id: 'c1', providerId: 'p1', modelId: 'm1' }],
          defaultModelCandidateId: 'c1',
        },
      ],
      groups: [],
      workspaces: [],
      favorites: { folders: [], chatRefsByFolderId: {} },
      desks: { entries: [], groups: [] },
      settings: {
        providers: [{ id: 'p1', name: 'Provider', baseUrl: 'http://127.0.0.1', apiKey: '', models: ['m1'] }],
        colorTheme,
        workProcessDisplayEnabled: true,
        workProcessDisplayMode: 'collapse-when-done',
        workProcessInnerScrollEnabled: true,
        workProcessInnerScrollHeight: 420,
        workProcessInnerScrollWidth: 85,
        messageOffscreenSkipEnabled: false,
        reasoningDisplayMode: 'collapse-when-done',
        reasoningRenderEnabled: false,
      },
      ui: {
        activeTargetKind: 'role',
        activeRoleId: 'role-1',
      },
      chatsByRole: {
        'role-1': {
          activeChatId: 'chat-1',
          chatMetas: [
            {
              id: 'chat-1',
              title: '流式渲染预算测试会话',
              createdAt: 1_700_000_000_000,
              updatedAt: normalizedChat.updatedAt,
              lastMessagePreview: '历史摘要',
              messageCount: normalizedChat.messages.length,
              hasPending: false,
              runStatus: 'completed',
              runStatusChangedAt: normalizedChat.updatedAt,
              listAnchorAt: normalizedChat.updatedAt,
              contextTokens: options.turns * 500,
            },
          ],
          chats: [normalizedChat],
        },
      },
      chatsByGroup: {},
      chatsByWorkspace: {},
    },
  }

  const subscribeDirectEvents = (listener: (event: any) => void) => {
    directListeners.add(listener)
    return () => directListeners.delete(listener)
  }

  const emitDirect = (name: string, payload: any) => {
    for (const listener of Array.from(directListeners)) {
      listener({ name, payload })
    }
  }

  const lazyStore = createLazyChatStore({
    storage: {
      get: async () => null,
      set: async () => {},
    },
    getState: () => state,
    loadSplitMeta: async () => ({ roleFolders: { 'role-1': 'role-1' }, groupFolders: {} }),
    getSplitMetaCache: () => ({ roleFolders: { 'role-1': 'role-1' }, groupFolders: {} }),
    loadChatIndex: async () => null,
  })

  const ebRunEvents = createEbRunEventConsumer({
    getState: () => state,
    emitScope: uiCore.emitScope,
    subscribeDirectEvents,
  })
  ebRunEvents.start()

  const uiPolling = createUiPolling({
    getState: () => state,
    emitScope: uiCore.emitScope,
    subscribeDirectEvents,
    activeTargetKind: () => 'role',
    activeChatFromData: () => state.data.chatsByRole['role-1'].chats[0],
    refreshChatIndex: async () => null,
    reloadChatBody: async () => structuredClone(serverChatSnapshot),
    upsertLoadedChat: (kind, targetId, chat) => lazyStore.upsertLoadedChat(kind, targetId, chat),
    syncWorkspaceChatById: async () => false,
    refreshWorkspaceChats: async () => null,
  })
  uiPolling.startUiPollers()

  const controller: any = {
    getState: () => state,
    getSnapshot: uiCore.getVer,
    getScopeVer: uiCore.getScopeVer,
    subscribe: uiCore.subscribe,
    subscribeScope: uiCore.subscribeScope,
    emitScope: uiCore.emitScope,
    activeRole: () => state.data.roles[0],
    activeChat: () => state.data.chatsByRole['role-1'].chats[0],
    getComposerDraft: () => ({ input: state.draft.input, images: state.draft.images }),
    getMessageById: (mid: string) => {
      const chat = state.data.chatsByRole['role-1'].chats[0]
      return chat.messages.find((m: any) => m.id === mid) || null
    },
    renderAssistantInto: vi.fn((el: HTMLElement, text: string) => {
      el.textContent = String(text || '')
    }),
    fmtTime: () => '20:00',
    capabilities: { ui: {}, clipboard: {} },
    actions: {
      setComposerInput: (next: string) => {
        state.draft.input = next
      },
      checkToolWorkDirectoryPrompt: () => {},
      prewarmRenderCache: () => ({ cancel: () => {} }),
    },
  }

  return {
    state,
    controller,
    emitDirect,
    nextTs,
    bumpServerSnapshot: (mutate: (chat: any) => void) => {
      serverVersion += 1
      mutate(serverChatSnapshot)
      serverChatSnapshot.sessionVersion = serverVersion
      serverChatSnapshot.updatedAt = nextTs()
      return serverVersion
    },
    stop: () => {
      ebRunEvents.stop()
      uiPolling.stopUiPollers()
    },
  }
}

async function settleFrames(ms = 40) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

describe('AiChatApp 流式思维链与工具调用渲染预算', () => {
  let host: HTMLDivElement | null = null
  let root: any = null

  afterEach(() => {
    if (root) {
      act(() => root.unmount())
      root = null
    }
    host?.remove()
    host = null
    disableRenderProbe()
    resetRenderProbe()
  })

  const scenarios: Array<{ label: string; customTheme: boolean; withModelOverride: boolean }> = [
    { label: '内置主题', customTheme: false, withModelOverride: false },
    { label: '自定义导入主题', customTheme: true, withModelOverride: false },
    { label: '自定义导入主题+会话临时模型覆盖', customTheme: true, withModelOverride: true },
  ]

  for (const scenario of scenarios) {
    it(`全流式周期内冷壳层零唤醒且不惊动输入区/顶栏/弹层/侧栏/历史消息行、不卸载活消息 (${scenario.label})`, async () => {
      const sc = buildScenario({
        customTheme: scenario.customTheme,
        turns: 20,
        withModelOverride: scenario.withModelOverride,
      })
      host = document.createElement('div')
      document.body.appendChild(host)
      root = createRoot(host)

      act(() => {
        root.render(
          <AiChatApp
            controller={sc.controller}
            bootstrap={{ businessAvailable: true } as any}
            releaseViews={{ tool: {}, plugin: {} } as any}
            onReleaseRefresh={() => {}}
          />,
        )
      })
      for (let i = 0; i < 8; i += 1) {
        await settleFrames(40)
      }

      enableRenderProbe()

      // 1. 发起运行
      resetRenderProbe()
      const chat = sc.state.data.chatsByRole['role-1'].chats[0]
      const lastPrevId = chat.messages[chat.messages.length - 1].id
      const userNewId = 'u-new'
      const tsUser = sc.nextTs()
      const userMessage = normalizeChatMessage({
        id: userNewId,
        role: 'user',
        type: 'user',
        content: '帮我查一下文件',
        parentMid: lastPrevId,
        branchId: 'main',
        createdAt: tsUser,
        updatedAt: tsUser,
      })
      appendChatMessage(chat, userMessage)
      sc.bumpServerSnapshot((snap) => {
        snap.status = 'running'
        snap.messages.push(structuredClone(userMessage))
      })
      sc.emitDirect('eucliBox.run.event', {
        type: 'run_started',
        runId: 'run-1',
        payload: {
          id: 'run-1',
          runId: 'run-1',
          roleId: 'role-1',
          sessionId: 'chat-1',
          inputMessageId: userNewId,
          lastMessageId: userNewId,
          status: 'running',
          stream: true,
        },
      })
      await settleFrames(40)
      const afterRunStarted = snapshotRenderProbe().counts
      // 终极运行铁律：冷壳层根与 ShellFrame 在运行启动瞬间严格零唤醒。
      expect(afterRunStarted.appRoot).toBe(0)
      expect(afterRunStarted.shell).toBe(0)
      expect(afterRunStarted.topbar).toBe(0)
      expect(afterRunStarted.overlay).toBe(0)
      expect(afterRunStarted.settings).toBe(0)
      expect(afterRunStarted.sidebar).toBe(0)
      // 仅挂载新用户消息与尾部占位，不能波及 40 条历史消息。
      expect(afterRunStarted.messageRow).toBeLessThanOrEqual(2)

      // 2. 思维链首字 + 伴随的内核 saveRunSession -> session.change
      resetRenderProbe()
      const tsThink = sc.nextTs()
      sc.emitDirect('eucliBox.run.event', {
        type: 'assistant_message_delta',
        runId: 'run-1',
        payload: {
          runId: 'run-1',
          roleId: 'role-1',
          sessionId: 'chat-1',
          messageId: 'a-new-1',
          parentMessageId: userNewId,
          messageType: 'assistant',
          reasoningDelta: '首先我需要查看源码',
          createdAt: tsThink,
          messageCreatedAt: tsThink,
          stream: true,
        },
      })
      await settleFrames(40)
      const domAfterThinkingStart = host.querySelector('[data-mid="a-new-1"]')
      expect(domAfterThinkingStart).not.toBeNull()

      const v2 = sc.bumpServerSnapshot((snap) => {
        snap.status = 'running'
        snap.messages.push({
          id: 'a-new-1',
          role: 'assistant',
          type: 'assistant',
          content: '',
          parts: [{ id: 'a-new-1:reasoning', type: 'reasoning', text: '首先我需要查看源码' }],
          parentMid: userNewId,
          branchId: 'main',
          createdAt: tsThink,
          updatedAt: tsThink,
        })
      })
      sc.emitDirect('eucliBox.session.change', {
        targetKind: 'session',
        location: { kind: 'role', roleId: 'role-1', groupId: '', workspaceId: '', sessionId: 'chat-1' },
        changeType: 'session_persisted',
        version: v2,
        occurredAt: sc.nextTs(),
      })
      await settleFrames(50)
      const afterThinkingStart = snapshotRenderProbe().counts
      // 终极运行铁律：思维链首字 + session.change 对账瞬间，冷壳层根、ShellFrame 与各非消息区全部严格 0 重渲染。
      expect(afterThinkingStart.appRoot).toBe(0)
      expect(afterThinkingStart.shell).toBe(0)
      expect(afterThinkingStart.composer).toBe(0)
      expect(afterThinkingStart.topbar).toBe(0)
      expect(afterThinkingStart.overlay).toBe(0)
      expect(afterThinkingStart.settings).toBe(0)
      expect(afterThinkingStart.sidebar).toBe(0)
      expect(afterThinkingStart.sidebarB).toBe(0)
      // 最多只允许父用户行（补齐 nextAssistantMid）+ 新助手行本身，历史 35+ 行必须为 0。
      expect(afterThinkingStart.messageRow).toBeLessThanOrEqual(2)
      expect(host.querySelector('[data-mid="a-new-1"]')).toBe(domAfterThinkingStart)

      // 3. 持续思维链增量：整壳零渲染
      resetRenderProbe()
      sc.emitDirect('eucliBox.run.event', {
        type: 'assistant_message_delta',
        runId: 'run-1',
        payload: {
          runId: 'run-1',
          roleId: 'role-1',
          sessionId: 'chat-1',
          messageId: 'a-new-1',
          parentMessageId: userNewId,
          messageType: 'assistant',
          reasoningDelta: '继续补充分析步骤……',
          createdAt: sc.nextTs(),
          messageCreatedAt: tsThink,
          stream: true,
        },
      })
      await settleFrames(40)
      expect(snapshotRenderProbe().counts).toEqual({
        appRoot: 0,
        shell: 0,
        topbar: 0,
        sidebar: 0,
        sidebarB: 0,
        composer: 0,
        sessionViewport: 0,
        settings: 0,
        overlay: 0,
        messageList: 0,
        messageRow: 0,
      })

      // 4. 工具调用到达（partsDelta）+ 伴随的内核 saveRunSession -> session.change
      resetRenderProbe()
      const domBeforeToolCall = host.querySelector('[data-mid="a-new-1"]')
      const tsTool = sc.nextTs()
      sc.emitDirect('eucliBox.run.event', {
        type: 'assistant_message_delta',
        runId: 'run-1',
        payload: {
          runId: 'run-1',
          roleId: 'role-1',
          sessionId: 'chat-1',
          messageId: 'a-new-1',
          parentMessageId: userNewId,
          messageType: 'assistant',
          partsDelta: [
            {
              id: 'part-tool-1',
              callId: 'call-new-1',
              type: 'tool',
              toolName: 'read_file',
              state: 'requested',
              input: { path: 'src/index.ts' },
            },
          ],
          createdAt: tsTool,
          messageCreatedAt: tsThink,
          stream: true,
        },
      })
      await settleFrames(40)
      const domAfterToolDelta = host.querySelector('[data-mid="a-new-1"]')

      const v3 = sc.bumpServerSnapshot((snap) => {
        snap.status = 'running'
        const msg = snap.messages.find((m: any) => m.id === 'a-new-1')
        msg.parts.push({
          id: 'part-tool-1',
          callId: 'call-new-1',
          type: 'tool',
          toolName: 'read_file',
          state: 'running',
          input: { path: 'src/index.ts' },
        })
        msg.updatedAt = tsTool
      })
      sc.emitDirect('eucliBox.session.change', {
        targetKind: 'session',
        location: { kind: 'role', roleId: 'role-1', groupId: '', workspaceId: '', sessionId: 'chat-1' },
        changeType: 'session_persisted',
        version: v3,
        occurredAt: sc.nextTs(),
      })
      await settleFrames(50)

      const afterToolCall = snapshotRenderProbe().counts
      // 终极运行铁律：首次工具调用到达 + session.change 对账瞬间，冷壳层根与 ShellFrame 严格 0 重渲染。
      expect(afterToolCall.appRoot).toBe(0)
      expect(afterToolCall.shell).toBe(0)
      expect(afterToolCall.composer).toBe(0)
      expect(afterToolCall.topbar).toBe(0)
      expect(afterToolCall.overlay).toBe(0)
      expect(afterToolCall.settings).toBe(0)
      expect(afterToolCall.sidebar).toBe(0)
      expect(afterToolCall.sidebarB).toBe(0)
      // 历史消息行与活消息行外壳都不应重建（活正文由 LiveAssistantBody 局部刷新）。
      expect(afterToolCall.messageRow).toBe(0)
      // 工作过程面板必须原地激活：活消息 DOM 节点全程严格保持同一引用，不卸载重建。
      expect(domAfterToolDelta).toBe(domBeforeToolCall)
      expect(host.querySelector('[data-mid="a-new-1"]')).toBe(domBeforeToolCall)
      expect(host.querySelectorAll('[data-tool-process-divider="start"]').length).toBeGreaterThan(0)

      sc.stop()
    })
  }
})
