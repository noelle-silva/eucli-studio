import * as React from 'react'
import { Box, CircularProgress, Collapse, Paper, Stack, Typography } from '@mui/material'
import ExpandLessIcon from '@mui/icons-material/ExpandLess'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import { isAssistantGenerating } from '../../domain/assistantRunState'
import type { MessageBatchGroup } from '../../domain/messageBatchMount'
import { messageOffscreenContentKey } from '../../domain/messageOffscreen'
import type { MessageMutationOperation } from '../../domain/messageMutationConflicts'
import type { ReasoningDisplayMode } from '../../domain/reasoningDisplay'
import { workProcessExpandedByMode, type WorkProcessDisplayMode } from '../../domain/workProcessDisplay'
import { findToolProcessRanges } from '../../domain/toolProcessDivider'
import type { MessageOffscreenHandle } from '../hooks/useMessageOffscreen'
import { buildChatListIndex } from './ChatListIndex'
import { MessageRow, type MessageRowActions, type MessageRowUiPolicy } from './MessageRow'
import { MessageOffscreenSlot } from './MessageOffscreenSlot'
import { CustomScrollArea } from './CustomScrollArea'
import { useRenderProbe } from '../../diagnostics/renderProbe'

type MessageRole = 'user' | 'assistant'

const STAGING_MESSAGE_BATCH_SX = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  height: 0,
  overflow: 'hidden',
  visibility: 'hidden',
  pointerEvents: 'none',
} as const

type ChatMessageListProps = {
  controller: any
  messageBatchGroups?: MessageBatchGroup[]
  messageOffscreen?: MessageOffscreenHandle | null
  messages: any[]
  roles: any[]
  activeRole: any
  activeTargetKind: 'role' | 'group' | 'workspace'
  activeVisibleRunCards: any[]
  prevAiMidByAssistantId: Map<string, string>
  assistantSiblingsByPrevAiMid: Map<string, any[]>
  chatAllMessagesRaw: any[]
  expandedToolMsgIds: Set<string>
  expandedUserMsgIds: Set<string>
  editingMsg: { mid: string; text: string }
  loading: boolean
  uiBusy: boolean
  userMessageCollapseEnabled: boolean
  userMessageCollapseLines: number
  reasoningDisplayMode: ReasoningDisplayMode
  reasoningRenderEnabled: boolean
  // 运行中消息的工具部件签名：仅驱动工作过程分组重算，不放进 uiPolicy，避免惊动历史 MessageRow。
  liveToolProcessSignature?: string
  // 工作过程缩略显示：开关决定是否渲染统计块，档位决定默认展开状态。
  workProcessDisplayEnabled: boolean
  workProcessDisplayMode: WorkProcessDisplayMode
  // 展开内容内部滚动：开启后按高度上限滚动，不把整页撑长；宽度按百分比收窄。
  workProcessInnerScrollEnabled: boolean
  workProcessInnerScrollHeight: number
  workProcessInnerScrollWidth: number
  // 到边界后是否把余下的滚动交给外层消息区（默认关闭，边界即停）。
  workProcessInnerScrollChainingEnabled: boolean
  stickersEnabled: boolean
  stickerMap: any
  renderSafetyPolicyKey: string
  chatRootRef: React.RefObject<HTMLDivElement | null>
  // 消息级缓存代际：同一会话共享一代，切会话即整代降级。
  cacheScope?: string
  formatModelRefText: (modelRef: any) => string
  messageMutationBlocked: (mid: any, operation?: MessageMutationOperation) => boolean
  onMessageContextMenu: (e: React.MouseEvent, mid: string, role: MessageRole) => void
  onToggleToolMessage: (mid: string) => void
  onToggleUserMessage: (mid: string) => void
  onEditTextChange: (text: string) => void
  onCancelEditMessage: () => void
  onSaveEditMessage: () => void | Promise<void>
  onStartEditMessage: (mid: string, text: string) => void
  onCopyMessageText: (text: unknown) => void
  onSwitchBranchSibling: (mid: string, direction: -1 | 1, nextMid: string) => void
  onRegenerate: (mid: string, role: MessageRole) => void
  onDeleteMessage: (mid: string, role: MessageRole) => void
}

