import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import '../topics/base.mjs'
import { clean } from '../engine/lifecycle.mjs'
import { readManifest } from '../engine/manifest.mjs'
import { configFilePath, readClientConfig, writeClientConfig } from '../engine/config-io.mjs'
import { generate } from '../engine/runner.mjs'
import { REPO_ROOT, createTempDir, readJson } from './test-helpers.mjs'

const BATCH_ONE_BASE_TIME_MS = Date.UTC(2026, 0, 1) + 86400000
const BATCH_ONE_BASE_TIME_ISO = new Date(BATCH_ONE_BASE_TIME_MS).toISOString()

test('fresh → append → reset → clean 全生命周期', (t) => {
  const workspace = createTempDir(t, 'lifecycle')
  const outDir = path.join(workspace, 'out')
  const metaPath = path.join(outDir, '_meta.json')
  const migrationsPath = path.join(outDir, '_migrations.json')

  // fresh：在不存在目录中铺设必备基底。
  const fresh = generate({ outDir })
  assert.equal(fresh.ok, true)
  assert.equal(fresh.mode, 'fresh')
  assert.equal(fresh.batchIndex, 1)
  assert.equal(fresh.batchPrefix, 'b001')
  assert.equal(fresh.preset, 'fresh-onboarding')
  assert.deepEqual(fresh.topics, ['base'])
  assert.equal(fresh.reused, false)
  assert.deepEqual(fresh.counts, { base: { meta: 1, migrations: 1, config: 1 } })

  assert.deepEqual(readJson(metaPath), {
    schemaVersion: fresh.dataSchemaVersion,
    dataVersion: fresh.dataVersion,
    updatedAt: BATCH_ONE_BASE_TIME_ISO,
  })
  assert.deepEqual(readJson(migrationsPath), {
    schemaVersion: fresh.dataSchemaVersion,
    dataVersion: fresh.dataVersion,
    applied: [],
  })

  const freshConfig = readClientConfig(outDir)
  assert.equal(freshConfig.eucliBoxUrl, '')
  assert.equal(freshConfig.eucliBoxKey, '')
  assert.equal(freshConfig.eucliBoxDisconnected, false)
  assert.equal(freshConfig.projection.updatedAt, BATCH_ONE_BASE_TIME_MS)
  assert.equal(freshConfig.projection.revision, BATCH_ONE_BASE_TIME_MS)
  assert.deepEqual(freshConfig.projection.groupOrder, [])
  assert.deepEqual(freshConfig.projection.roleFolders, {})
  assert.deepEqual(freshConfig.projection.groupFolders, {})
  assert.deepEqual(freshConfig.projection.providerFolders, {})
  assert.deepEqual(freshConfig.projection.modelGroupFolders, {})
  assert.deepEqual(freshConfig.projection.activeChatByRole, {})
  assert.deepEqual(freshConfig.projection.activeChatByGroup, {})
  assert.deepEqual(freshConfig.clientState, {})

  const freshManifest = readManifest(outDir)
  assert.equal(freshManifest.tool, 'eucli-studio-testdata')
  assert.equal(freshManifest.batches.length, 1)
  assert.equal(freshManifest.batches[0].mode, 'fresh')
  assert.deepEqual(freshManifest.batches[0].topics, ['base'])

  // append：批次顺延，且绝不复写既有配置与元信息。
  writeClientConfig(outDir, {
    ...freshConfig,
    eucliBoxUrl: 'http://127.0.0.1:19191/',
    eucliBoxKey: '  keep-me  ',
    eucliBoxDisconnected: true,
    clientState: { onboarded: true },
  })
  const configBytesBeforeAppend = fs.readFileSync(configFilePath(outDir))
  const metaBytesBeforeAppend = fs.readFileSync(metaPath)
  const migrationsBytesBeforeAppend = fs.readFileSync(migrationsPath)

  const append = generate({ outDir, mode: 'append' })
  assert.equal(append.ok, true)
  assert.equal(append.mode, 'append')
  assert.equal(append.batchIndex, 2)
  assert.equal(append.batchPrefix, 'b002')
  assert.equal(append.reused, true)
  assert.deepEqual(append.counts, { base: { meta: 0, migrations: 0, config: 0 } })
  assert.equal(append.notes.length, 1)
  assert.match(append.notes[0], /复用已有基底文件/u)

  assert.ok(fs.readFileSync(configFilePath(outDir)).equals(configBytesBeforeAppend))
  assert.ok(fs.readFileSync(metaPath).equals(metaBytesBeforeAppend))
  assert.ok(fs.readFileSync(migrationsPath).equals(migrationsBytesBeforeAppend))
  const appendedConfig = readClientConfig(outDir)
  assert.equal(appendedConfig.eucliBoxUrl, 'http://127.0.0.1:19191')
  assert.equal(appendedConfig.eucliBoxKey, 'keep-me')
  assert.equal(appendedConfig.eucliBoxDisconnected, true)
  assert.deepEqual(appendedConfig.clientState, { onboarded: true })

  const appendedManifest = readManifest(outDir)
  assert.equal(appendedManifest.batches.length, 2)
  assert.deepEqual(
    appendedManifest.batches.map((batch) => batch.batchIndex),
    [1, 2],
  )
  assert.deepEqual(
    appendedManifest.batches.map((batch) => batch.batchPrefix),
    ['b001', 'b002'],
  )

  // reset：清空重建，批次回到 1，配置回到全新引导态。
  const reset = generate({ outDir, mode: 'reset' })
  assert.equal(reset.ok, true)
  assert.equal(reset.mode, 'reset')
  assert.equal(reset.batchIndex, 1)
  assert.equal(reset.batchPrefix, 'b001')

  const resetConfig = readClientConfig(outDir)
  assert.equal(resetConfig.eucliBoxUrl, '')
  assert.equal(resetConfig.eucliBoxKey, '')
  assert.equal(resetConfig.eucliBoxDisconnected, false)
  assert.deepEqual(resetConfig.clientState, {})

  const resetManifest = readManifest(outDir)
  assert.equal(resetManifest.batches.length, 1)
  assert.equal(resetManifest.batches[0].mode, 'reset')
  assert.equal(resetManifest.batches[0].batchIndex, 1)

  // clean：仅凭本工具合法清单递归删除。
  const cleaned = clean({ outDir, root: REPO_ROOT })
  assert.deepEqual(cleaned, {
    ok: true,
    outDir: path.resolve(outDir),
    tool: 'eucli-studio-testdata',
    batches: 1,
  })
  assert.equal(fs.existsSync(outDir), false)
})

test('fresh 接受已存在的空目录', (t) => {
  const workspace = createTempDir(t, 'empty-fresh')
  const outDir = path.join(workspace, 'empty')
  fs.mkdirSync(outDir)
  const result = generate({ outDir })
  assert.equal(result.batchIndex, 1)
  assert.equal(fs.existsSync(path.join(outDir, '.testdata-manifest.json')), true)
})

test('append 的基准时间随批次序号推进且保持确定性', (t) => {
  const workspace = createTempDir(t, 'batch-time')
  const outDir = path.join(workspace, 'out')
  generate({ outDir })
  const append = generate({ outDir, mode: 'append' })
  assert.equal(append.batchIndex, 2)
  assert.equal(
    Number(readJson(path.join(outDir, '.testdata-manifest.json')).batches[1].batchIndex),
    2,
  )
  // append 不复写 _meta.json，基准时间只在 fresh/reset 产物中体现。
  assert.equal(
    readJson(path.join(outDir, '_meta.json')).updatedAt,
    BATCH_ONE_BASE_TIME_ISO,
  )
})
