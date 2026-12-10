import fs from 'node:fs'
import path from 'node:path'
import {
  configFilePath,
  nextRevision,
  readClientConfig,
  writeClientConfig,
} from '../engine/config-io.mjs'
import { TestDataError } from '../engine/errors.mjs'
import { writePngFile } from '../engine/png.mjs'
import { registerTopic } from '../engine/registry.mjs'
import { isPlainObject } from '../engine/validation.mjs'

const WALLPAPER_DIR = 'wallpapers'
const NON_PREFERENCE_SETTING_KEYS = ['providers', 'stickers']
const ASSIST_SETTING_KEYS = ['stickerNaming', 'mermaidFix', 'chatTitleNaming', 'contextCompression']

// 壁纸文件名必须满足 wallpaper_files.go 的 ^[A-Za-z0-9_-]{1,64}\.png$。
const WALLPAPER_ASSETS = [
  { suffix: 'day', color: [244, 238, 224, 255] },
  { suffix: 'night', color: [28, 32, 44, 255] },
]

function cloneJsonValue(value) {
  if (Array.isArray(value)) return value.map(cloneJsonValue)
  if (isPlainObject(value)) {
    const cloned = {}
    for (const [key, item] of Object.entries(value)) cloned[key] = cloneJsonValue(item)
    return cloned
  }
  return value
}

// ui / settings 使用同一套偏好合并语义：对象深合并、数组按内容并集追加，
// 保证 --append 批次的新偏好与旧偏好共存。
function mergePreferenceValue(base, override) {
  if (Array.isArray(base) && Array.isArray(override)) {
    const merged = []
    const seen = new Set()
    for (const item of [...base, ...override]) {
      const key = JSON.stringify(item)
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(cloneJsonValue(item))
    }
    return merged
  }
  if (isPlainObject(base) && isPlainObject(override)) {
    return mergePreferenceObject(base, override)
  }
  return cloneJsonValue(override)
}

function mergePreferenceObject(base, override) {
  const merged = {}
  for (const [key, value] of Object.entries(base)) merged[key] = cloneJsonValue(value)
  for (const [key, value] of Object.entries(override)) {
    merged[key] = key in merged ? mergePreferenceValue(merged[key], value) : cloneJsonValue(value)
  }
  return merged
}

// 偏好通道只承载投影自有 settings：providers / stickers / assist 子键一律剥离。
function stripNonPreferenceSettings(value) {
  const owned = cloneJsonValue(isPlainObject(value) ? value : {})
  for (const key of NON_PREFERENCE_SETTING_KEYS) delete owned[key]
  if (isPlainObject(owned.aiServices)) {
    const services = { ...owned.aiServices }
    for (const key of ASSIST_SETTING_KEYS) delete services[key]
    owned.aiServices = services
  }
  return owned
}

function normalizePreferencesChannel(value, label) {
  if (value === undefined) return { ui: {}, settings: {} }
  if (!isPlainObject(value)) throw new TestDataError(`${label} 必须是对象`)
  const ui = value.ui === undefined ? {} : value.ui
  const settings = value.settings === undefined ? {} : value.settings
  if (!isPlainObject(ui)) throw new TestDataError(`${label}.ui 必须是对象`)
  if (!isPlainObject(settings)) throw new TestDataError(`${label}.settings 必须是对象`)
  return { ui, settings }
}

function unionStrings(base, additions) {
  const merged = [...base]
  for (const item of additions) {
    if (!merged.includes(item)) merged.push(item)
  }
  return merged
}

function buildFolderPlan(batchPrefix) {
  const roleIds = [`role-${batchPrefix}-01`, `role-${batchPrefix}-02`]
  const groupIds = [`group-${batchPrefix}-01`, `group-${batchPrefix}-02`]
  const providerId = `provider-${batchPrefix}-01`
  const modelGroupId = `model-group-${batchPrefix}-01`
  return {
    groupOrder: groupIds,
    roleFolders: {
      [roleIds[0]]: `研发组-${batchPrefix}`,
      [roleIds[1]]: `运营组-${batchPrefix}`,
    },
    groupFolders: {
      [groupIds[0]]: `项目组-${batchPrefix}`,
      [groupIds[1]]: `讨论组-${batchPrefix}`,
    },
    providerFolders: { [providerId]: `供应商-${batchPrefix}` },
    modelGroupFolders: { [modelGroupId]: `模型组-${batchPrefix}` },
    activeChatByRole: {
      [roleIds[0]]: `chat-${batchPrefix}-role-01`,
      [roleIds[1]]: `chat-${batchPrefix}-role-02`,
    },
    activeChatByGroup: {
      [groupIds[0]]: `chat-${batchPrefix}-group-01`,
      [groupIds[1]]: `chat-${batchPrefix}-group-02`,
    },
  }
}

