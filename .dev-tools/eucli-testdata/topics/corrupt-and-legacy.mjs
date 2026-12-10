import fs from 'node:fs'
import path from 'node:path'
import { writeFileAtomic } from '../engine/atomic-file.mjs'
import { CLIENT_CONFIG_FILE } from '../engine/config-io.mjs'
import { TestDataError } from '../engine/errors.mjs'
import { registerTopic } from '../engine/registry.mjs'
import { isPlainObject } from '../engine/validation.mjs'

// 本主题的全部快照字节刻意冻结：严禁随当前 schema 演进修改，
// 也绝不允许改用当前时钟或随机源重新生成。
const FROZEN_TIMESTAMP = '2024-01-01T00:00:00Z'
const FROZEN_TIMESTAMP_MS = 1704067200000

const META_FILE = '_meta.json'
const MIGRATIONS_FILE = '_migrations.json'
const ALL_VARIANTS_SELECTOR = 'all-variants'

const VARIANT_NAMES = Object.freeze([
  'corrupt-config',
  'corrupt-migrations',
  'future-version',
  'invalid-preferences',
])
const LEGAL_VARIANTS = Object.freeze([...VARIANT_NAMES, ALL_VARIANTS_SELECTOR])
const LEGAL_VARIANTS_TEXT = LEGAL_VARIANTS.join('、')

// 冻结变体之一：客户端配置在写入过程中被截断，JSON 结构不完整。
// 命中 backend-go/config.go 的 json.Unmarshal 失败路径：eucli.config.get
// 与 client-state/preferences 读取显式报错，保存入口拒绝覆写用户数据。
const CORRUPT_CONFIG_TEXT = `{
  "eucliBoxUrl": "",
  "eucliBoxKey": "",
  "eucliBoxDisconnected": false,
  "projection": {
    "updatedAt": ${FROZEN_TIMESTAMP_MS},
    "revision": 1,
`

// 冻结变体之二：迁移账本被截断，命中 backend-go/datacontract.go
// runDataMigrations 的 json.Unmarshal 失败路径，启动期显式失败拦截。
const CORRUPT_MIGRATIONS_TEXT = `{
  "schemaVersion": 1,
  "dataVersion": 1,
  "applied": [
`

// 冻结变体之三：账本与元信息均为合法 JSON，但 dataVersion 高于当前程序。
// 命中 runDataMigrations 的「高于当前程序支持的版本」显式拦截。
const FUTURE_META_TEXT = `{
  "schemaVersion": 1,
  "dataVersion": 999,
  "updatedAt": "${FROZEN_TIMESTAMP}"
}
`

const FUTURE_MIGRATIONS_TEXT = `{
  "schemaVersion": 1,
  "dataVersion": 999,
  "applied": []
}
`

// 合法基底：契约元信息与迁移账本均与冻结快照自洽。
const LEGAL_META_TEXT = `{
  "schemaVersion": 1,
  "dataVersion": 1,
  "updatedAt": "${FROZEN_TIMESTAMP}"
}
`

const LEGAL_MIGRATIONS_TEXT = `{
  "schemaVersion": 1,
  "dataVersion": 1,
  "applied": []
}
`

// 合法外层配置：projection 容器完整，clientState 为空。
const LEGAL_CONFIG_TEXT = `{
  "eucliBoxUrl": "",
  "eucliBoxKey": "",
  "eucliBoxDisconnected": false,
  "projection": {
    "updatedAt": ${FROZEN_TIMESTAMP_MS},
    "revision": 1,
    "ui": {},
    "settings": {},
    "groupOrder": [],
    "roleFolders": {},
    "groupFolders": {},
    "providerFolders": {},
    "modelGroupFolders": {},
    "activeChatByRole": {},
    "activeChatByGroup": {}
  },
  "clientState": {}
}
`

// 冻结变体之四：外层配置合法，但 clientState.preferences 是非对象字符串。
// 命中 src/storage/clientPreferences.ts 的 invalid 判定，触发写入熔断闸门。
const INVALID_PREFERENCES_CONFIG_TEXT = `{
  "eucliBoxUrl": "",
  "eucliBoxKey": "",
  "eucliBoxDisconnected": false,
  "projection": {
    "updatedAt": ${FROZEN_TIMESTAMP_MS},
    "revision": 1,
    "ui": {},
    "settings": {},
    "groupOrder": [],
    "roleFolders": {},
    "groupFolders": {},
    "providerFolders": {},
    "modelGroupFolders": {},
    "activeChatByRole": {},
    "activeChatByGroup": {}
  },
  "clientState": {
    "preferences": "corrupted-preferences-shape"
  }
}
`

