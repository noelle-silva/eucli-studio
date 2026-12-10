import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { TestDataError } from '../engine/errors.mjs'
import { createRegistry } from '../engine/registry.mjs'
import { generate } from '../engine/runner.mjs'
import { registerBaseTopic } from '../topics/base.mjs'
import { bulkLayoutTopic } from '../topics/bulk-layout.mjs'
import { connectionTopic } from '../topics/connection.mjs'
import { customInjectTopic } from '../topics/custom-inject.mjs'
import { preferencesTopic } from '../topics/preferences.mjs'
import { assertSameTree, createTempDir, readJson } from './test-helpers.mjs'

const CONFIG_FILE = 'eucli-studio-client-config.json'
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const BASE_TIME_EPOCH_MS = Date.UTC(2026, 0, 1)
const DAY_MS = 86400000

function createRegistryWith(...topics) {
  const registry = createRegistry()
  registerBaseTopic(registry)
  for (const topic of topics) registry.registerTopic(topic)
  return registry
}

function configPath(outDir) {
  return path.join(outDir, CONFIG_FILE)
}

function readConfig(outDir) {
  return readJson(configPath(outDir))
}

function batchBaseTime(batchIndex) {
  return BASE_TIME_EPOCH_MS + batchIndex * DAY_MS
}

function makeOutDir(t, prefix) {
  return path.join(createTempDir(t, prefix), 'out')
}

test('connection：显式参数写入地址、密钥与挂起标记', (t) => {
  const outDir = makeOutDir(t, 'connection-explicit')
  const registry = createRegistryWith(connectionTopic)
  const result = generate(
    {
      outDir,
      topics: ['connection'],
      boxUrl: 'http://127.0.0.1:20000/',
      boxKey: 'demo-key',
      disconnected: true,
    },
    registry,
  )

  const config = readConfig(outDir)
  assert.equal(config.eucliBoxUrl, 'http://127.0.0.1:20000')
  assert.equal(config.eucliBoxKey, 'demo-key')
  assert.equal(config.eucliBoxDisconnected, true)
  assert.equal(config.projection.updatedAt, batchBaseTime(1))
  assert.deepEqual(result.counts.connection, { url: 1, key: 1, disconnected: 1 })
  assert.ok(result.notes.every((note) => !note.includes('占位地址')))
})

test('connection：缺省时回退确定性占位地址与密钥', (t) => {
  const outDir = makeOutDir(t, 'connection-placeholder')
  const registry = createRegistryWith(connectionTopic)
  const result = generate({ outDir, topics: ['connection'], seed: 12345 }, registry)

  const config = readConfig(outDir)
  assert.equal(config.eucliBoxUrl, 'http://127.0.0.1:19001')
  assert.equal(config.eucliBoxKey, 'td-studio-placeholder-key-12345')
  assert.equal(config.eucliBoxDisconnected, false)
  assert.ok(result.notes.some((note) => note.includes('占位地址') && note.includes('--box-url')))
})

test('connection：预设断连默认值参与挂起判定', (t) => {
  const outDir = makeOutDir(t, 'connection-preset')
  const registry = createRegistryWith(connectionTopic)
  registry.registerPreset({
    name: 'disconnected-demo',
    description: '验证预设断连默认值',
    topics: ['connection'],
    defaults: { disconnected: true },
  })

  generate({ outDir, preset: 'disconnected-demo' }, registry)
  assert.equal(readConfig(outDir).eucliBoxDisconnected, true)
})

