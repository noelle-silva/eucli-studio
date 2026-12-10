import test from 'node:test'
import assert from 'node:assert/strict'
import '../topics/base.mjs'
import '../topics/bulk-layout.mjs'
import '../topics/connection.mjs'
import '../topics/corrupt-and-legacy.mjs'
import '../topics/custom-inject.mjs'
import '../topics/preferences.mjs'
import '../presets.mjs'
import { defaultRegistry } from '../engine/registry.mjs'

const EXPECTED_PRESET_NAMES = [
  'connected-ready',
  'disconnected',
  'fresh-onboarding',
  'stress-layout',
]

const EXPECTED_TOPIC_NAMES = [
  'base',
  'bulk-layout',
  'connection',
  'corrupt-and-legacy',
  'custom-inject',
  'preferences',
]

function presetByName(name) {
  const preset = defaultRegistry.listPresets().find((item) => item.name === name)
  assert.ok(preset, `缺少预设：${name}`)
  return preset
}

test('默认注册表挂载 4 套自由叠层封装与 6 颗主题原子', () => {
  assert.deepEqual(
    defaultRegistry.listPresets().map((preset) => preset.name),
    EXPECTED_PRESET_NAMES,
  )
  assert.deepEqual(
    defaultRegistry.listTopics().map((topic) => topic.name),
    EXPECTED_TOPIC_NAMES,
  )
})

test('四套封装的 topics 与 defaults 完全符合约定', () => {
  assert.deepEqual(presetByName('fresh-onboarding').topics, [])
  assert.equal(presetByName('fresh-onboarding').defaults, null)

  assert.deepEqual(presetByName('connected-ready').topics, ['connection', 'preferences'])
  assert.equal(presetByName('connected-ready').defaults, null)

  assert.deepEqual(presetByName('disconnected').topics, ['connection', 'preferences'])
  assert.deepEqual(presetByName('disconnected').defaults, { disconnected: true })

  assert.deepEqual(presetByName('stress-layout').topics, ['connection', 'preferences', 'bulk-layout'])
  assert.equal(presetByName('stress-layout').defaults, null)
})

test('preset 解析始终前置 base，断连封装透传 defaults', () => {
  const plans = {
    'fresh-onboarding': ['base'],
    'connected-ready': ['base', 'connection', 'preferences'],
    disconnected: ['base', 'connection', 'preferences'],
    'stress-layout': ['base', 'connection', 'preferences', 'bulk-layout'],
  }

  for (const [presetName, expectedTopics] of Object.entries(plans)) {
    const plan = defaultRegistry.resolvePlan({ preset: presetName })
    assert.equal(plan.preset.name, presetName)
    assert.deepEqual(plan.topicNames, expectedTopics, `预设 ${presetName} 的主题展开不符合约定`)
  }

  assert.deepEqual(
    defaultRegistry.resolvePlan({ preset: 'disconnected' }).preset.defaults,
    { disconnected: true },
  )
})

test('封装与显式 topics 叠加时先预设后显式并整体去重', () => {
  const plan = defaultRegistry.resolvePlan({
    preset: 'connected-ready',
    topics: ['connection', 'custom-inject', 'base', 'custom-inject'],
  })

  assert.deepEqual(plan.topicNames, ['base', 'connection', 'preferences', 'custom-inject'])
  assert.equal(plan.topics.filter((topic) => topic.name === 'base').length, 1)
  assert.equal(plan.topics.filter((topic) => topic.name === 'custom-inject').length, 1)
})
