// eucli-studio 的 ESLint v9 Flat Config。
//
// 四条核心治理规则在此硬化为门禁：
//   1. 受控 Tauri 适配隔离：只有 src/studio/aiChatAppHost.ts、src/studio/App.tsx、
//      src/externalLinkGuard.ts 可以导入 @tauri-apps/*；
//   2. 禁止新增 useEffect 与原生命令式定时器：存量历史调用按精确文件清单登记，
//      清单外的任何文件一写就报错；
//   3. 通用质量基线：@eslint/js 与 typescript-eslint 推荐集 + no-empty + no-unused-vars；
//   4. 流式防卡顿静态门禁：禁止把 updatedAt 塞进 useMemo 依赖数组、禁止在 useMemo
//      外裸调主题解析/MUI Theme 构造、禁止向 ComposerSurface / ChatComposer 传 activeChat。
//
// 历史存量清单由 TypeScript AST 对 src/ 非测试源码精确扫描生成（2026-12-10），
// 禁止用目录通配符扩大豁免。清理某个文件后必须从清单中删除，并由
// src/ui/contracts/governanceRatchet.contract.test.ts 的全仓计数棘轮兜底。
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

const SOURCE_FILES = ['src/**/*.{ts,tsx}']
const TEST_FILES = ['src/**/*.test.{ts,tsx}', 'src/testing/**']

// 受控 Tauri 适配层：唯一允许导入 @tauri-apps/* 的三个既有文件。
const CONTROLLED_TAURI_FILES = [
  'src/studio/aiChatAppHost.ts',
  'src/studio/App.tsx',
  'src/externalLinkGuard.ts',
]

const TAURI_IMPORT_MESSAGE =
  '禁止在受控适配层之外直接导入 @tauri-apps/*（见《客户端宿主与渲染层导入隔离》）；请通过 host/capabilities 抽象接口调用系统能力'

const USE_EFFECT_IMPORT_MESSAGE =
  '禁止从 react 导入 useEffect：请在渲染期派生计算、用 key 重置、放到事件回调，或通过 useSyncExternalStore / 受控底层封装订阅外部状态'

const USE_EFFECT_CALL_MESSAGE =
  '禁止调用 useEffect（含 React.useEffect）：请在渲染期派生计算、用 key 重置、放到事件回调，或通过 useSyncExternalStore / 受控底层封装订阅外部状态'

const TIMER_CALL_MESSAGE =
  '禁止直接调用 setTimeout / setInterval / requestAnimationFrame / requestIdleCallback：请改用事件驱动、状态流转或受控底层调度封装'

const UPDATED_AT_IN_USE_MEMO_MESSAGE =
  '禁止在 useMemo 依赖数组里引用 updatedAt：流式时间戳推进会击穿下游 memo 边界，请改用结构集合或稳定版本键'

const THEME_CALL_OUTSIDE_MEMO_MESSAGE =
  '禁止在 useMemo 之外裸调 resolveColorThemePreview / getColorThemeColors / createStudioMuiTheme：自定义主题会在每次渲染重建 ThemeProvider 与 GlobalStyles'

const COMPOSER_ACTIVE_CHAT_PROP_MESSAGE =
  '禁止向 ComposerSurface / ChatComposer 传递易变对象 activeChat：请改传原始布尔 hasActiveChat'

// 规则 1：受控 Tauri 适配隔离。
const tauriImportRestriction = [
  'error',
  {
    patterns: [{ group: ['@tauri-apps/*'], message: TAURI_IMPORT_MESSAGE }],
  },
]

// 规则 2：禁止从 react 命名导入 useEffect。
//
// 说明：no-restricted-imports 的 importNames 会把 `import * as React from 'react'`
// 整体判为违规（规则语义如此），本仓大量文件使用 React 命名空间导入，会造成成片误报。
// 因此这里用 ImportSpecifier 选择器精确拦截 `import { useEffect } from 'react'`，
// 既保持同样的门禁强度，又不误伤命名空间导入；调用侧由下面的语法规则双保险。
const useEffectImportSyntaxRestriction = [
  'error',
  {
    selector: 'ImportDeclaration[source.value="react"] > ImportSpecifier[imported.name="useEffect"]',
    message: USE_EFFECT_IMPORT_MESSAGE,
  },
]