function messageId(message: any) {
  return String(message?.id || '').trim()
}

// 没有分支兄弟时复用同一个空数组：行级 memo 只比引用，不能每次新建。
const EMPTY_SIBLINGS: any[] = []

// 消息区是整页最重的显示承载区。它只接收真实消息材料和消息内操作，
// 顶栏按钮、弹层开关、搜索输入等轻交互不能让这里重新构造每条消息。
//
// 性能契约（行级）：
//   - runCard / branchSiblings / branchIndex / nextAssistantMid 都在列表层一次性预建，行内 O(1) 读取；
//   - uiPolicy 与 actions 是单例对象，行级 memo 只比引用与布尔，不做深比较；
//   - 因此「切到已缓存会话」时已上屏行的 MessageRow 渲染次数为 0。
export const ChatMessageList = React.memo(function ChatMessageList(props: ChatMessageListProps) {
  useRenderProbe('messageList')

  const {
    controller,
    messageBatchGroups = [],
    messageOffscreen = null,
    messages,
    roles,
    activeRole,
    activeTargetKind,
    activeVisibleRunCards,
    prevAiMidByAssistantId,
    assistantSiblingsByPrevAiMid,
    chatAllMessagesRaw,
    expandedToolMsgIds,
    expandedUserMsgIds,
    editingMsg,
    loading,
    uiBusy,
    userMessageCollapseEnabled,
    userMessageCollapseLines,
    reasoningDisplayMode,
    reasoningRenderEnabled,
    liveToolProcessSignature = '',
    workProcessDisplayEnabled,
    workProcessDisplayMode,
    workProcessInnerScrollEnabled,
    workProcessInnerScrollHeight,
    workProcessInnerScrollWidth,
    workProcessInnerScrollChainingEnabled,
    stickersEnabled,
    stickerMap,
    renderSafetyPolicyKey,
    chatRootRef,
    cacheScope,
    formatModelRefText,
    messageMutationBlocked,
    onMessageContextMenu,
    onToggleToolMessage,
    onToggleUserMessage,
    onEditTextChange,
    onCancelEditMessage,
    onSaveEditMessage,
    onStartEditMessage,
    onCopyMessageText,
    onSwitchBranchSibling,
    onRegenerate,
    onDeleteMessage,
  } = props

  const uiPolicy = React.useMemo<MessageRowUiPolicy>(
    () => ({
      activeTargetKind,
      roles,
      activeRole,
      loading,
      uiBusy,
      userMessageCollapseEnabled,
      userMessageCollapseLines,
      reasoningDisplayMode,
      reasoningRenderEnabled,
      stickersEnabled,
      stickerMap,
      renderSafetyPolicyKey,
      formatModelRefText,
    }),
    [
      activeTargetKind,
      roles,
      activeRole,
      loading,
      uiBusy,
      userMessageCollapseEnabled,
      userMessageCollapseLines,
      reasoningDisplayMode,
      reasoningRenderEnabled,
      stickersEnabled,
      stickerMap,
      renderSafetyPolicyKey,
      formatModelRefText,
    ],
  )

  // actions 单例：handler 全部来自 useEvent（身份稳定），所以这个对象在 controller 生命周期内不变。
  const actions = React.useMemo<MessageRowActions>(
    () => ({
      messageMutationBlocked,
      onMessageContextMenu,
      onToggleToolMessage,
      onToggleUserMessage,
      onEditTextChange,
      onCancelEditMessage,
      onSaveEditMessage,
      onStartEditMessage,
      onCopyMessageText,
      onSwitchBranchSibling,
      onRegenerate,
      onDeleteMessage,
    }),
    [
      messageMutationBlocked,
      onMessageContextMenu,
      onToggleToolMessage,
      onToggleUserMessage,
      onEditTextChange,
      onCancelEditMessage,
      onSaveEditMessage,
      onStartEditMessage,
      onCopyMessageText,
      onSwitchBranchSibling,
      onRegenerate,
      onDeleteMessage,
    ],
  )

  // 预建索引：run 卡、分支兄弟与位置、用户消息的「下一条 AI」。
  // 全部 O(n) 一次，替代原先每行 findIndex / 线性扫卡的 O(n²)。
  const index = React.useMemo(
    () => buildChatListIndex({
      messages,
      chatAllMessagesRaw,
      activeVisibleRunCards,
      prevAiMidByAssistantId,
      assistantSiblingsByPrevAiMid,
    }),
    [messages, chatAllMessagesRaw, activeVisibleRunCards, prevAiMidByAssistantId, assistantSiblingsByPrevAiMid],
  )

  const renderRow = React.useCallback(
    (m: any) => {
      const mid = messageId(m)
      const body = (
        <MessageRow
          key={mid || undefined}
          controller={controller}
          mid={mid}
          message={m}
          runCard={index.runCardByMid.get(mid) || null}
          branchSiblings={index.branchSiblingsByMid.get(mid) || EMPTY_SIBLINGS}
          branchIndex={index.branchIndexByMid.get(mid) ?? -1}
          nextAssistantMid={index.nextAssistantMidByUserMid.get(mid) || ''}
          isUserExpanded={!!mid && expandedUserMsgIds.has(mid)}
          isToolExpanded={!!mid && expandedToolMsgIds.has(mid)}
          isEditing={!!mid && editingMsg.mid === mid}
          editingText={editingMsg.mid === mid ? editingMsg.text : ''}
          uiPolicy={uiPolicy}
          actions={actions}
          chatRootRef={chatRootRef}
          cacheScope={String(cacheScope || '')}
        />
      )
      if (!messageOffscreen || !mid) return body
      const card = index.runCardByMid.get(mid) || null
      const pinned = !!m?.displayOnlyPendingRunTail || (!!card && isAssistantGenerating(m))
      const contentKey = messageOffscreenContentKey(m, {
        editing: editingMsg.mid === mid,
        editingLength: editingMsg.mid === mid ? editingMsg.text.length : 0,
        userExpanded: expandedUserMsgIds.has(mid),
        toolExpanded: expandedToolMsgIds.has(mid),
      })
      return (
        <MessageOffscreenSlot
          key={mid}
          controller={messageOffscreen}
          mid={mid}
          pinned={pinned}
          contentKey={contentKey}
          message={m}
        >
          {body}
        </MessageOffscreenSlot>
      )
    },
    [
      controller,
      index,
      expandedUserMsgIds,
      expandedToolMsgIds,
      editingMsg,
      uiPolicy,
      actions,
      chatRootRef,
      cacheScope,
      messageOffscreen,
    ],
  )

  // 每一段工具过程渲染成一块：上下两根绿线之间铺主题色半透明底板。
  // 消息仍然由 renderRow 原样产出，只是被放在这层底板里。
  // 每一段工具过程可手动收起：展开时铺主题色底板，收起时只剩一条统计。
  // 用户手动点过的那一段：值即展开状态；没有记录时按档位与运行态决定。
  const [manualExpanded, setManualExpanded] = React.useState<Map<string, boolean>>(() => new Map())
  const toggleToolProcess = React.useCallback((key: string, expanded: boolean) => {
    setManualExpanded((current) => {
      const next = new Map(current)
      next.set(key, !expanded)
      return next
    })
  }, [])
  React.useEffect(() => setManualExpanded(new Map()), [cacheScope])

  // 已揭示的历史批次与尾部可见区处在同一条时间线上：分批上屏只决定「谁先可交互」，
  // 不该成为工作过程区间的语义边界——否则更早的一批工具过程永远落不进任何区间。
  // staging 批次仍是独立的屏外暂存容器，不参与区间识别。
  const revealedFlow = React.useMemo(() => {
    const flow: any[] = []
    for (const batch of messageBatchGroups) {
      if (!batch.revealed) continue
      for (const message of batch.messages) flow.push(message)
    }
    for (const message of messages) flow.push(message)
    return flow
  }, [messageBatchGroups, messages])

  const stagingBatches = React.useMemo(
    () => messageBatchGroups.filter((batch) => !batch.revealed),
    [messageBatchGroups],
  )

  // 记录本会话内曾以「生成中」状态上屏的助手消息：即使这轮先只输出思维链、稍后才出现首个工具调用，
  // 它也始终留在同一枚 ToolProcessSlot 纤维位置里，工具调用到达或运行收尾都不会卸载重建 MessageRow / DOM。
  const slotCacheScopeRef = React.useRef(String(cacheScope || ''))
  const liveWrappedIdsRef = React.useRef<Set<string>>(new Set())
  if (slotCacheScopeRef.current !== String(cacheScope || '')) {
    slotCacheScopeRef.current = String(cacheScope || '')
    liveWrappedIdsRef.current = new Set()
  }

  const messageRows = React.useMemo(() => {
    const rows: React.ReactNode[] = []
    // 关闭缩略显示时逐消息输出，不产生统计块。
    if (!workProcessDisplayEnabled) {
      for (const message of revealedFlow) rows.push(renderRow(message))
      return rows
    }
    const pushStandalone = (message: any) => {
      const mid = messageId(message)
      if (mid && message?.role === 'assistant' && !message?.displayOnlyPendingRunTail) {
        if (isAssistantGenerating(message)) liveWrappedIdsRef.current.add(mid)
        if (liveWrappedIdsRef.current.has(mid)) {
          const key = `tool-process:${mid}`
          rows.push(
            <ToolProcessSlot
              key={key}
              rangeKey={key}
              activeProcess={false}
              rounds={0}
              toolCalls={0}
              pendingConfirmations={0}
              expanded
              active={false}
              innerScrollEnabled={workProcessInnerScrollEnabled}
              innerScrollHeight={workProcessInnerScrollHeight}
              innerScrollWidth={workProcessInnerScrollWidth}
              innerScrollChainingEnabled={workProcessInnerScrollChainingEnabled}
              onToggle={toggleToolProcess}
              messages={[message]}
              renderRow={renderRow}
            />,
          )
          return
        }
      }
      rows.push(renderRow(message))
    }

    let cursor = 0
    for (const range of findToolProcessRanges(revealedFlow, { isLive: isAssistantGenerating })) {
      for (let index = cursor; index < range.start; index++) pushStandalone(revealedFlow[index])
      const startMid = messageId(revealedFlow[range.start])
      const key = `tool-process:${startMid || range.start}`
      const slice = revealedFlow.slice(range.start, range.end + 1)
      // 「输出中」的判定：这一段里还有消息在生成。
      const active = slice.some((message) => isAssistantGenerating(message))
      const manual = manualExpanded.get(key)
      const expanded = manual === undefined ? workProcessExpandedByMode(workProcessDisplayMode, active) : manual
      rows.push(
        <ToolProcessSlot
          key={key}
          rangeKey={key}
          activeProcess
          rounds={range.rounds}
          toolCalls={range.toolCalls}
          pendingConfirmations={range.pendingConfirmations}
          expanded={expanded}
          active={active}
          innerScrollEnabled={workProcessInnerScrollEnabled}
          innerScrollHeight={workProcessInnerScrollHeight}
          innerScrollWidth={workProcessInnerScrollWidth}
          innerScrollChainingEnabled={workProcessInnerScrollChainingEnabled}
          onToggle={toggleToolProcess}
          messages={slice}
          renderRow={renderRow}
        />,
      )
      cursor = range.end + 1
    }
    for (let index = cursor; index < revealedFlow.length; index++) pushStandalone(revealedFlow[index])
    return rows
  }, [revealedFlow, renderRow, manualExpanded, toggleToolProcess, liveToolProcessSignature, workProcessDisplayEnabled, workProcessDisplayMode, workProcessInnerScrollEnabled, workProcessInnerScrollHeight, workProcessInnerScrollWidth, workProcessInnerScrollChainingEnabled])

  return (
    <Stack spacing={1.25} useFlexGap sx={{ position: 'relative' }}>
      {stagingBatches.map((batch) => (
        <Box key={batch.key} data-fw-message-batch="staging" aria-hidden sx={STAGING_MESSAGE_BATCH_SX}>
          <Stack spacing={1.25} useFlexGap>{batch.messages.map(renderRow)}</Stack>
        </Box>
      ))}
      {messageRows}
    </Stack>
  )
})

