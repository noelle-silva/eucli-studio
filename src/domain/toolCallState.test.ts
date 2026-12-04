import { describe, expect, it } from 'vitest'
import { toolCallPhase, toolResultStatusText, toolResultTone, toolStateText, toolStateTone } from './toolCallState'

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
  // 这次调用换了执行位置，而不是以为它还堵在原来的位置。
  it('已转后台的调用有自己的文案', () => {
    expect(toolStateText('async_pending')).toBe('已转后台')
  })

  it('色相位按失败、成功、等待确认、运行中归类', () => {
    expect(toolStateTone('error')).toBe('danger')
    expect(toolStateTone('completed')).toBe('success')
    expect(toolStateTone('needs_confirmation')).toBe('warning')
    expect(toolStateTone('requested')).toBe('')
    expect(toolResultTone('success')).toBe('success')
    expect(toolResultTone('failure')).toBe('danger')
  })

  // 语气与「运行中」同档：转后台不等于结束。
  it('已转后台的语气与运行中同档', () => {
    expect(toolStateTone('async_pending')).toBe('warning')
    expect(toolStateTone('async_pending')).toBe(toolStateTone('running'))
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
  // 状态点必须保持进行中，不能被这份快照读成成功、也不能读成失败。
  it('已转后台的调用保持进行中，不被快照结果改判', () => {
    expect(toolCallPhase({ state: 'async_pending' })).toBe('running')
    expect(toolCallPhase({ state: 'async_pending', result: { status: 'success' } })).toBe('running')
    expect(toolCallPhase({ state: 'async_pending', result: { status: 'failed' } })).toBe('running')
  })
})