// 规则 2：禁止直接调用 native 定时器。
const timerSyntaxRestriction = [
  'error',
  {
    selector:
      'CallExpression[callee.name=/^(setTimeout|setInterval|requestAnimationFrame|requestIdleCallback)$/]',
    message: TIMER_CALL_MESSAGE,
  },
  {
    selector:
      'CallExpression[callee.property.name=/^(setTimeout|setInterval|requestAnimationFrame|requestIdleCallback)$/]',
    message: TIMER_CALL_MESSAGE,
  },
]

// 规则 3：禁止调用 useEffect（含 React.useEffect 命名空间写法）。
const useEffectSyntaxRestriction = [
  ...useEffectImportSyntaxRestriction,
  {
    selector: 'CallExpression[callee.name="useEffect"]',
    message: USE_EFFECT_CALL_MESSAGE,
  },
  {
    selector: 'CallExpression[callee.property.name="useEffect"]',
    message: USE_EFFECT_CALL_MESSAGE,
  },
]

// 规则 4：流式防卡顿门禁（对所有非测试源码零豁免生效，含历史白名单文件）。
const streamingStutterSyntaxRestriction = [
  {
    selector: 'CallExpression[callee.name="useMemo"] > ArrayExpression Identifier[name="updatedAt"]',
    message: UPDATED_AT_IN_USE_MEMO_MESSAGE,
  },
  {
    selector: 'CallExpression[callee.property.name="useMemo"] > ArrayExpression Identifier[name="updatedAt"]',
    message: UPDATED_AT_IN_USE_MEMO_MESSAGE,
  },
  {
    selector:
      'CallExpression[callee.name=/^(resolveColorThemePreview|getColorThemeColors|createStudioMuiTheme)$/]:not(CallExpression[callee.name="useMemo"] *):not(CallExpression[callee.property.name="useMemo"] *)',
    message: THEME_CALL_OUTSIDE_MEMO_MESSAGE,
  },
  {
    selector:
      'CallExpression[callee.property.name=/^(resolveColorThemePreview|getColorThemeColors|createStudioMuiTheme)$/]:not(CallExpression[callee.name="useMemo"] *):not(CallExpression[callee.property.name="useMemo"] *)',
    message: THEME_CALL_OUTSIDE_MEMO_MESSAGE,
  },
  {
    selector: 'JSXOpeningElement[name.name=/^(ComposerSurface|ChatComposer)$/] > JSXAttribute[name.name="activeChat"]',
    message: COMPOSER_ACTIVE_CHAT_PROP_MESSAGE,
  },
]

