import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  assertConnectionConfigPayload,
  assertHealthPayload,
  assertPngWallpapers,
  assertPreferencesPayload,
  isPngBuffer,
  parseJsonOutput,
} from './run.mjs'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const EXPECTED_URL = 'http://127.0.0.1:29999'
const EXPECTED_KEY = 'td-e2e-verify-key'

function createTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eucli-verify-testdata-unit-'))
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

function validConfig(overrides = {}) {
  return {
    eucliBoxUrl: EXPECTED_URL,
    eucliBoxKey: EXPECTED_KEY,
    projection: {
      revision: 2,
      roleFolders: { 'role-b001-01': '研发组-b001' },
    },
    ...overrides,
  }
}

test('parseJsonOutput 解析单行与多行 JSON，空输出与坏 JSON 显式报错', () => {
  assert.deepEqual(parseJsonOutput('{"ok":true}\n', '单行输出'), { ok: true })
  assert.deepEqual(parseJsonOutput('{\n  "ok": true\n}\n', '多行输出'), { ok: true })

  assert.throws(() => parseJsonOutput('', '空输出'), /为空/u)
  assert.throws(() => parseJsonOutput('not-json', '坏输出'), /不是合法 JSON/u)
})

test('assertHealthPayload 校验 status 与 configured', () => {
  assert.deepEqual(
    assertHealthPayload({ status: 'ok', configured: true, features: ['a', 'b'] }),
    { status: 'ok', configured: true, featureCount: 2 },
  )
  assert.throws(() => assertHealthPayload({ status: 'ok', configured: false }), /configured 应为 true/u)
  assert.throws(() => assertHealthPayload({ status: 'bad', configured: true }), /status 应为 ok/u)
  assert.throws(() => assertHealthPayload(null), /不是对象/u)
})

test('assertConnectionConfigPayload 校验连接字段、revision 与 roleFolders', () => {
  // Go 侧对 eucliBoxDisconnected 使用 omitempty：false 时字段缺失即等价于 false。
  const result = assertConnectionConfigPayload(validConfig(), EXPECTED_URL, EXPECTED_KEY)
  assert.deepEqual(result, {
    eucliBoxUrl: EXPECTED_URL,
    revision: 2,
    roleFolderCount: 1,
    eucliBoxDisconnected: false,
  })

  assert.throws(
    () => assertConnectionConfigPayload(validConfig({ eucliBoxUrl: 'http://127.0.0.1:1' }), EXPECTED_URL, EXPECTED_KEY),
    /eucliBoxUrl 应为/u,
  )
  assert.throws(
    () => assertConnectionConfigPayload(validConfig({ eucliBoxDisconnected: true }), EXPECTED_URL, EXPECTED_KEY),
    /eucliBoxDisconnected 应为 false/u,
  )
  assert.throws(
    () => assertConnectionConfigPayload(
      validConfig({ projection: { revision: 1, roleFolders: { a: 'b' } } }),
      EXPECTED_URL,
      EXPECTED_KEY,
    ),
    /revision 应 >= 2/u,
  )
  assert.throws(
    () => assertConnectionConfigPayload(
      validConfig({ projection: { revision: 2, roleFolders: {} } }),
      EXPECTED_URL,
      EXPECTED_KEY,
    ),
    /roleFolders 不能为空/u,
  )
})

test('assertPreferencesPayload 只接受 ui 与 settings 两个偏好通道', () => {
  assert.deepEqual(
    assertPreferencesPayload({ ui: { a: 1 }, settings: { b: 2 } }),
    { uiKeys: 1, settingsKeys: 1 },
  )
  assert.throws(() => assertPreferencesPayload([]), /不是对象/u)
  assert.throws(() => assertPreferencesPayload({ ui: {}, settings: {}, extra: true }), /顶层键必须且只能是/u)
  assert.throws(() => assertPreferencesPayload({ ui: {}, settings: { providers: {} } }), /非偏好键 providers/u)
})

test('isPngBuffer 与 assertPngWallpapers 校验数量、文件名与 PNG 魔数', (t) => {
  const validPng = Buffer.concat([PNG_SIGNATURE, Buffer.from([0x00, 0x01, 0x02])])
  assert.equal(isPngBuffer(validPng), true)
  assert.equal(isPngBuffer(Buffer.from('not-a-png')), false)

  const dataDir = createTempDir(t)
  const wallpaperDir = path.join(dataDir, 'wallpapers')
  fs.mkdirSync(wallpaperDir)
  fs.writeFileSync(path.join(wallpaperDir, 'td-b001-wallpaper-day.png'), validPng)
  fs.writeFileSync(path.join(wallpaperDir, 'td-b001-wallpaper-night.png'), validPng)

  assert.deepEqual(assertPngWallpapers(dataDir, 2), {
    count: 2,
    fileNames: ['td-b001-wallpaper-day.png', 'td-b001-wallpaper-night.png'],
  })
  assert.throws(() => assertPngWallpapers(dataDir, 3), /应有 3 张 PNG/u)

  fs.writeFileSync(path.join(wallpaperDir, 'broken.png'), Buffer.from('not-a-png'))
  assert.throws(() => assertPngWallpapers(dataDir, 3), /不是合法 PNG/u)
})
