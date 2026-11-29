import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const testsDir = path.dirname(fileURLToPath(import.meta.url))
const appDir = path.resolve(testsDir, '..', '..')
const runManifestPath = path.join(appDir, 'eucli-run.json')
const appManifestPath = path.join(appDir, 'fw-app.json')

// 旧协议标识由片段拼装：本文件是「旧协议已彻底退场」的守卫测试，
// 自身不得再出现退役标识的连续字面量，否则全仓零引用核对会被测试自己污染。
const LEGACY_PROTOCOL_DIR_NAME = ['.fast-window', 'dev-protocol'].join('-')

const FORBIDDEN_ACTION_PREFIXES = ['release', 'build', 'stage', 'sync-exe']
const FORBIDDEN_ACTION_NAMES = new Set(['dev', 'helloworld', 'version-patch', 'version-minor', 'version-major'])
const RETIRED_RELEASE_RESIDUES = [
  'scripts/release-app.mjs',
  'scripts/lib/v5-app-publishing.mjs',
  'scripts/lib/v5-download-store.mjs',
  'scripts/lib/github-release-assets.mjs',
  path.join(LEGACY_PROTOCOL_DIR_NAME, '.env'),
]

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'))
}

function actionCommand(definition) {
  return typeof definition === 'string' ? definition : String(definition?.command || '')
}

function referencedScripts(actions) {
  const scripts = new Set()
  for (const definition of Object.values(actions)) {
    const match = /^node\s+(\S+)/.exec(actionCommand(definition).trim())
    if (match) scripts.add(match[1])
  }
  return [...scripts].sort()
}

test('旧协议目录已退场，根目录应用清单与动作清单存在且为合法 JSON', () => {
  assert.equal(existsSync(path.join(appDir, LEGACY_PROTOCOL_DIR_NAME)), false, '旧协议目录不允许继续存在')
  for (const filePath of [appManifestPath, runManifestPath]) {
    const label = path.relative(appDir, filePath).replaceAll('\\', '/')
    assert.equal(existsSync(filePath), true, `缺少发布契约文件: ${label}`)
    assert.doesNotThrow(() => readJson(filePath), `${label} 必须是合法 JSON`)
  }
})

test('eucli-run.json 声明正式打包契约并引用真实存在的本地脚本', () => {
  const actions = readJson(runManifestPath).actions
  assert.equal(typeof actions?.package?.command, 'string', '缺少 package 动作')
  assert.deepEqual(Object.keys(actions.package.artifact).sort(), ['branch', 'name', 'path', 'sha256'])
  for (const name of ['package-cleanup', 'test', 'version-check', 'version-dry']) {
    assert.equal(typeof actions[name], 'string', `缺少动作: ${name}`)
  }
  const scripts = referencedScripts(actions)
  for (const required of ['.dev-tools/cf-adapter/run-ephemeral.mjs', 'scripts/bump-app-version.mjs']) {
    assert.equal(scripts.includes(required), true, `动作未引用本地脚本: ${required}`)
  }
  for (const rel of scripts) {
    assert.equal(existsSync(path.join(appDir, rel)), true, `动作引用的本地脚本不存在: ${rel}`)
  }
})

test('eucli-run.json 不携带发布、裸构建与改源码升版动作', () => {
  const actions = readJson(runManifestPath).actions
  for (const name of Object.keys(actions)) {
    const forbiddenPrefix = FORBIDDEN_ACTION_PREFIXES.find(prefix => name.startsWith(prefix))
    assert.equal(forbiddenPrefix, undefined, `动作 ${name} 属于禁止的 ${forbiddenPrefix}* 类别`)
    assert.equal(FORBIDDEN_ACTION_NAMES.has(name), false, `动作 ${name} 不允许出现在动作清单`)
  }
  for (const rel of RETIRED_RELEASE_RESIDUES) {
    assert.equal(existsSync(path.join(appDir, rel)), false, `不允许残留旧发布内容: ${rel.replaceAll('\\', '/')}`)
  }
})

test('版本一致性检查通过且当前版本为 x.y.z', () => {
  const child = spawnSync(process.execPath, ['scripts/bump-app-version.mjs', '--check'], {
    cwd: appDir,
    encoding: 'utf8',
  })
  assert.equal(child.status, 0, child.stderr)
  const result = JSON.parse(child.stdout)
  assert.match(result.currentVersion, /^\d+\.\d+\.\d+$/)
})