// 历史待清零白名单：仅登记当前确实存在对应调用的文件（AST 精确扫描）。
const USE_EFFECT_HISTORY_FILES = [
  'src/render/assistantMessageHost.tsx',
  'src/studio/App.tsx',
  'src/studio/EucliBoxConnectionOverlay.tsx',
  'src/ui/App.tsx',
  'src/ui/components/AssistantMessageBlocks.tsx',
  'src/ui/components/AssistantReasoningPanel.tsx',
  'src/ui/components/ChatMessageList.tsx',
  'src/ui/components/DependableOverlay.tsx',
  'src/ui/components/ErrorTraceDialog.tsx',
  'src/ui/components/FillTextarea.tsx',
  'src/ui/components/HookPromptSelector.tsx',
  'src/ui/components/MessageMedia.tsx',
  'src/ui/components/PlaceholderDependencyGraph.tsx',
  'src/ui/components/ReasoningCleanDialog.tsx',
  'src/ui/components/SessionMessagePage.tsx',
  'src/ui/components/SidebarBPanel.tsx',
  'src/ui/components/SidebarTabsHeader.tsx',
  'src/ui/components/SortableDnd.tsx',
  'src/ui/components/avatar/GroupAvatarCropper.tsx',
  'src/ui/components/avatar/RoleAvatarCropper.tsx',
  'src/ui/components/sidebar-b/DeskGroupTagMenus.tsx',
  'src/ui/composer/ComposerTextArea.tsx',
  'src/ui/composer/useComposerDraftValue.ts',
  'src/ui/dialogs/ImageDialog.tsx',
  'src/ui/dialogs/MermaidDialog.tsx',
  'src/ui/dialogs/PlaceholderEditorDialog.tsx',
  'src/ui/dialogs/PlaceholderSearchSection.tsx',
  'src/ui/dialogs/roleEditor/RoleSystemPromptSection.tsx',
  'src/ui/dialogs/roleEditor/RoleToolsSection.tsx',
  'src/ui/hooks/useChatSessionPickers.ts',
  'src/ui/hooks/useChatTree.tsx',
  'src/ui/hooks/useChatTreeKeyboardNav.ts',
  'src/ui/hooks/useComposerTools.ts',
  'src/ui/hooks/useFavoriteFolderNavigation.ts',
  'src/ui/hooks/useFavoriteFolders.tsx',
  'src/ui/hooks/useLazyListWindow.ts',
  'src/ui/hooks/useLiveNowMs.ts',
  'src/ui/hooks/useMessageActions.ts',
  'src/ui/hooks/useMessageBatchMount.ts',
  'src/ui/hooks/usePanZoomStage.ts',
  'src/ui/hooks/useSessionRunObservations.ts',
  'src/ui/hooks/useSessionScrollNav.ts',
  'src/ui/hooks/useSidebarNavigation.ts',
  'src/ui/hooks/useSidebarResize.ts',
  'src/ui/scroll/CustomScrollbar.tsx',
  'src/ui/scroll/useStickFollow.ts',
  'src/ui/scroll/useStickToBottom.ts',
  'src/ui/settings/AccessSettingsPanel.tsx',
  'src/ui/settings/AiToolsSettingsPanel.tsx',
  'src/ui/settings/AppearanceSettingsPanel.tsx',
  'src/ui/settings/ArtifactStoreDialog.tsx',
  'src/ui/settings/ConfigFieldsForm.tsx',
  'src/ui/settings/EbSettingsPanel.tsx',
  'src/ui/settings/HookPromptsSettingsPanel.tsx',
  'src/ui/settings/ModelGroupsSettingsPanel.tsx',
  'src/ui/settings/PlaceholderDependencyTreePanel.tsx',
  'src/ui/settings/PlaceholderSettingsPanel.tsx',
  'src/ui/settings/PromptFolderCrumbsMenu.tsx',
  'src/ui/settings/PromptFolderPicker.tsx',
  'src/ui/settings/PromptLibrarySettingsPanel.tsx',
  'src/ui/settings/RequestRecordViews.tsx',
  'src/ui/settings/RequestRecordsSettingsPanel.tsx',
  'src/ui/settings/SessionConversationImageSection.tsx',
  'src/ui/settings/SessionRequestTimeoutSection.tsx',
  'src/ui/settings/SessionToolAutoAsyncSection.tsx',
  'src/ui/settings/SourceManagerDialog.tsx',
  'src/ui/settings/StickersSettingsPanel.tsx',
  'src/ui/settings/SystemPluginSettingsPanel.tsx',
  'src/ui/settings/TaskTreePanel.tsx',
  'src/ui/settings/WallpaperViewEditorDialog.tsx',
  'src/ui/wallpaper/useWallpaperImage.ts',
]

const TIMER_HISTORY_FILES = [
  'src/controller/artifactInstallTracker.ts',
  'src/controller/ebRunEvents.ts',
  'src/controller/runProbe.ts',
  'src/diagnostics/notify.diagnostics.ts',
  'src/diagnostics/session.diagnostics.ts',
  'src/diagnostics/smoke.diagnostics.ts',
  'src/direct/createAiChatDirectClient.ts',
  'src/render/assistantMessageHost.tsx',
  'src/render/capabilities/table.ts',
  'src/render/copy.ts',
  'src/render/mermaid.ts',
  'src/render/scrollbar.ts',
  'src/render/testing/dom.ts',
  'src/render/worker/pool.ts',
  'src/studio/App.tsx',
  'src/ui/App.tsx',
  'src/ui/chatTree/ChatTreeModal.tsx',
  'src/ui/components/DependableOverlay.tsx',
  'src/ui/components/SessionMessagePage.tsx',
  'src/ui/components/SessionPageStack.tsx',
  'src/ui/components/SortableDnd.tsx',
  'src/ui/components/useSortableClickGuard.ts',
  'src/ui/composer/ComposerTextArea.tsx',
  'src/ui/dialogs/ImageDialog.tsx',
  'src/ui/dialogs/roleEditor/RoleSystemPromptSection.tsx',
  'src/ui/hooks/useChatTree.tsx',
  'src/ui/hooks/useLiveNowMs.ts',
  'src/ui/hooks/useLoadOlderMessages.ts',
  'src/ui/hooks/useMessageActions.ts',
  'src/ui/hooks/useMessageBatchMount.ts',
  'src/ui/hooks/usePanZoomStage.ts',
  'src/ui/scheduling/frameBudget.ts',
  'src/ui/scheduling/frameSlicedQueue.ts',
  'src/ui/scroll/CustomScrollbar.tsx',
  'src/ui/scroll/sessionScrollAnimation.ts',
  'src/ui/scroll/useStickFollow.ts',
  'src/ui/settings/AppearanceSettingsPanel.tsx',
  'src/ui/settings/PlaceholderSettingsPanel.tsx',
  'src/ui/settings/PromptFolderCrumbsMenu.tsx',
  'src/ui/settings/TaskTreePanel.tsx',
]

