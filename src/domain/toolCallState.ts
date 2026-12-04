// 工具调用状态的唯一词汇表：状态文案、结果文案、色相位、状态圆观感都从这里出。
// 侧边栏预览、详情 HTML、消息块状态圆点与状态文字四处消费同一份映射，
// 新增状态只改这里一次，不必在各展示层各补一份。

export type ToolCallPhase = 'running' | 'success' | 'error' | 'pending' | 'settled'

export type ToolTone = '' | 'success' | 'danger' | 'warning' | 'async'

// toolPhaseVisual 是状态圆的观感事实：底色、符号色、无障碍说明。
// 展示层只按下标取用，不自行决定颜色。
export type ToolPhaseVisual = {
  bgcolor: string
  color: string
  label: string
  // glyph 声明用哪种符号表达这一相位；展示层据此挑选图标，不在别处重列。
  glyph: 'check' | 'cross' | 'pause' | 'dot' | 'arrow'
}

export function toolStateText(value: unknown, fallback = ''): string {
  const state = String(value || '').trim()
  if (state === 'requested') return '已请求'
  if (state === 'needs_confirmation') return '等待确认'
  if (state === 'approved') return '已同意'
  if (state === 'rejected') return '已拒绝'
  if (state === 'running') return '运行中'
  // async_pending 表示这次调用已交给后台：本轮对它已经结清，剩下的由后台跑完再回灌。
  if (state === 'async_pending') return '已转异步'
  if (state === 'completed') return '已完成'
  if (state === 'error') return '失败'
  if (state === 'denied') return '已拒绝'
  if (state === 'cancelled' || state === 'canceled') return '已取消'
  return state || fallback
}

export function toolResultStatusText(value: unknown): string {
  const status = String(value || '').trim()
  const lower = status.toLowerCase()
  if (lower === 'success' || lower === 'completed' || lower === 'ok') return '成功'
  if (lower === 'error' || lower === 'failed' || lower === 'failure') return '失败'
  if (lower === 'cancelled' || lower === 'canceled') return '已取消'
  if (lower === 'denied') return '已拒绝'
  return status
}

// 调用状态（state）的色相位：详情面板的状态胶囊用它上色。
export function toolStateTone(value: unknown): ToolTone {
  const state = String(value || '').trim()
  if (state === 'completed' || state === 'approved') return 'success'
  if (state === 'error' || state === 'failed' || state === 'denied' || state === 'rejected' || state === 'cancelled' || state === 'canceled') return 'danger'
  // 已转异步是独立一档：蓝色在全应用里只给它用，不与成功/失败/进行中任何一档混用。
  if (state === 'async_pending') return 'async'
  if (state === 'running' || state === 'needs_confirmation') return 'warning'
  return ''
}

// 返回结果（result.status）的色相位：结果一旦落地，成功失败以它为准。
export function toolResultTone(value: unknown): ToolTone {
  const status = String(value || '').trim().toLowerCase()
  if (status === 'success' || status === 'completed' || status === 'ok') return 'success'
  if (status === 'error' || status === 'failed' || status === 'failure') return 'danger'
  return ''
}

// toolCallPhase 是工具块左侧状态圆的唯一判定：
// 结果事实优先（result 存在即已定论），没有结果时才退回调用状态。
//
// 唯一的例外是已转异步：它必须排在结果判定之前。转后台的部件带的是「到点那一刻的
// 快照结果」，其 status 为 success 却不是终局——真正跑完与否由后台任务回灌决定。
// 所以这里既不能读成成功（后台可能还会失败），也不能读成进行中（调用已经交出去结清了），
// 而是一个语义中性的收尾相位 settled：状态点表达「本次调用已结束」，不上对勾也不转圈。
export function toolCallPhase(part: any): ToolCallPhase {
  const state = String(part?.state || '').trim()
  if (state === 'async_pending') return 'settled'

  const result = part?.result && typeof part.result === 'object' ? part.result : null
  const resultTone = toolResultTone(result?.status)
  if (resultTone === 'danger') return 'error'
  if (resultTone === 'success') return 'success'

  if (state === 'needs_confirmation') return 'pending'
  const stateTone = toolStateTone(state)
  if (stateTone === 'danger') return 'error'
  if (stateTone === 'success') return 'success'
  return 'running'
}

// toolPhaseTone 把一个相位折算回语气档：上色只需认语气，不必逐相位各写一份颜色。
// 这样状态胶囊与状态圆共享同一套色相位词汇，新增相位不会在某层漏上色。
export function toolPhaseTone(phase: ToolCallPhase): ToolTone {
  switch (phase) {
    case 'success':
      return 'success'
    case 'error':
      return 'danger'
    case 'pending':
      return 'warning'
    case 'settled':
      return 'async'
    default:
      return ''
  }
}

// toolPhaseText 是相位在块标题右侧的那一句结论：与状态圆同源。
export function toolPhaseText(phase: ToolCallPhase): string {
  switch (phase) {
    case 'success':
      return '成功'
    case 'error':
      return '失败'
    case 'pending':
      return '等待确认'
    case 'settled':
      return '已转异步'
    default:
      return '运行中'
  }
}

// TOOL_PHASE_VISUALS 是相位观感的唯一表：状态圆的底色、符号色与无障碍说明都从这里出。
// 颜色只引用主题变量，不写死色值；已转异步用蓝色系，与其它一档区分。
const TOOL_PHASE_VISUALS: Record<ToolCallPhase, ToolPhaseVisual> = {
  success: { bgcolor: 'var(--studio-success-bg)', color: 'var(--studio-success-text)', label: '工具调用成功', glyph: 'check' },
  error: { bgcolor: 'var(--studio-danger-bg)', color: 'var(--studio-danger-text)', label: '工具调用失败', glyph: 'cross' },
  pending: { bgcolor: 'var(--studio-warning-bg)', color: 'var(--studio-warning-text)', label: '工具调用等待确认', glyph: 'pause' },
  running: { bgcolor: 'var(--studio-divider)', color: 'var(--studio-text-secondary)', label: '工具调用进行中', glyph: 'dot' },
  settled: { bgcolor: 'var(--studio-async-bg)', color: 'var(--studio-async-text)', label: '工具调用已转异步', glyph: 'arrow' },
}

export function toolPhaseVisual(phase: ToolCallPhase): ToolPhaseVisual {
  return TOOL_PHASE_VISUALS[phase]
}

// TOOL_TONE_TEXT_COLOR 是语气档到文字色的唯一映射：块标题右侧的状态文字用它上色。
export function toolToneTextColor(tone: ToolTone): string {
  switch (tone) {
    case 'success':
      return 'var(--studio-success-text)'
    case 'danger':
      return 'var(--studio-danger-text)'
    case 'warning':
      return 'var(--studio-warning-text)'
    case 'async':
      return 'var(--studio-async-text)'
    default:
      return 'var(--studio-text-secondary)'
  }
}
