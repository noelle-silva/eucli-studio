import { describe, expect, it, vi } from 'vitest'
import { chatMetaFromChat } from '../domain/chatMeta'
import { refreshScopes } from '../domain/uiRefreshScope'
import { workspaceRoleTargetId } from '../domain/workspaceRoleTarget'
import { createSessionChangeReconciler } from './sessionChangeReconciler'

async function flushMicrotasks() {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve()
  }
}

function makeSessionPersistedEvent(options: {
  kind: 'role' | 'workspace'
  version: number
  occurredAt?: number
}) {
  return {
    targetKind: 'session',
    changeType: 'session_persisted',
    version: options.version,
    occurredAt: options.occurredAt ?? 2000 + options.version,
    location:
      options.kind === 'workspace'
        ? { kind: 'workspace', workspaceId: 'ws-1', roleId: 'role-1', sessionId: 'chat-1' }
        : { kind: 'role', roleId: 'role-1', sessionId: 'chat-1' },
  }
}

function createHarness(options?: { kind?: 'role' | 'workspace' }) {
  const kind = options?.kind ?? 'role'
  const u1 = { id: 'u-1', role: 'user', content: '你好', parentMid: '', createdAt: 1000, updatedAt: 1000 }
  const a1 = {
    id: 'a-1',
    role: 'assistant',
    content: '',
    parts: [{ id: 'a-1:r', type: 'reasoning', text: '先思考一下' }],
    parentMid: 'u-1',
    createdAt: 1001,
    updatedAt: 1001,
    streaming: true,
    pending: true,
  }
  const chat: any = {
    id: 'chat-1',
    title: '流式会话',
    status: 'running',
    createdAt: 1000,
    updatedAt: 1001,
    sessionVersion: 1,
    messages: [u1, a1],
    branching: {
      activeBranchId: 'main',
      branches: [{ id: 'main', headMid: 'a-1', forkFromMid: '' }],
    },
    asyncToolTasks: [],
  }
  const box: any = {
    activeChatId: 'chat-1',
    chats: [chat],
    chatMetas: [chatMetaFromChat(chat)],
  }
  const wsTargetId = workspaceRoleTargetId('ws-1', 'role-1')
  const state: any = {
    data:
      kind === 'workspace'
        ? { chatsByRole: {}, chatsByGroup: {}, chatsByWorkspace: { [wsTargetId]: box } }
        : { chatsByRole: { 'role-1': box }, chatsByGroup: {}, chatsByWorkspace: {} },
  }

  const emittedScopes: string[] = []
  let onPull: (targetChat: any, targetBox: any) => boolean = () => true

  const syncChatById = vi.fn(async () => onPull(chat, box))
  const syncWorkspaceChatById = vi.fn(async () => onPull(chat, box))
  const requestListReconcile = vi.fn()

  const reconciler = createSessionChangeReconciler({
    getState: () => state,
    activeScope: () => (kind === 'role' ? { kind: 'role', targetId: 'role-1' } : null),
    activeChatIdForScope: () => 'chat-1',
    activeWorkspaceTarget: () => (kind === 'workspace' ? { workspaceId: 'ws-1', roleId: 'role-1' } : null),
    emitScope: (scope) => emittedScopes.push(scope),
    isDisposed: () => false,
    syncChatById,
    syncWorkspaceChatById,
    requestListReconcile,
  })

  return {
    chat,
    box,
    u1,
    a1,
    emittedScopes,
    syncChatById,
    syncWorkspaceChatById,
    requestListReconcile,
    setOnPull: (fn: (targetChat: any, targetBox: any) => boolean) => {
      onPull = fn
    },
    reconciler,
  }
}

describe('sessionChangeReconciler（流式落盘防卡顿对账契约）', () => {
  it('运行期无实质视图变更的 session.change 必须完成内核对账，且不触发任何 chatList 或 session 广播', async () => {
    const h = createHarness({ kind: 'role' })
    h.setOnPull((chat, box) => {
      // 模拟内核落盘只推进 updatedAt 与 sessionVersion，历史与当前消息引用均保持不变。
      chat.updatedAt = 2500
      chat.sessionVersion = 2
      box.chatMetas = [chatMetaFromChat(chat)]
      return true
    })

    h.reconciler.applyEvent(makeSessionPersistedEvent({ kind: 'role', version: 2 }))
    await flushMicrotasks()

    expect(h.syncChatById).toHaveBeenCalledTimes(1)
    expect(h.chat.sessionVersion).toBe(2)
    expect(h.emittedScopes).toEqual([])
  })

  it('当内核返回了新的消息引用但列表摘要未变时，只广播 session 而不误广播 chatList', async () => {
    const h = createHarness({ kind: 'role' })
    h.setOnPull((chat, box) => {
      // 更新历史或非摘要字段（例如思考片段增量），chatMetaShapeKey 保持不变，但正文消息引用已更新。
      const updatedA1 = {
        ...h.a1,
        parts: [{ id: 'a-1:r', type: 'reasoning', text: '先思考一下，再补充细节' }],
        updatedAt: 3000,
      }
      chat.messages = [h.u1, updatedA1]
      chat.updatedAt = 3000
      chat.sessionVersion = 3
      box.chatMetas = [chatMetaFromChat(chat)]
      return true
    })

    h.reconciler.applyEvent(makeSessionPersistedEvent({ kind: 'role', version: 3 }))
    await flushMicrotasks()

    expect(h.syncChatById).toHaveBeenCalledTimes(1)
    expect(h.emittedScopes).toEqual([refreshScopes.session('role', 'role-1', 'chat-1')])
  })

  it('当会话进入终态或列表摘要变化时，必须同时广播 chatList 与 session', async () => {
    const h = createHarness({ kind: 'role' })
    h.setOnPull((chat, box) => {
      const doneA1 = { ...h.a1, content: '最终回复', streaming: false, pending: false, updatedAt: 4000 }
      chat.status = 'completed'
      chat.messages = [h.u1, doneA1]
      chat.updatedAt = 4000
      chat.sessionVersion = 4
      box.chatMetas = [chatMetaFromChat(chat)]
      return true
    })

    h.reconciler.applyEvent(makeSessionPersistedEvent({ kind: 'role', version: 4 }))
    await flushMicrotasks()

    expect(h.syncChatById).toHaveBeenCalledTimes(1)
    expect(h.emittedScopes).toEqual([
      refreshScopes.chatList('role', 'role-1'),
      refreshScopes.session('role', 'role-1', 'chat-1'),
    ])
  })

  it('不高于本地已知版本的 session.change 直接忽略，不触发拉取也不广播', async () => {
    const h = createHarness({ kind: 'role' })

    h.reconciler.applyEvent(makeSessionPersistedEvent({ kind: 'role', version: 1 }))
    await flushMicrotasks()

    expect(h.syncChatById).not.toHaveBeenCalled()
    expect(h.emittedScopes).toEqual([])
  })

  it('工作区会话同样遵守无实质变更零广播契约', async () => {
    const h = createHarness({ kind: 'workspace' })
    h.setOnPull((chat, box) => {
      chat.updatedAt = 5000
      chat.sessionVersion = 2
      box.chatMetas = [chatMetaFromChat(chat)]
      return true
    })

    h.reconciler.applyEvent(makeSessionPersistedEvent({ kind: 'workspace', version: 2 }))
    await flushMicrotasks()

    expect(h.syncWorkspaceChatById).toHaveBeenCalledTimes(1)
    expect(h.chat.sessionVersion).toBe(2)
    expect(h.emittedScopes).toEqual([])
  })
})
