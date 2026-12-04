import { describe, expect, it } from 'vitest'
import {
  toolCallPhase,
  toolPhaseText,
  toolPhaseTone,
  toolPhaseVisual,
  toolResultStatusText,
  toolResultTone,
  toolStateText,
  toolStateTone,
  toolToneTextColor,
  type ToolCallPhase,
} from './toolCallState'

describe('工具调用状态词表', () => {
  it('调用状态与结果状态各有中文文案', () => {
    expect(toolStateText('needs_confirmation')).toBe('等待确认')
    expect(toolStateText('completed')).toBe('已完成')
    expect(toolStateText('cancelled')).toBe('已取消')
    expect(toolStateText('', '未知状态')).toBe('未知状态')
    expect(toolResultStatusText('success')).toBe('成功')
    expect(toolResultStatusText('failed')).toBe('失败')
    expect(toolResultStatusText('cancelled')).toBe('已取消')
    expect(toolResultStatusText('denied')).toBe('已拒绝')
    expect(toolResultStatusText('weird')).toBe('weird')
  })

  // 转后台的部件有自己的一句中文：它没被并进「运行中」，用户在卡片上要能看出
  // 这次调用已经交出去了。
  it('已转异步的调用有自己的文案', () => {
    expect(toolStateText('async_pending')).toBe('已转异步')
  })

  it('色相位按失败、成功、等待确认、运行中归类', () => {
    expect(toolStateTone('error')).toBe('danger')
    expect(toolStateTone('completed')).toBe('success')
    expect(toolStateTone('needs_confirmation')).toBe('warning')
    expect(toolStateTone('requested')).toBe('')
    expect(toolResultTone('success')).toBe('success')
    expect(toolResultTone('failure')).toBe('danger')
  })

  // 已转异步是专属蓝，独立一档：不能与运行中/等待确认/成功/失败任何一档混用。
  it('已转异步独占 async 语气档', () => {
    const tone = toolStateTone('async_pending')
    expect(tone).toBe('async')
    expect(tone).not.toBe(toolStateTone('running'))
    expect(tone).not.toBe(toolStateTone('needs_confirmation'))
    expect(tone).not.toBe(toolStateTone('completed'))
    expect(tone).not.toBe(toolStateTone('error'))
  })

  // 蓝色只给这一个状态：其余状态的语气档不得落到 async 上。
  it('async 语气档不被任何其它调用状态命中', () => {
    const others = ['requested', 'needs_confirmation', 'approved', 'rejected', 'running', 'completed', 'error', 'denied', 'cancelled', 'canceled', '']
    for (const state of others) {
      expect(toolStateTone(state), state || '(空状态)').not.toBe('async')
    }
  })
})

describe('工具调用状态圆相位', () => {
  it('没有结果时由调用状态决定', () => {
    expect(toolCallPhase({ state: 'running' })).toBe('running')
    expect(toolCallPhase({ state: 'requested' })).toBe('running')
    expect(toolCallPhase({ state: 'needs_confirmation' })).toBe('pending')
    expect(toolCallPhase({ state: 'completed' })).toBe('success')
    expect(toolCallPhase({ state: 'error' })).toBe('error')
    expect(toolCallPhase({ state: 'cancelled' })).toBe('error')
  })

  it('结果存在时结果事实优先', () => {
    expect(toolCallPhase({ state: 'running', result: { status: 'success' } })).toBe('success')
    expect(toolCallPhase({ state: 'completed', result: { status: 'failed' } })).toBe('error')
    expect(toolCallPhase({ state: 'needs_confirmation', result: { status: 'success' } })).toBe('success')
  })

  it('结果状态无法识别时退回调用状态', () => {
    expect(toolCallPhase({ state: 'completed', result: { status: 'odd' } })).toBe('success')
    expect(toolCallPhase({ state: 'needs_confirmation', result: { status: 'odd' } })).toBe('pending')
    expect(toolCallPhase({ state: 'running', result: { status: 'odd' } })).toBe('running')
  })

  // 转后台的部件带的是「到点那一刻的快照」，它的 result.status 是 success 却不是终局；
  // 状态点表达「本次调用已结束」，既不能被这份快照读成成功、也不能读成失败。
  it('已转异步的调用是已结束相位，不读成成功也不读成进行中', () => {
    const phase = toolCallPhase({ state: 'async_pending' })
    expect(phase).toBe('settled')
    expect(phase).not.toBe('success')
    expect(phase).not.toBe('running')
    expect(phase).not.toBe('error')
    expect(toolCallPhase({ state: 'async_pending', result: { status: 'success' } })).toBe('settled')
    expect(toolCallPhase({ state: 'async_pending', result: { status: 'failed' } })).toBe('settled')
  })
})

describe('工具相位到语气与文案的折算', () => {
  // 上色只认语气：状态胶囊与状态圆共享同一套折算，新相位不会漏上色。
  it('每个相位都折算出一个语气，且已转异步折到 async', () => {
    const phases: ToolCallPhase[] = ['running', 'success', 'error', 'pending', 'settled']
    for (const phase of phases) {
      expect(typeof toolPhaseTone(phase), phase).toBe('string')
    }
    expect(toolPhaseTone('settled')).toBe('async')
    expect(toolPhaseTone('running')).toBe('')
    expect(toolPhaseTone('success')).toBe('success')
    expect(toolPhaseTone('error')).toBe('danger')
    expect(toolPhaseTone('pending')).toBe('warning')
  })

  it('已转异步在块标题上写「已转异步」', () => {
    expect(toolPhaseText('settled')).toBe('已转异步')
    expect(toolPhaseText('running')).toBe('运行中')
    expect(toolPhaseText('success')).toBe('成功')
    expect(toolPhaseText('error')).toBe('失败')
    expect(toolPhaseText('pending')).toBe('等待确认')
  })

  // 专属蓝：蓝色只出现在 async 语气上，其它语气一律用各自既有色。
  it('async 语气独占蓝色文字色', () => {
    const asyncColor = toolToneTextColor('async')
    expect(asyncColor).toContain('--studio-async')
    for (const tone of ['success', 'danger', 'warning', ''] as const) {
      expect(toolToneTextColor(tone), tone || '(空)').not.toBe(asyncColor)
    }
  })

  it('每个相位都有状态圆观感，已转异步用蓝色系', () => {
    const phases: ToolCallPhase[] = ['running', 'success', 'error', 'pending', 'settled']
    for (const phase of phases) {
      const visual = toolPhaseVisual(phase)
      expect(visual.bgcolor, phase).not.toBe('')
      expect(visual.color, phase).not.toBe('')
      expect(visual.label, phase).not.toBe('')
    }
    expect(toolPhaseVisual('settled').color).toContain('--studio-async')
    expect(toolPhaseVisual('settled').label).toBe('工具调用已转异步')
  })
})
