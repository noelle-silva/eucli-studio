import { createRoot } from 'react-dom/client'
import { createEbRunEventConsumer } from '../src/controller/ebRunEvents'
import {
  disableRenderProbe,
  enableRenderProbe,
  resetRenderProbe,
  snapshotRenderProbe,
} from '../src/diagnostics/renderProbe'
import { appendChatMessage } from '../src/domain/chatMessageCollection'
import { normalizeChatMessage } from '../src/domain/message'
import { createLazyChatStore } from '../src/storage/lazyChatStore'
import { AiChatApp } from '../src/ui/App'
import { createUiCore } from '../src/ui/uiCore'
import { createUiPolling } from '../src/ui/uiPolling'
import { benchStage, clearStage } from './stage'
import { forceLayout, nextFrame, round, waitFrames } from './stats'
import type { StreamingPhaseRow, StreamingThemeResult } from './types'

function makeHistoryMessages(turns: number) {
  const msgs: any[] = []
  let prevId = ''
  for (let i = 1; i <= turns; i++) {
    const uid = `u-${i}`
    msgs.push({
      id: uid,
      role: 'user',
      type: 'user',
      content: `第 ${i} 轮提问：请帮我分析项目结构并检查渲染性能瓶颈。`,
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
      content: [
        `### 第 ${i} 轮分析结论`,
        '',
        `已完成第 ${i} 个模块的检查，包含 **引用稳定性**、*订阅范围* 与 \`ChatMessageList\` 行级缓存验证。`,
        '',
        '```ts',
        `export function checkTurn${i}(count: number) {`,
        `  return count * ${i}`,
        '}',
        '```',
      ].join('\n'),
      parts:
        i % 4 === 0
          ? [
              { id: `${aid}:r`, type: 'reasoning', text: `第 ${i} 轮思考：需要读取目标源码并比对渲染次数。` },
              {
                id: `${aid}:t1`,
                callId: `call-${i}`,
                type: 'tool',
                toolName: 'read_file',
                state: 'completed',
                input: { path: `src/module-${i}.ts` },
                result: { status: 'succeeded', content: `ok(${i})`, durationMs: 36 },
              },
            ]
          : [],
      parentMid: uid,
      branchId: 'main',
      createdAt: 1_700_000_000_000 + i * 1000 + 500,
      updatedAt: 1_700_000_000_000 + i * 1000 + 500,
      contextTokens: i * 600,
    })
    prevId = aid
  }
  return msgs
}