// 每个变体都是完整的客户端数据目录三件套，只在指定维度刻意破坏。
const VARIANT_FILES = Object.freeze({
  'corrupt-config': Object.freeze({
    [META_FILE]: LEGAL_META_TEXT,
    [MIGRATIONS_FILE]: LEGAL_MIGRATIONS_TEXT,
    [CLIENT_CONFIG_FILE]: CORRUPT_CONFIG_TEXT,
  }),
  'corrupt-migrations': Object.freeze({
    [META_FILE]: LEGAL_META_TEXT,
    [MIGRATIONS_FILE]: CORRUPT_MIGRATIONS_TEXT,
    [CLIENT_CONFIG_FILE]: LEGAL_CONFIG_TEXT,
  }),
  'future-version': Object.freeze({
    [META_FILE]: FUTURE_META_TEXT,
    [MIGRATIONS_FILE]: FUTURE_MIGRATIONS_TEXT,
    [CLIENT_CONFIG_FILE]: LEGAL_CONFIG_TEXT,
  }),
  'invalid-preferences': Object.freeze({
    [META_FILE]: LEGAL_META_TEXT,
    [MIGRATIONS_FILE]: LEGAL_MIGRATIONS_TEXT,
    [CLIENT_CONFIG_FILE]: INVALID_PREFERENCES_CONFIG_TEXT,
  }),
})

function variantError(reason) {
  return new TestDataError(`corrupt-and-legacy ${reason}；合法变体：${LEGAL_VARIANTS_TEXT}`)
}

// 变体选择：缺省或 variant 为空时生成全部隔离变体；
// 未知变体与非法规格立即抛错，绝不静默回退。
function selectVariants(customSpecRaw) {
  if (customSpecRaw === null || customSpecRaw === undefined) {
    return [...VARIANT_NAMES]
  }

  let spec
  try {
    spec = JSON.parse(customSpecRaw)
  } catch (error) {
    throw new TestDataError(`corrupt-and-legacy 的 customSpecRaw 不是合法 JSON；合法变体：${LEGAL_VARIANTS_TEXT}`, {
      cause: error,
    })
  }
  if (!isPlainObject(spec)) {
    throw variantError('的 customSpecRaw 必须是形如 {"variant":"corrupt-config"} 的 JSON 对象')
  }

  const rawVariant = spec.variant
  if (rawVariant === undefined || rawVariant === null) {
    return [...VARIANT_NAMES]
  }
  if (typeof rawVariant !== 'string') {
    throw variantError('的 customSpecRaw.variant 必须是字符串')
  }

  const variant = rawVariant.trim()
  if (variant === '' || variant === ALL_VARIANTS_SELECTOR) {
    return [...VARIANT_NAMES]
  }
  if (!VARIANT_NAMES.includes(variant)) {
    throw variantError(`的未知变体「${rawVariant}」`)
  }
  return [variant]
}

function writeVariant(outDir, variantName) {
  const variantDir = path.join(outDir, variantName)
  fs.mkdirSync(variantDir, { recursive: true })
  const files = VARIANT_FILES[variantName]
  for (const [fileName, content] of Object.entries(files)) {
    writeFileAtomic(path.join(variantDir, fileName), content)
  }
  return Object.keys(files).length
}

export const corruptAndLegacyTopic = {
  name: 'corrupt-and-legacy',
  category: 'legacy',
  description: '冻结损坏配置、损坏迁移账本、高版本数据与畸形偏好通道的隔离快照',
  standaloneRaw: true,
  generate(context) {
    const variants = selectVariants(context.customSpecRaw)
    let files = 0
    for (const variantName of variants) {
      files += writeVariant(context.outDir, variantName)
    }
    return {
      counts: { variants: variants.length, files },
      notes: [`已生成冻结变体：${variants.join('、')}`],
    }
  },
}

registerTopic(corruptAndLegacyTopic)