test('connection：--append 保留既有 projection 与 clientState', (t) => {
  const outDir = makeOutDir(t, 'connection-append')
  const registry = createRegistryWith(connectionTopic, preferencesTopic)
  generate({ outDir, topics: ['preferences'], seed: 20261211 }, registry)

  const before = readConfig(outDir)
  assert.ok(Object.keys(before.projection.roleFolders).length > 0)
  assert.equal(before.clientState['tool-work-directory-prompted'], true)
  assert.ok(before.clientState.preferences)

  generate(
    {
      outDir,
      mode: 'append',
      topics: ['connection'],
      boxUrl: 'http://127.0.0.1:20001',
      boxKey: 'append-key',
    },
    registry,
  )

  const after = readConfig(outDir)
  assert.deepEqual(after.projection, before.projection)
  assert.deepEqual(after.clientState, before.clientState)
  assert.equal(after.eucliBoxUrl, 'http://127.0.0.1:20001')
  assert.equal(after.eucliBoxKey, 'append-key')
  assert.equal(after.eucliBoxDisconnected, false)
})

test('preferences：写入合法偏好、目录映射、引导标记与壁纸资产', (t) => {
  const outDir = makeOutDir(t, 'preferences-fresh')
  const registry = createRegistryWith(preferencesTopic)
  const result = generate({ outDir, topics: ['preferences'], seed: 20261211 }, registry)

  const config = readConfig(outDir)
  const preferences = config.clientState.preferences
  assert.deepEqual(Object.keys(preferences).sort(), ['settings', 'ui'])
  assert.deepEqual(config.projection.ui, preferences.ui)
  assert.deepEqual(config.projection.settings, preferences.settings)
  assert.equal(config.clientState['tool-work-directory-prompted'], true)

  assert.equal(preferences.ui.colorTheme.activePresetId, 'moss-green')
  assert.equal(preferences.ui.chatFontSize, 15)
  assert.equal(preferences.ui.sidebarLayout.a.width, 280)
  assert.equal(preferences.ui.wallpaper.presets.length, 2)
  for (const forbidden of ['providers', 'stickers']) {
    assert.equal(forbidden in preferences.settings, false)
    assert.equal(forbidden in config.projection.settings, false)
  }

  const wallpaperDir = path.join(outDir, 'wallpapers')
  const fileNames = fs.readdirSync(wallpaperDir).sort()
  assert.equal(fileNames.length, 2)
  for (const fileName of fileNames) {
    assert.match(fileName, /^[A-Za-z0-9_-]{1,64}\.png$/u)
    const buffer = fs.readFileSync(path.join(wallpaperDir, fileName))
    assert.ok(buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE), `PNG 魔数无效：${fileName}`)
  }

  const relPaths = preferences.ui.wallpaper.presets.map((preset) => preset.relPath).sort()
  assert.deepEqual(relPaths, fileNames.map((fileName) => `wallpapers/${fileName}`).sort())
  assert.equal(config.projection.updatedAt, batchBaseTime(1))
  assert.equal(config.projection.revision, batchBaseTime(1) + 1)
  assert.equal(result.counts.preferences.wallpapers, 2)
  assert.deepEqual(Object.keys(config.projection.roleFolders).length, 2)
})

test('preferences：--append 两批并存且 revision 单调递增', (t) => {
  const outDir = makeOutDir(t, 'preferences-append')
  const registry = createRegistryWith(preferencesTopic)
  generate({ outDir, topics: ['preferences'], seed: 20261211 }, registry)

  const before = readConfig(outDir)
  const firstRoleKeys = Object.keys(before.projection.roleFolders)
  assert.ok(firstRoleKeys.every((key) => key.includes('b001')))

  generate({ outDir, mode: 'append', topics: ['preferences'], seed: 20261211 }, registry)

  const after = readConfig(outDir)
  assert.ok(after.projection.revision > before.projection.revision)
  assert.equal(after.projection.updatedAt, batchBaseTime(2))
  assert.equal(Object.keys(after.projection.roleFolders).length, firstRoleKeys.length * 2)
  for (const key of firstRoleKeys) {
    assert.ok(key in after.projection.roleFolders)
  }
  assert.ok(Object.keys(after.projection.roleFolders).some((key) => key.includes('b002')))
  assert.equal(after.projection.groupOrder.length, 4)
  assert.equal(after.clientState.preferences.ui.wallpaper.presets.length, 4)
  assert.equal(fs.readdirSync(path.join(outDir, 'wallpapers')).length, 4)
})