function buildWallpaperPresets(batchPrefix) {
  return WALLPAPER_ASSETS.map((asset) => {
    const id = `td-${batchPrefix}-wallpaper-${asset.suffix}`
    return {
      id,
      relPath: `${WALLPAPER_DIR}/${id}.png`,
      view: { x: 50, y: 50, scale: 1 },
    }
  })
}

function writeWallpaperAssets(outDir, batchPrefix) {
  const wallpaperDir = path.join(outDir, WALLPAPER_DIR)
  fs.mkdirSync(wallpaperDir, { recursive: true })
  for (const asset of WALLPAPER_ASSETS) {
    const fileName = `td-${batchPrefix}-wallpaper-${asset.suffix}.png`
    writePngFile(path.join(wallpaperDir, fileName), { width: 1, height: 1, color: asset.color })
  }
  return WALLPAPER_ASSETS.length
}

function buildAppearance(batchPrefix) {
  const presets = buildWallpaperPresets(batchPrefix)
  return {
    colorTheme: { activePresetId: 'moss-green', importedPresets: [] },
    chatFontSize: 15,
    sidebarLayout: {
      a: { side: 'left', width: 280, tabsVariant: 'soft' },
      b: { side: 'right', width: 268, tabsVariant: 'dot' },
    },
    wallpaper: { enabled: true, activeId: presets[0].id, presets },
  }
}

function buildSettingsAdditions(appearance) {
  return {
    ...appearance,
    chatFontFamily: '',
    chatLetterSpacing: 0,
    chatLineHeight: 1.75,
    chatBgOpacity: 59,
    chatBgBlur: 3,
    topbarOpacity: 0,
    topbarBlur: 3,
    composerOpacity: 86,
    composerBlur: 10,
    userMessageCollapseEnabled: false,
    userMessageCollapseLines: 8,
  }
}

export const preferencesTopic = {
  name: 'preferences',
  category: 'curated',
  description: '偏好投影、体验记忆与壁纸资产：外观偏好、目录映射与引导标记',
  standaloneRaw: false,
  generate(context) {
    const existing = readClientConfig(context.outDir)
    if (existing === null) {
      throw new TestDataError(`preferences 主题要求客户端配置已存在：${configFilePath(context.outDir)}`)
    }

    const appearance = buildAppearance(context.batchPrefix)
    const settingsAdditions = buildSettingsAdditions(appearance)
    const plan = buildFolderPlan(context.batchPrefix)
    const projection = existing.projection
    const existingPreferences = normalizePreferencesChannel(
      existing.clientState.preferences,
      '客户端配置 clientState.preferences',
    )

    const projectionUi = mergePreferenceObject(projection.ui, appearance)
    const projectionSettings = stripNonPreferenceSettings(
      mergePreferenceObject(projection.settings, settingsAdditions),
    )
    const preferenceUi = mergePreferenceObject(existingPreferences.ui, appearance)
    const preferenceSettings = stripNonPreferenceSettings(
      mergePreferenceObject(existingPreferences.settings, settingsAdditions),
    )

    const wallpaperCount = writeWallpaperAssets(context.outDir, context.batchPrefix)

    writeClientConfig(context.outDir, {
      ...existing,
      projection: {
        ...projection,
        ui: projectionUi,
        settings: projectionSettings,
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
      clientState: {
        ...existing.clientState,
        'tool-work-directory-prompted': true,
        preferences: {
          ui: preferenceUi,
          settings: preferenceSettings,
        },
      },
    })

    return {
      counts: {
        wallpapers: wallpaperCount,
        groupOrder: plan.groupOrder.length,
        roleFolders: Object.keys(plan.roleFolders).length,
        groupFolders: Object.keys(plan.groupFolders).length,
        providerFolders: Object.keys(plan.providerFolders).length,
        modelGroupFolders: Object.keys(plan.modelGroupFolders).length,
        activeChatByRole: Object.keys(plan.activeChatByRole).length,
        activeChatByGroup: Object.keys(plan.activeChatByGroup).length,
      },
      notes: [`壁纸素材已写入 ${WALLPAPER_DIR}/；偏好同时落盘到 projection 与 clientState.preferences`],
    }
  },
}

registerTopic(preferencesTopic)