const TOOL_PROCESS_INNER_STACK_SX = { pt: 1.25 } as const

type ToolProcessSlotProps = {
  rangeKey: string
  activeProcess: boolean
  rounds: number
  toolCalls: number
  pendingConfirmations: number
  expanded: boolean
  active: boolean
  innerScrollEnabled: boolean
  innerScrollHeight: number
  innerScrollWidth: number
  innerScrollChainingEnabled: boolean
  onToggle: (key: string, expanded: boolean) => void
  messages: any[]
  renderRow: (message: any) => React.ReactNode
}

function sameMessageSlice(prev: any[], next: any[]) {
  if (prev.length !== next.length) return false
  for (let i = 0; i < prev.length; i += 1) {
    if (prev[i] !== next[i]) return false
  }
  return true
}

// 工作过程槽位：
// 1. 历史已收起区间在尾部追加消息或流式推进时完全跳过重渲染（React.memo）；
// 2. 生成中的助手消息从首帧开始位于同一组件路径下（activeProcess=false 为透明透传），
//    首个工具调用落入时原地激活边框、统计条与内滚动，绝不卸载重建 MessageRow 与思维链 DOM。
const ToolProcessSlot = React.memo(
  function ToolProcessSlot(props: ToolProcessSlotProps) {
    const {
      rangeKey,
      activeProcess,
      rounds,
      toolCalls,
      pendingConfirmations,
      expanded,
      active,
      innerScrollEnabled,
      innerScrollHeight,
      innerScrollWidth,
      innerScrollChainingEnabled,
      onToggle,
      messages,
      renderRow,
    } = props

    const handleToggle = React.useCallback(() => onToggle(rangeKey, expanded), [onToggle, rangeKey, expanded])
    const outerSx = React.useMemo(
      () =>
        activeProcess
          ? {
              borderRadius: 3,
              overflow: 'hidden',
              bgcolor: 'color-mix(in srgb, var(--studio-primary) 10%, transparent)',
              boxShadow: 'var(--studio-shadow-soft)',
              // 开内部滚动时整块按设置收窄并居中（上下限见 domain/workProcessDisplay）。
              ...(innerScrollEnabled ? { width: `${innerScrollWidth}%`, mx: 'auto' } : null),
            }
          : { minWidth: 0 },
      [activeProcess, innerScrollEnabled, innerScrollWidth],
    )
    const hostSx = React.useMemo(() => ({ maxHeight: innerScrollHeight }), [innerScrollHeight])
    const scrollSx = React.useMemo(
      () => ({
        maxHeight: innerScrollHeight,
        pr: 1,
        overscrollBehavior: innerScrollChainingEnabled ? 'auto' : 'contain',
      }),
      [innerScrollHeight, innerScrollChainingEnabled],
    )
    const rangeSummary = React.useMemo(
      () => ({ rounds, toolCalls, pendingConfirmations }),
      [rounds, toolCalls, pendingConfirmations],
    )
    const useInnerScroll = activeProcess && innerScrollEnabled

    return (
      <Box sx={outerSx}>
        {activeProcess ? toolProcessBar('start', rangeSummary, expanded, active, handleToggle) : null}
        <Collapse in={activeProcess ? expanded : true} timeout={activeProcess ? 180 : 0} unmountOnExit={activeProcess}>
          <Box>
            {/* 到边界后的位移交给谁由设置里的「滚到边界继续传递」决定：
                关闭时就地停住（contain），开启则走浏览器原生滚动链交给外层消息区。
                贴底时跟着新输出继续贴住，用户上滚即让位并在右下角浮出回底按钮。 */}
            <CustomScrollArea
              axis="y"
              scrollEnabled={useInnerScroll}
              stickToBottom={useInnerScroll}
              backToBottom={useInnerScroll}
              hostSx={hostSx}
              scrollSx={scrollSx}
            >
              <Stack spacing={1.25} sx={activeProcess ? TOOL_PROCESS_INNER_STACK_SX : undefined}>
                {messages.map(renderRow)}
              </Stack>
            </CustomScrollArea>
            {activeProcess ? toolProcessBar('end', rangeSummary, expanded, active, handleToggle) : null}
          </Box>
        </Collapse>
      </Box>
    )
  },
  (prev, next) => {
    if (
      prev.rangeKey !== next.rangeKey ||
      prev.activeProcess !== next.activeProcess ||
      prev.rounds !== next.rounds ||
      prev.toolCalls !== next.toolCalls ||
      prev.pendingConfirmations !== next.pendingConfirmations ||
      prev.expanded !== next.expanded ||
      prev.active !== next.active ||
      prev.innerScrollEnabled !== next.innerScrollEnabled ||
      prev.innerScrollHeight !== next.innerScrollHeight ||
      prev.innerScrollWidth !== next.innerScrollWidth ||
      prev.innerScrollChainingEnabled !== next.innerScrollChainingEnabled ||
      prev.onToggle !== next.onToggle
    ) {
      return false
    }
    // 已收起的历史工作过程不渲染子行：无需受尾部新消息导致的 renderRow 身份变化影响。
    if (prev.activeProcess && !prev.expanded) return true
    return prev.renderRow === next.renderRow && sameMessageSlice(prev.messages, next.messages)
  },
)