const useEffectHistorySet = new Set(USE_EFFECT_HISTORY_FILES)
const timerHistorySet = new Set(TIMER_HISTORY_FILES)
const ONLY_USE_EFFECT_HISTORY_FILES = USE_EFFECT_HISTORY_FILES.filter((file) => !timerHistorySet.has(file))
const ONLY_TIMER_HISTORY_FILES = TIMER_HISTORY_FILES.filter((file) => !useEffectHistorySet.has(file))
const BOTH_HISTORY_FILES = USE_EFFECT_HISTORY_FILES.filter((file) => timerHistorySet.has(file))

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'dist-app/**',
      'node_modules/**',
      'src-tauri/**',
      'backend-go/**',
      '.tmp/**',
      'bench/**',
      'scripts/**',
    ],
  },
  {
    files: SOURCE_FILES,
    ...js.configs.recommended,
  },
  ...tseslint.configs.recommended.map((config) => ({ ...config, files: SOURCE_FILES })),
  {
    files: SOURCE_FILES,
    linterOptions: {
      // 存量测试文件里的 no-console 禁用注释针对的是本配置未启用的规则，
      // 不开 reportUnusedDisableDirectives 以免产生与治理无关的噪声。
      reportUnusedDisableDirectives: 'off',
    },
    rules: {
      // 历史代码收敛优先于风格统一：先把真缺陷与三条治理规则变成 error。
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      // 全仓 61 处存量空 catch 都是“尽力而为”的吞错点（剪贴板、指针捕获、
      // 可选清理等），逐个补注释只会制造噪声；保留 no-empty 拦截非 catch 空块。
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  // 未登记在历史清单中的文件：全部治理规则硬拦截。
  {
    files: SOURCE_FILES,
    ignores: [...TEST_FILES, ...USE_EFFECT_HISTORY_FILES, ...TIMER_HISTORY_FILES],
    rules: {
      'no-restricted-imports': tauriImportRestriction,
      'no-restricted-syntax': [
        ...useEffectSyntaxRestriction,
        ...timerSyntaxRestriction.slice(1),
        ...streamingStutterSyntaxRestriction,
      ],
    },
  },
  // 只有 useEffect 历史：useEffect 放行，定时器、Tauri 隔离与流式防卡顿继续硬拦截。
  {
    files: ONLY_USE_EFFECT_HISTORY_FILES,
    rules: {
      'no-restricted-imports': tauriImportRestriction,
      'no-restricted-syntax': [...timerSyntaxRestriction, ...streamingStutterSyntaxRestriction],
    },
  },
  // 只有定时器历史：定时器放行，useEffect、Tauri 隔离与流式防卡顿继续硬拦截。
  {
    files: ONLY_TIMER_HISTORY_FILES,
    rules: {
      'no-restricted-imports': tauriImportRestriction,
      'no-restricted-syntax': [...useEffectSyntaxRestriction, ...streamingStutterSyntaxRestriction],
    },
  },
  // 两类历史都有：保留 Tauri 隔离与流式防卡顿硬拦截。
  {
    files: BOTH_HISTORY_FILES,
    rules: {
      'no-restricted-imports': tauriImportRestriction,
      'no-restricted-syntax': ['error', ...streamingStutterSyntaxRestriction],
    },
  },
  // Windows 文件名净化必须剔除 \u0000-\u001F 控制字符，这是刻意为之的合法正则。
  {
    files: ['src/domain/storageKeys.ts'],
    rules: {
      'no-control-regex': 'off',
    },
  },
  // 受控 Tauri 适配层只豁免 @tauri-apps/* 导入，其余治理规则照常。
  {
    files: CONTROLLED_TAURI_FILES,
    rules: {
      'no-restricted-imports': 'off',
    },
  },
)