test('bulk-layout：scale 线性放缩并准确汇报计数', (t) => {
  const workspace = createTempDir(t, 'bulk-scale')
  const outOne = path.join(workspace, 'one')
  const outTwo = path.join(workspace, 'two')
  const registry = createRegistryWith(bulkLayoutTopic)

  const one = generate({ outDir: outOne, topics: ['bulk-layout'], seed: 7, scale: 1 }, registry)
  const two = generate({ outDir: outTwo, topics: ['bulk-layout'], seed: 7, scale: 2 }, registry)

  const expectedOne = {
    roleFolders: 12,
    activeChatByRole: 12,
    groupFolders: 4,
    groupOrder: 4,
    activeChatByGroup: 4,
    providerFolders: 6,
    modelGroupFolders: 4,
  }
  assert.deepEqual(one.counts['bulk-layout'], expectedOne)
  const expectedTwo = Object.fromEntries(Object.entries(expectedOne).map(([metric, value]) => [metric, value * 2]))
  assert.deepEqual(two.counts['bulk-layout'], expectedTwo)

  const configOne = readConfig(outOne)
  const configTwo = readConfig(outTwo)
  assert.equal(Object.keys(configOne.projection.roleFolders).length, 12)
  assert.equal(Object.keys(configOne.projection.groupFolders).length, 4)
  assert.equal(configOne.projection.groupOrder.length, 4)
  assert.equal(Object.keys(configOne.projection.providerFolders).length, 6)
  assert.equal(Object.keys(configOne.projection.modelGroupFolders).length, 4)
  assert.equal(Object.keys(configTwo.projection.roleFolders).length, 24)
  assert.equal(Object.keys(configTwo.projection.groupFolders).length, 8)
  assert.equal(configTwo.projection.groupOrder.length, 8)
  assert.equal(Object.keys(configTwo.projection.providerFolders).length, 12)
  assert.equal(Object.keys(configTwo.projection.modelGroupFolders).length, 8)
  assert.equal(configTwo.projection.updatedAt, batchBaseTime(1))
})

test('bulk-layout：相同种子与规模在两个目录逐字节一致', (t) => {
  const workspace = createTempDir(t, 'bulk-bytes')
  const outA = path.join(workspace, 'a')
  const outB = path.join(workspace, 'b')
  const registry = createRegistryWith(bulkLayoutTopic)

  generate({ outDir: outA, topics: ['bulk-layout'], seed: 20261211, scale: 2 }, registry)
  generate({ outDir: outB, topics: ['bulk-layout'], seed: 20261211, scale: 2 }, registry)

  assertSameTree(outA, outB)
})

test('bulk-layout：--append 批次隔离且 revision 单调递增', (t) => {
  const outDir = makeOutDir(t, 'bulk-append')
  const registry = createRegistryWith(bulkLayoutTopic)
  generate({ outDir, topics: ['bulk-layout'], seed: 20261211, scale: 1 }, registry)

  const before = readConfig(outDir)
  const second = generate(
    { outDir, mode: 'append', topics: ['bulk-layout'], seed: 20261211, scale: 1 },
    registry,
  )
  const after = readConfig(outDir)

  assert.ok(after.projection.revision > before.projection.revision)
  assert.equal(after.projection.updatedAt, batchBaseTime(2))
  assert.equal(Object.keys(after.projection.roleFolders).length, 24)
  for (const key of Object.keys(before.projection.roleFolders)) {
    assert.ok(key in after.projection.roleFolders)
  }
  assert.ok(Object.keys(after.projection.roleFolders).some((key) => key.includes('b002')))
  assert.equal(after.projection.groupOrder.length, 8)
  assert.deepEqual(second.counts['bulk-layout'], {
    roleFolders: 12,
    activeChatByRole: 12,
    groupFolders: 4,
    groupOrder: 4,
    activeChatByGroup: 4,
    providerFolders: 6,
    modelGroupFolders: 4,
  })
})

