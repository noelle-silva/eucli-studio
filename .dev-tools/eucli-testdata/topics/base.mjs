import fs from 'node:fs'
import path from 'node:path'
import { writeJsonAtomic } from '../engine/atomic-file.mjs'
import {
  configFilePath,
  defaultClientConfig,
  readClientConfig,
  writeClientConfig,
} from '../engine/config-io.mjs'
import { TestDataError } from '../engine/errors.mjs'
import { defaultRegistry } from '../engine/registry.mjs'
import { isPlainObject } from '../engine/validation.mjs'

const META_FILE = '_meta.json'
const MIGRATIONS_FILE = '_migrations.json'

function readJsonObject(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new TestDataError(`--append 要求${label}存在：${filePath}`)
  }
  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch (error) {
    throw new TestDataError(`${label}不是合法 JSON：${filePath}`, { cause: error })
  }
  if (!isPlainObject(parsed)) {
    throw new TestDataError(`${label}必须是对象：${filePath}`)
  }
  return parsed
}

function assertContractVersion(value, expected, label) {
  if (!Number.isSafeInteger(value)) {
    throw new TestDataError(`${label} 必须是整数`)
  }
  if (value !== expected) {
    throw new TestDataError(`${label} 为 ${value}，与当前仓库期望的 ${expected} 不一致，拒绝 --append`)
  }
}

// append 批次只核验既有基底，绝不覆盖任何已有文件内容。
function reuseExistingBase(context) {
  const meta = readJsonObject(path.join(context.outDir, META_FILE), '数据契约元信息')
  assertContractVersion(meta.schemaVersion, context.dataSchemaVersion, '数据契约元信息 schemaVersion')
  assertContractVersion(meta.dataVersion, context.dataVersion, '数据契约元信息 dataVersion')
  if (typeof meta.updatedAt !== 'string' || meta.updatedAt.trim() === '') {
    throw new TestDataError('数据契约元信息 updatedAt 必须是非空字符串')
  }

  const migrations = readJsonObject(path.join(context.outDir, MIGRATIONS_FILE), '数据迁移账本')
  assertContractVersion(migrations.schemaVersion, context.dataSchemaVersion, '数据迁移账本 schemaVersion')
  assertContractVersion(migrations.dataVersion, context.dataVersion, '数据迁移账本 dataVersion')
  if (!Array.isArray(migrations.applied)) {
    throw new TestDataError('数据迁移账本 applied 必须是数组')
  }

  const config = readClientConfig(context.outDir)
  if (config === null) {
    throw new TestDataError(`--append 要求客户端配置存在：${configFilePath(context.outDir)}`)
  }

  return {
    counts: { meta: 0, migrations: 0, config: 0 },
    notes: ['复用已有基底文件，未覆盖任何内容'],
  }
}

function writeFreshBase(context) {
  writeJsonAtomic(path.join(context.outDir, META_FILE), {
    schemaVersion: context.dataSchemaVersion,
    dataVersion: context.dataVersion,
    updatedAt: context.baseTimeISO,
  })
  writeJsonAtomic(path.join(context.outDir, MIGRATIONS_FILE), {
    schemaVersion: context.dataSchemaVersion,
    dataVersion: context.dataVersion,
    applied: [],
  })
  writeClientConfig(context.outDir, defaultClientConfig(context.baseTimeMs))

  return {
    counts: { meta: 1, migrations: 1, config: 1 },
    notes: [],
  }
}

export const baseTopic = {
  name: 'base',
  category: 'base',
  description: '必备基底：数据契约元信息、迁移账本与客户端配置引导态',
  standaloneRaw: false,
  generate(context) {
    if (context.mode === 'append') return reuseExistingBase(context)
    return writeFreshBase(context)
  },
}

export function registerBaseTopic(registry) {
  if (!registry || typeof registry.registerTopic !== 'function') {
    throw new TestDataError('registerBaseTopic 需要有效的主题注册表')
  }
  registry.registerTopic(baseTopic)
  return registry
}

registerBaseTopic(defaultRegistry)
