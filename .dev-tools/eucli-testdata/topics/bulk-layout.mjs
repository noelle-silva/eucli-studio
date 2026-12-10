import {
  configFilePath,
  nextRevision,
  readClientConfig,
  writeClientConfig,
} from '../engine/config-io.mjs'
import { TestDataError } from '../engine/errors.mjs'
import { registerTopic } from '../engine/registry.mjs'

const ROLE_FOLDER_POOL = ['研发组', '运营组', '设计组', '测试组']
const GROUP_FOLDER_POOL = ['项目组', '讨论组', '联调组', '验收组']
const PROVIDER_FOLDER_POOL = ['本地供应商', '远端供应商', '实验供应商']
const MODEL_GROUP_FOLDER_POOL = ['通用模型组', '推理模型组', '视觉模型组']

function padded(index) {
  return String(index).padStart(3, '0')
}

function unionStrings(base, additions) {
  const merged = [...base]
  for (const item of additions) {
    if (!merged.includes(item)) merged.push(item)
  }
  return merged
}

// 全量布局由 bc.rng 驱动，批次前缀保证 --append 时新旧批次键名互不冲突。
function buildBatchPlan(context) {
  const scale = Math.max(1, context.scale)
  const prefix = context.batchPrefix
  const plan = {
    groupOrder: [],
    roleFolders: {},
    groupFolders: {},
    providerFolders: {},
    modelGroupFolders: {},
    activeChatByRole: {},
    activeChatByGroup: {},
  }

  const roleCount = scale * 12
  for (let index = 1; index <= roleCount; index += 1) {
    const suffix = padded(index)
    const roleId = `role-${prefix}-${suffix}`
    plan.roleFolders[roleId] = `${context.rng.pick(ROLE_FOLDER_POOL)}-${prefix}-${suffix}`
    plan.activeChatByRole[roleId] = `chat-${prefix}-role-${suffix}-${context.rng.int(1000)}`
  }

  const groupCount = scale * 4
  for (let index = 1; index <= groupCount; index += 1) {
    const suffix = padded(index)
    const groupId = `group-${prefix}-${suffix}`
    plan.groupOrder.push(groupId)
    plan.groupFolders[groupId] = `${context.rng.pick(GROUP_FOLDER_POOL)}-${prefix}-${suffix}`
    plan.activeChatByGroup[groupId] = `chat-${prefix}-group-${suffix}-${context.rng.int(1000)}`
  }

  const providerCount = scale * 6
  for (let index = 1; index <= providerCount; index += 1) {
    const suffix = padded(index)
    const providerId = `provider-${prefix}-${suffix}`
    plan.providerFolders[providerId] = `${context.rng.pick(PROVIDER_FOLDER_POOL)}-${prefix}-${suffix}`
  }

  const modelGroupCount = scale * 4
  for (let index = 1; index <= modelGroupCount; index += 1) {
    const suffix = padded(index)
    const modelGroupId = `model-group-${prefix}-${suffix}`
    plan.modelGroupFolders[modelGroupId] = `${context.rng.pick(MODEL_GROUP_FOLDER_POOL)}-${prefix}-${suffix}`
  }

  return plan
}

export const bulkLayoutTopic = {
  name: 'bulk-layout',
  category: 'synthetic',
  description: '确定性大规模侧栏布局：批量生成目录映射与活跃会话指针',
  standaloneRaw: false,
  generate(context) {
    const existing = readClientConfig(context.outDir)
    if (existing === null) {
      throw new TestDataError(`bulk-layout 主题要求客户端配置已存在：${configFilePath(context.outDir)}`)
    }

    const plan = buildBatchPlan(context)
    const projection = existing.projection

    writeClientConfig(context.outDir, {
      ...existing,
      projection: {
        ...projection,
        groupOrder: unionStrings(projection.groupOrder, plan.groupOrder),
        roleFolders: { ...projection.roleFolders, ...plan.roleFolders },
        groupFolders: { ...projection.groupFolders, ...plan.groupFolders },
        providerFolders: { ...projection.providerFolders, ...plan.providerFolders },
        modelGroupFolders: { ...projection.modelGroupFolders, ...plan.modelGroupFolders },
        activeChatByRole: { ...projection.activeChatByRole, ...plan.activeChatByRole },
        activeChatByGroup: { ...projection.activeChatByGroup, ...plan.activeChatByGroup },
        updatedAt: context.baseTimeMs,
        revision: nextRevision(projection.revision, context.baseTimeMs),
      },
    })

    return {
      counts: {
        roleFolders: Object.keys(plan.roleFolders).length,
        activeChatByRole: Object.keys(plan.activeChatByRole).length,
        groupFolders: Object.keys(plan.groupFolders).length,
        groupOrder: plan.groupOrder.length,
        activeChatByGroup: Object.keys(plan.activeChatByGroup).length,
        providerFolders: Object.keys(plan.providerFolders).length,
        modelGroupFolders: Object.keys(plan.modelGroupFolders).length,
      },
      notes: [`按 scale=${Math.max(1, context.scale)} 生成确定性侧栏布局批次 ${context.batchPrefix}`],
    }
  },
}

registerTopic(bulkLayoutTopic)