test('custom-inject：合法规格深合并、数组覆盖并单调推进 revision', (t) => {
  const outDir = makeOutDir(t, 'custom-inject-merge')
  const registry = createRegistryWith(customInjectTopic)
  const firstSpec = {
    connection: {
      eucliBoxUrl: 'http://127.0.0.1:20000/',
      eucliBoxKey: ' demo-key ',
      eucliBoxDisconnected: false,
    },
    projection: {
      ui: { theme: 'dark' },
      roleFolders: { 'role-1': '研发组' },
    },
    clientState: {
      'tool-work-directory-prompted': true,
      demoList: [1, 2],
      demoObject: { left: 1, nested: { keep: true } },
    },
  }

  generate({ outDir, topics: ['custom-inject'], customSpecRaw: JSON.stringify(firstSpec) }, registry)

  const afterFirst = readConfig(outDir)
  assert.equal(afterFirst.eucliBoxUrl, 'http://127.0.0.1:20000')
  assert.equal(afterFirst.eucliBoxKey, 'demo-key')
  assert.deepEqual(afterFirst.projection.ui, { theme: 'dark' })
  assert.deepEqual(afterFirst.projection.roleFolders, { 'role-1': '研发组' })
  assert.equal(afterFirst.projection.revision, batchBaseTime(1) + 1)
  assert.deepEqual(afterFirst.clientState.demoList, [1, 2])
  assert.equal(afterFirst.clientState['tool-work-directory-prompted'], true)

  const firstRevision = afterFirst.projection.revision
  const secondSpec = {
    projection: { ui: { density: 'comfortable' } },
    clientState: {
      demoList: [3],
      demoObject: { right: 2, nested: { added: true } },
    },
  }
  generate(
    { outDir, mode: 'append', topics: ['custom-inject'], customSpecRaw: JSON.stringify(secondSpec) },
    registry,
  )

  const afterSecond = readConfig(outDir)
  assert.deepEqual(afterSecond.projection.ui, { theme: 'dark', density: 'comfortable' })
  assert.deepEqual(afterSecond.projection.roleFolders, { 'role-1': '研发组' })
  assert.deepEqual(afterSecond.clientState.demoList, [3])
  assert.deepEqual(afterSecond.clientState.demoObject, { left: 1, nested: { keep: true, added: true }, right: 2 })
  assert.equal(afterSecond.clientState['tool-work-directory-prompted'], true)
  assert.ok(afterSecond.projection.revision > firstRevision)
  assert.equal(afterSecond.eucliBoxUrl, 'http://127.0.0.1:20000')
})

test('custom-inject：空规格、非法 JSON 与未知顶层键均显式报错', (t) => {
  const workspace = createTempDir(t, 'custom-inject-errors')
  const registry = createRegistryWith(customInjectTopic)
  const cases = [
    { name: 'empty-raw', raw: null, pattern: /custom-inject 需要/u },
    { name: 'empty-object', raw: '{}', pattern: /规格为空/u },
    { name: 'invalid-json', raw: '{invalid', pattern: /不是合法 JSON/u },
    {
      name: 'unknown-key',
      raw: JSON.stringify({ connection: { eucliBoxUrl: 'http://127.0.0.1:20000' }, extra: {} }),
      pattern: /未知顶层键/u,
    },
  ]

  for (const item of cases) {
    const outDir = path.join(workspace, item.name)
    assert.throws(
      () => generate({ outDir, topics: ['custom-inject'], customSpecRaw: item.raw }, registry),
      (error) => error instanceof TestDataError && item.pattern.test(error.message) && error.message.includes('示例'),
      `${item.name} 未按其语义显式报错`,
    )
    assert.equal(fs.existsSync(outDir), false, `${item.name} 失败后应回滚输出目录`)
  }
})