function buildBenchApp(
  engine: { renderAssistantInto: (el: unknown, text: unknown, options?: any) => void },
  options: { customTheme: boolean; turns: number },
) {
  const history = makeHistoryMessages(options.turns)
  const uiCore = createUiCore()
  const directListeners = new Set<(event: any) => void>()

  const colorTheme = options.customTheme
    ? {
        activePresetId: 'imported-bench',
        importedPresets: [
          {
            id: 'imported-bench',
            name: '基准自定义配色',
            description: '复现自定义主题全局重建',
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

  let simNow = 1_700_001_000_000
  const nextTs = () => {
    simNow += 120
    return simNow
  }

  const initialChat = {
    id: 'chat-bench',
    title: '流式卡顿基准会话',
    createdAt: 1_700_000_000_000,
    updatedAt: history[history.length - 1].updatedAt,
    sessionVersion: 1,
    messages: history,
    branching: {
      activeBranchId: 'main',
      branches: [{ id: 'main', headMid: history[history.length - 1].id }],
    },
  }

  const serverChatSnapshot = structuredClone(initialChat)
  let serverVersion = 1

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
    activeSessionComposerDraftKey: 'role:role-1:chat-bench',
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
          name: '基准角色',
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
          activeChatId: 'chat-bench',
          chatMetas: [
            {
              id: 'chat-bench',
              title: '流式卡顿基准会话',
              createdAt: 1_700_000_000_000,
              updatedAt: initialChat.updatedAt,
              lastMessagePreview: '历史摘要',
              messageCount: history.length,
              hasPending: false,
              runStatus: '',
              runStatusChangedAt: 0,
              listAnchorAt: initialChat.updatedAt,
              contextTokens: options.turns * 600,
            },
          ],
          chats: [initialChat],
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
    renderAssistantInto: (el: HTMLElement, text: string, opts?: any) => engine.renderAssistantInto(el, text, opts),
    fmtTime: () => '20:00',
    capabilities: { ui: {}, clipboard: {} },
    actions: {
      setComposerInput: (next: string) => {
        state.draft.input = next
      },
      checkToolWorkDirectoryPrompt: () => {},
      prewarmRenderCache: () => ({ cancel: () => {} }),
      openMermaidViewer: () => {},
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

async function waitForAllBatchesRevealed(host: HTMLElement, minNodes: number) {
  for (let i = 0; i < 120; i += 1) {
    await nextFrame()
    const staging = host.querySelector('[data-fw-message-batch="staging"]')
    const rows = host.querySelectorAll('[data-mid]').length
    if (!staging && rows >= minNodes) {
      await waitFrames(3)
      return
    }
  }
}

async function runPhaseMeasured(
  phase: string,
  action: () => Promise<void> | void,
  checkDomPreserved?: () => boolean,
): Promise<StreamingPhaseRow> {
  resetRenderProbe()
  // 用 rAF 节拍监控主线程最长单帧卡顿（等效用户在输入框按住 '1' 时的卡顿感知）。
  let running = true
  let maxFrameMs = 0
  let lastFrameAt = performance.now()
  const pump = () => {
    const now = performance.now()
    const dt = now - lastFrameAt
    if (dt > maxFrameMs) maxFrameMs = dt
    lastFrameAt = now
    if (running) requestAnimationFrame(pump)
  }
  await nextFrame()
  lastFrameAt = performance.now()
  const rafId = requestAnimationFrame(pump)

  const t0 = performance.now()
  await action()
  await waitFrames(4)
  forceLayout()
  const nowAfter = performance.now()
  if (nowAfter - lastFrameAt > maxFrameMs) maxFrameMs = nowAfter - lastFrameAt
  running = false
  cancelAnimationFrame(rafId)

  const counts = snapshotRenderProbe().counts
  return {
    phase,
    maxFrameMs: round(maxFrameMs, 2),
    totalMs: round(nowAfter - t0, 2),
    appRootRenders: counts.appRoot,
    shellRenders: counts.shell,
    composerRenders: counts.composer,
    topbarRenders: counts.topbar,
    overlayRenders: counts.overlay,
    messageListRenders: counts.messageList,
    messageRowRenders: counts.messageRow,
    domPreserved: checkDomPreserved ? checkDomPreserved() : true,
  }
}

async function executeRunTurn(
  sc: ReturnType<typeof buildBenchApp>,
  host: HTMLElement,
  tag: string,
  measure: boolean,
): Promise<StreamingPhaseRow[]> {
  const rows: StreamingPhaseRow[] = []
  const chat = sc.state.data.chatsByRole['role-1'].chats[0]
  const lastPrevId = chat.messages[chat.messages.length - 1].id
  const userId = `u-${tag}`
  const assistantId = `a-${tag}`
  const runId = `run-${tag}`
  const tsUser = sc.nextTs()

  const startRun = async () => {
    const userMessage = normalizeChatMessage({
      id: userId,
      role: 'user',
      type: 'user',
      content: `第 ${tag} 次触发：检查工具调用与思维链`,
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
      runId,
      payload: {
        id: runId,
        runId,
        roleId: 'role-1',
        sessionId: 'chat-bench',
        inputMessageId: userId,
        lastMessageId: userId,
        status: 'running',
        stream: true,
      },
    })
  }
  if (measure) rows.push(await runPhaseMeasured('run_started', startRun))
  else {
    await startRun()
    await waitFrames(4)
  }

  const tsThink = sc.nextTs()
  const triggerThinkingStart = async () => {
    sc.emitDirect('eucliBox.run.event', {
      type: 'assistant_message_delta',
      runId,
      payload: {
        runId,
        roleId: 'role-1',
        sessionId: 'chat-bench',
        messageId: assistantId,
        parentMessageId: userId,
        messageType: 'assistant',
        reasoningDelta: '首先分析当前上下文与需要调用的工具。',
        createdAt: tsThink,
        messageCreatedAt: tsThink,
        stream: true,
      },
    })
    await waitFrames(2)
    const v2 = sc.bumpServerSnapshot((snap) => {
      snap.messages.push({
        id: assistantId,
        role: 'assistant',
        type: 'assistant',
        content: '',
        parts: [{ id: `${assistantId}:reasoning`, type: 'reasoning', text: '首先分析当前上下文与需要调用的工具。' }],
        parentMid: userId,
        branchId: 'main',
        createdAt: tsThink,
        updatedAt: tsThink,
      })
    })
    sc.emitDirect('eucliBox.session.change', {
      targetKind: 'session',
      location: { kind: 'role', roleId: 'role-1', groupId: '', workspaceId: '', sessionId: 'chat-bench' },
      changeType: 'session_persisted',
      version: v2,
      occurredAt: sc.nextTs(),
    })
  }
  if (measure) rows.push(await runPhaseMeasured('thinking_start', triggerThinkingStart))
  else {
    await triggerThinkingStart()
    await waitFrames(4)
  }

  const triggerThinkingContinue = async () => {
    for (let k = 0; k < 5; k += 1) {
      sc.emitDirect('eucliBox.run.event', {
        type: 'assistant_message_delta',
        runId,
        payload: {
          runId,
          roleId: 'role-1',
          sessionId: 'chat-bench',
          messageId: assistantId,
          parentMessageId: userId,
          messageType: 'assistant',
          reasoningDelta: `继续推演步骤 ${k + 1}……`,
          createdAt: sc.nextTs(),
          messageCreatedAt: tsThink,
          stream: true,
        },
      })
      await nextFrame()
    }
  }
  if (measure) rows.push(await runPhaseMeasured('thinking_stream', triggerThinkingContinue))
  else {
    await triggerThinkingContinue()
    await waitFrames(3)
  }

  const domBeforeTool = host.querySelector(`[data-mid="${assistantId}"]`)
  const tsTool = sc.nextTs()
  const triggerToolCall = async () => {
    sc.emitDirect('eucliBox.run.event', {
      type: 'assistant_message_delta',
      runId,
      payload: {
        runId,
        roleId: 'role-1',
        sessionId: 'chat-bench',
        messageId: assistantId,
        parentMessageId: userId,
        messageType: 'assistant',
        partsDelta: [
          {
            id: `part-tool-${tag}`,
            callId: `call-${tag}`,
            type: 'tool',
            toolName: 'read_file',
            state: 'requested',
            input: { path: 'src/ui/App.tsx' },
          },
        ],
        createdAt: tsTool,
        messageCreatedAt: tsThink,
        stream: true,
      },
    })
    await waitFrames(2)
    const v3 = sc.bumpServerSnapshot((snap) => {
      const msg = snap.messages.find((m: any) => m.id === assistantId)
      if (msg) {
        msg.parts.push({
          id: `part-tool-${tag}`,
          callId: `call-${tag}`,
          type: 'tool',
          toolName: 'read_file',
          state: 'running',
          input: { path: 'src/ui/App.tsx' },
        })
        msg.updatedAt = tsTool
      }
    })
    sc.emitDirect('eucliBox.session.change', {
      targetKind: 'session',
      location: { kind: 'role', roleId: 'role-1', groupId: '', workspaceId: '', sessionId: 'chat-bench' },
      changeType: 'session_persisted',
      version: v3,
      occurredAt: sc.nextTs(),
    })
  }
  if (measure) {
    rows.push(
      await runPhaseMeasured(
        'tool_call_arrive',
        triggerToolCall,
        () => domBeforeTool !== null && host.querySelector(`[data-mid="${assistantId}"]`) === domBeforeTool,
      ),
    )
  } else {
    await triggerToolCall()
    await waitFrames(4)
  }

  // 收尾本轮运行，避免残留运行卡污染下一轮。
  sc.emitDirect('eucliBox.run.event', {
    type: 'assistant_message_delta',
    runId,
    payload: {
      runId,
      roleId: 'role-1',
      sessionId: 'chat-bench',
      messageId: assistantId,
      parentMessageId: userId,
      messageType: 'assistant',
      contentDelta: '已完成文件分析。',
      status: 'completed',
      createdAt: sc.nextTs(),
      messageCreatedAt: tsThink,
      stream: true,
    },
  })
  const vEnd = sc.bumpServerSnapshot((snap) => {
    const msg = snap.messages.find((m: any) => m.id === assistantId)
    if (msg) {
      msg.content = '已完成文件分析。'
      msg.updatedAt = sc.nextTs()
    }
    snap.status = 'completed'
  })
  sc.emitDirect('eucliBox.session.change', {
    targetKind: 'session',
    location: { kind: 'role', roleId: 'role-1', groupId: '', workspaceId: '', sessionId: 'chat-bench' },
    changeType: 'session_persisted',
    version: vEnd,
    occurredAt: sc.nextTs(),
  })
  await waitFrames(4)
  return rows
}

async function measureVariant(
  engine: { renderAssistantInto: (el: unknown, text: unknown, options?: any) => void },
  customTheme: boolean,
  turns: number,
): Promise<StreamingThemeResult> {
  clearStage()
  const host = document.createElement('div')
  host.style.width = '1440px'
  host.style.height = '900px'
  host.style.position = 'relative'
  host.style.overflow = 'hidden'
  benchStage().appendChild(host)

  const sc = buildBenchApp(engine, { customTheme, turns })
  const root = createRoot(host)
  root.render(
    <AiChatApp
      controller={sc.controller}
      bootstrap={{ businessAvailable: true } as any}
      releaseViews={{ tool: {}, plugin: {} } as any}
      onReleaseRefresh={() => {}}
    />,
  )

  await waitForAllBatchesRevealed(host, turns)
  // 先跑一轮预热，让 Emotion 规则与 JIT 热起来，排除首次挂载噪声。
  await executeRunTurn(sc, host, 'warmup', false)

  enableRenderProbe()
  resetRenderProbe()
  const phases = await executeRunTurn(sc, host, 'measured', true)
  disableRenderProbe()
  resetRenderProbe()

  sc.stop()
  root.unmount()
  host.remove()

  return {
    themeKind: customTheme ? 'custom-imported' : 'builtin',
    turns,
    phases,
  }
}

export async function measureStreamingStutter(engine: {
  renderAssistantInto: (el: unknown, text: unknown, options?: any) => void
}): Promise<StreamingThemeResult[]> {
  const builtin = await measureVariant(engine, false, 40)
  const custom = await measureVariant(engine, true, 40)
  return [builtin, custom]
}