// 工具过程的上界 / 下界：沿用工具调用卡片的纸面、标题层级与展开图标。
// 上下两条同构，箭头只反映当前是展开还是收起。
function toolProcessBar(
  edge: 'start' | 'end',
  range: { rounds: number; toolCalls: number; pendingConfirmations: number },
  expanded: boolean,
  active: boolean,
  onToggle: () => void,
) {
  const pending = range.pendingConfirmations > 0
  return (
    <Paper
      elevation={0}
      data-tool-process-divider={edge}
      role="button"
      tabIndex={0}
      onClick={onToggle}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onToggle()
        }
      }}
      sx={{
        background: 'var(--studio-paper)',
        boxShadow: 'var(--studio-shadow-soft)',
        cursor: 'pointer',
        userSelect: 'none',
      }}
    >
      <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1.25, py: 1, minWidth: 0 }}>
        <Box
          aria-hidden
          sx={{
            width: 20,
            height: 20,
            flexShrink: 0,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: pending
              ? 'var(--studio-warning-bg)'
              : active
                ? 'var(--studio-divider)'
                : 'var(--studio-success-bg)',
            color: pending
              ? 'var(--studio-warning-text)'
              : active
                ? 'var(--studio-text-secondary)'
                : 'var(--studio-success-text)',
          }}
        >
          {active && !pending ? (
            <CircularProgress size={13} thickness={5} sx={{ color: 'currentColor' }} />
          ) : (
            <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: 'currentColor' }} />
          )}
        </Box>
        <Stack spacing={0.15} sx={{ minWidth: 0 }}>
          <Typography variant="body2" noWrap sx={{ fontWeight: 950, color: 'var(--studio-text-primary)' }}>
            工作过程
          </Typography>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
            <Typography
              variant="caption"
              noWrap
              sx={{ color: 'var(--studio-text-secondary)', fontVariantNumeric: 'tabular-nums' }}
            >
              {range.rounds} 轮 · {range.toolCalls} 次工具调用
            </Typography>
            {pending ? (
              <Typography
                variant="caption"
                noWrap
                sx={{ color: 'var(--studio-warning-text)', fontWeight: 800, flexShrink: 0 }}
              >
                {range.pendingConfirmations} 个工具需要确认
              </Typography>
            ) : null}
          </Stack>
        </Stack>
        <Box sx={{ flex: 1 }} />
        {expanded ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
      </Stack>
    </Paper>
  )
}
