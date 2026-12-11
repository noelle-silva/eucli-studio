// 契约·流式全局卡顿防回退门禁（全仓 AST 级静态拦截）。
//
// 背景：在 AI 开始输出思维链与首次工具调用到达时，以下六类错误写法会直接引发
// 整棵应用树同步卡顿（在输入框持续按住按键会明显顿一下）：
//   1. 视窗层在 render 体内裸调 resolveColorThemePreview / getColorThemeColors /
//      createStudioMuiTheme，导致自定义导入主题每次渲染都新建 MUI Theme，击穿
//      ThemeProvider / GlobalStyles；
//   2. 全仓任何 useMemo 依赖数组包含 updatedAt，导致流式时间戳推进时重建分支兄弟
//      数组或视图结构，击穿全部历史 MessageRow 的 memo；
//   3. App 或输入区把易变的整份 activeChat 对象传入 ComposerSurface / ChatComposer，
//      导致内核 session.change 对账会话时把输入区连带重渲染；
//   4. App 根的 useStickFollow 同步 React state，滚动消息区触发整棵应用根重渲染；
//   5. useStickFollow.schedulePin 在提交期同步读 DOM 布局属性，触发强制同步排版；
//   6. App.tsx 顶层 <ShellFrame> 或 OverlaySurface 挂载的常驻表面/侧栏/弹窗未用
//      React.memo 包裹，关闭态跟随父级重渲染空转。
//
// 本契约基于全仓源码扫描器（loadContractSourceFiles）与 TypeScript AST 直接扫描，
// 不依赖写死的旧文件名或弹窗清单，任何新增文件/新弹窗一旦引入上述坏写法立即红灯。
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import * as ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  formatLocations,
  loadContractSourceFiles,
  type ContractSourceFile,
  type ContractSourceLocation,
} from '../../testing/sourceContractScan'

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

const THEME_MEMO_REQUIRED_CALLS = new Set([
  'resolveColorThemePreview',
  'getColorThemeColors',
  'createStudioMuiTheme',
])

const LAYOUT_FORCING_DOM_PROPS = new Set([
  'scrollTop',
  'scrollHeight',
  'clientHeight',
  'offsetHeight',
  'offsetTop',
  'getBoundingClientRect',
])

function toPosix(path: string): string {
  return path.split('\\').join('/')
}

function parseContractFile(file: ContractSourceFile): ts.SourceFile {
  const kind = file.relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  return ts.createSourceFile(file.relPath, file.text, ts.ScriptTarget.Latest, true, kind)
}

function parseRelPath(relPath: string): { file: ContractSourceFile; source: ts.SourceFile } {
  const fullPath = resolve(APP_ROOT, relPath)
  const text = readFileSync(fullPath, 'utf8')
  const file: ContractSourceFile = { relPath: toPosix(relPath), text }
  return { file, source: parseContractFile(file) }
}

function locateNode(file: ContractSourceFile, source: ts.SourceFile, node: ts.Node): ContractSourceLocation {
  const pos = source.getLineAndCharacterOfPosition(node.getStart(source))
  const lineText = file.text.split(/\r?\n/)[pos.line] || ''
  return {
    relPath: file.relPath,
    line: pos.line + 1,
    column: pos.character + 1,
    snippet: lineText.trim(),
  }
}

function isCallNamed(node: ts.CallExpression, name: string): boolean {
  const expr = node.expression
  if (ts.isIdentifier(expr)) return expr.text === name
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text === name
  return false
}

function callNameOf(node: ts.CallExpression): string | null {
  const expr = node.expression
  if (ts.isIdentifier(expr)) return expr.text
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text
  return null
}

function hasAncestorCall(node: ts.Node, name: string): boolean {
  let cur: ts.Node | undefined = node.parent
  while (cur) {
    if (ts.isCallExpression(cur) && isCallNamed(cur, name)) return true
    cur = cur.parent
  }
  return false
}

function collectMatchingCalls(source: ts.SourceFile, name: string): ts.CallExpression[] {
  const out: ts.CallExpression[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isCallNamed(node, name)) out.push(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return out
}

function resolveRelativeTsModule(fromRelPath: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null
  const baseDir = dirname(resolve(APP_ROOT, fromRelPath))
  const candidateBase = resolve(baseDir, specifier)
  const candidates = [
    `${candidateBase}.tsx`,
    `${candidateBase}.ts`,
    resolve(candidateBase, 'index.tsx'),
    resolve(candidateBase, 'index.ts'),
  ]
  for (const fullPath of candidates) {
    if (existsSync(fullPath)) return toPosix(relative(APP_ROOT, fullPath))
  }
  return null
}

type LocalImportBinding = {
  relPath: string
  exportName: string
}

function collectLocalImports(relPath: string, source: ts.SourceFile): Map<string, LocalImportBinding> {
  const map = new Map<string, LocalImportBinding>()
  for (const stmt of source.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
    const clause = stmt.importClause
    if (!clause || clause.isTypeOnly) continue
    const resolved = resolveRelativeTsModule(relPath, stmt.moduleSpecifier.text)
    if (!resolved) continue
    if (clause.name) {
      map.set(clause.name.text, { relPath: resolved, exportName: 'default' })
    }
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const spec of clause.namedBindings.elements) {
        if (spec.isTypeOnly) continue
        const localName = spec.name.text
        const exportName = spec.propertyName ? spec.propertyName.text : spec.name.text
        map.set(localName, { relPath: resolved, exportName })
      }
    }
  }
  return map
}

function collectJsxLocalComponents(
  rootNode: ts.Node,
  imports: Map<string, LocalImportBinding>,
): Array<{ tagName: string; binding: LocalImportBinding }> {
  const seen = new Set<string>()
  const out: Array<{ tagName: string; binding: LocalImportBinding }> = []
  const recordTag = (tag: ts.JsxTagNameExpression) => {
    if (!ts.isIdentifier(tag)) return
    const name = tag.text
    if (!/^[A-Z]/.test(name)) return
    const binding = imports.get(name)
    if (!binding) return
    const key = `${binding.relPath}::${binding.exportName}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ tagName: name, binding })
  }
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      recordTag(node.tagName)
    }
    ts.forEachChild(node, visit)
  }
  visit(rootNode)
  return out
}

function isMemoCallExpression(expr: ts.Expression | undefined): boolean {
  if (!expr) return false
  if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) {
    return isMemoCallExpression(expr.expression)
  }
  return ts.isCallExpression(expr) && isCallNamed(expr, 'memo')
}

function exportedComponentWrappedInMemo(relPath: string, exportName: string): boolean {
  const { source } = parseRelPath(relPath)
  const localMemoNames = new Set<string>()
  let found = false

  for (const stmt of source.statements) {
    if (ts.isVariableStatement(stmt)) {
      const isExported = !!stmt.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue
        const isMemo = isMemoCallExpression(decl.initializer)
        if (isMemo) localMemoNames.add(decl.name.text)
        if (isExported && decl.name.text === exportName && isMemo) {
          found = true
        }
      }
    }
    if (exportName === 'default' && ts.isExportAssignment(stmt)) {
      if (isMemoCallExpression(stmt.expression)) found = true
      if (ts.isIdentifier(stmt.expression) && localMemoNames.has(stmt.expression.text)) found = true
    }
    if (ts.isExportDeclaration(stmt) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const spec of stmt.exportClause.elements) {
        const exportedAs = spec.name.text
        const localName = spec.propertyName ? spec.propertyName.text : spec.name.text
        if (exportedAs === exportName && localMemoNames.has(localName)) found = true
      }
    }
  }
  return found
}

function findFirstJsxElementNamed(root: ts.Node, tagName: string): ts.JsxElement | null {
  let matched: ts.JsxElement | null = null
  const visit = (node: ts.Node) => {
    if (matched) return
    if (
      ts.isJsxElement(node) &&
      ts.isIdentifier(node.openingElement.tagName) &&
      node.openingElement.tagName.text === tagName
    ) {
      matched = node
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(root)
  return matched
}

function findExportedFunctionNamed(source: ts.SourceFile, name: string): ts.FunctionDeclaration | null {
  for (const stmt of source.statements) {
    if (
      ts.isFunctionDeclaration(stmt) &&
      stmt.name?.text === name &&
      stmt.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      return stmt
    }
  }
  return null
}

function findVariableDeclNamed(source: ts.SourceFile, name: string): ts.VariableDeclaration | null {
  for (const stmt of source.statements) {
    if (!ts.isVariableStatement(stmt)) continue
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === name) return decl
    }
  }
  return null
}

function findReturnExpression(node: ts.Node): ts.Expression | null {
  let matched: ts.Expression | null = null
  const visit = (cur: ts.Node) => {
    if (matched) return
    // 不钻入嵌套函数体内部，只找当前组件顶层的 return JSX。
    if (cur !== node && (ts.isFunctionLike(cur) && !ts.isCallExpression(cur))) return
    if (ts.isReturnStatement(cur) && cur.expression) {
      matched = cur.expression
      return
    }
    ts.forEachChild(cur, visit)
  }
  visit(node)
  return matched
}

const FORBIDDEN_ROOT_HOT_HOOKS = new Set([
  'useSessionRunObservations',
  'useFavoriteFolders',
  'useChatMessageIndex',
  'useChatMessageView',
  'useSessionSwitch',
  'useChatTree',
  'useChatSending',
  'useMessageActions',
  'useStickFollow',
  'useComposerTools',
])

const FORBIDDEN_ROOT_SCOPE_BUILDERS = new Set([
  'runCards',
  'chatList',
  'session',
  'navigation',
  'composer',
  'messageRefreshScope',
])

const ALLOWED_ROOT_SUBSCRIPTION_ARGS = new Set([
  'refreshScopes.appData()',
  'refreshScopes.settings()',
  'APP_ROOT_REFRESH_SCOPES',
])

describe('契约·流式全局卡顿防回退门禁（全仓 AST 扫描）', () => {
  const allSrcFiles = loadContractSourceFiles()
  const uiAndStudioFiles = allSrcFiles.filter(
    (file) => file.relPath.startsWith('src/ui/') || file.relPath.startsWith('src/studio/'),
  )

  it('扫描器能读到全仓生产源码（防止路径失效后静默通过）', () => {
    expect(allSrcFiles.length).toBeGreaterThan(300)
    expect(uiAndStudioFiles.length).toBeGreaterThan(100)
  })

  it('全仓视窗层（src/ui 与 src/studio）主题解析与 MUI Theme 构造必须位于 useMemo 内，不得在 render 体裸调', () => {
    const violations: ContractSourceLocation[] = []
    const appCallsSeen = new Set<string>()

    for (const file of uiAndStudioFiles) {
      const source = parseContractFile(file)
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node)) {
          const name = callNameOf(node)
          if (name && THEME_MEMO_REQUIRED_CALLS.has(name)) {
            if (file.relPath === 'src/ui/App.tsx') appCallsSeen.add(name)
            if (!hasAncestorCall(node, 'useMemo')) {
              violations.push(locateNode(file, source, node))
            }
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }

    for (const fnName of THEME_MEMO_REQUIRED_CALLS) {
      expect(appCallsSeen.has(fnName), `App.tsx 应包含 ${fnName} 调用（如已重命名请同步更新契约）`).toBe(true)
    }
    expect(
      violations,
      '发现位于 useMemo 之外的主题解析 / MUI Theme 构造调用（会导致自定义主题每次渲染重建 ThemeProvider 与 GlobalStyles）：\n' +
        formatLocations(violations),
    ).toEqual([])
  })

  it('全仓生产源码的 useMemo 依赖数组不得包含 updatedAt', () => {
    const violations: ContractSourceLocation[] = []

    for (const file of allSrcFiles) {
      const source = parseContractFile(file)
      const memoCalls = collectMatchingCalls(source, 'useMemo')
      for (const call of memoCalls) {
        const depsArg = call.arguments[1]
        if (!depsArg) continue
        const scanDeps = (node: ts.Node) => {
          if (ts.isIdentifier(node) && node.text === 'updatedAt') {
            violations.push(locateNode(file, source, node))
            return
          }
          ts.forEachChild(node, scanDeps)
        }
        scanDeps(depsArg)
      }
    }

    expect(
      violations,
      '发现 useMemo 依赖数组包含 updatedAt（流式时间戳推进会击穿下游 memo 边界，请改用结构集合/版本键）：\n' +
        formatLocations(violations),
    ).toEqual([])
  })

  it('ComposerSurface / ChatComposer 两侧契约均不得接收易变的整份 activeChat 对象', () => {
    // 1) App.tsx 构造的 composerProps 只能传原始布尔 hasActiveChat。
    const { source: app } = parseRelPath('src/ui/App.tsx')
    let composerPropsInit: ts.Node | null = null
    const findComposerProps = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'composerProps') {
        composerPropsInit = node.initializer || null
      }
      ts.forEachChild(node, findComposerProps)
    }
    findComposerProps(app)
    expect(composerPropsInit, '未找到 App.tsx 中的 composerProps 定义').not.toBeNull()
    const composerPropsText = composerPropsInit!.getText(app)
    expect(composerPropsText).toContain('hasActiveChat')
    expect(
      composerPropsText,
      'composerProps 不得传递整份 activeChat 对象（请改用原始布尔 hasActiveChat）',
    ).not.toMatch(/\bactiveChat\b(?!Id|TargetId)/)

    // 2) 全仓 JSX 调用点不得把 activeChat prop 传给 ComposerSurface / ChatComposer。
    const jsxViolations: ContractSourceLocation[] = []
    for (const file of uiAndStudioFiles) {
      const source = parseContractFile(file)
      const visit = (node: ts.Node) => {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          if (
            ts.isIdentifier(node.tagName) &&
            (node.tagName.text === 'ComposerSurface' || node.tagName.text === 'ChatComposer')
          ) {
            for (const attr of node.attributes.properties) {
              if (ts.isJsxAttribute(attr) && ts.isIdentifier(attr.name) && attr.name.text === 'activeChat') {
                jsxViolations.push(locateNode(file, source, attr))
              }
            }
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
    expect(
      jsxViolations,
      '发现给 ComposerSurface / ChatComposer 传递 activeChat 属性：\n' + formatLocations(jsxViolations),
    ).toEqual([])

    // 3) 接收侧类型签名不得重新引入 activeChat 属性。
    const propTypeViolations: ContractSourceLocation[] = []
    for (const relPath of [
      'src/ui/composer/ChatComposer.tsx',
      'src/ui/composer/composerToolEntries.tsx',
      'src/ui/surfaces/ComposerSurface.tsx',
    ]) {
      const { file, source } = parseRelPath(relPath)
      const visit = (node: ts.Node) => {
        if (ts.isPropertySignature(node) && ts.isIdentifier(node.name) && node.name.text === 'activeChat') {
          propTypeViolations.push(locateNode(file, source, node))
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
    expect(
      propTypeViolations,
      '输入区组件 props 类型不得重新引入 activeChat（请使用原始布尔 hasActiveChat）：\n' +
        formatLocations(propTypeViolations),
    ).toEqual([])
  })

  it('App.tsx 中的 useStickFollow 必须关闭 React state 同步（trackFollowingState: false）', () => {
    const { source: app } = parseRelPath('src/ui/App.tsx')
    const calls = collectMatchingCalls(app, 'useStickFollow')
    expect(calls.length).toBe(1)
    const argText = calls[0].arguments[0]?.getText(app) || ''
    expect(
      argText,
      'App.tsx 中的 useStickFollow 必须设置 trackFollowingState: false，避免滚动消息区触发整棵应用根重渲染',
    ).toMatch(/trackFollowingState\s*:\s*false/)
  })

  it('useStickFollow.schedulePin 不得在 requestAnimationFrame 之前同步读取 DOM 布局属性', () => {
    const { source } = parseRelPath('src/ui/scroll/useStickFollow.ts')
    let schedulePinDecl: ts.VariableDeclaration | null = null
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'schedulePin') {
        schedulePinDecl = node
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    expect(schedulePinDecl, '未找到 schedulePin 定义').not.toBeNull()

    const syncLayoutReads: string[] = []
    const scanSync = (node: ts.Node) => {
      // requestAnimationFrame 回调内部属于下一帧，不在同步提交期。
      if (ts.isCallExpression(node) && isCallNamed(node, 'requestAnimationFrame')) return
      if (ts.isPropertyAccessExpression(node) && LAYOUT_FORCING_DOM_PROPS.has(node.name.text)) {
        // 允许读取缓存对象 geometryRef.current?.scrollTop，禁止直接读 DOM 节点几何属性。
        const exprText = node.expression.getText(source)
        if (!exprText.includes('geometryRef')) {
          syncLayoutReads.push(node.getText(source))
        }
      }
      ts.forEachChild(node, scanSync)
    }
    scanSync(schedulePinDecl!)
    expect(
      syncLayoutReads,
      `schedulePin 在 rAF 前同步读取了 DOM 布局属性（${syncLayoutReads.join(', ')}），会在 useLayoutEffect 提交期触发强制排版`,
    ).toEqual([])
  })

  it('【终极架构铁律】冷壳层顶层 AiChatApp 严禁订阅高频流式/会话/列表/运行卡/导航地址或挂载热工作区 hook', () => {
    const { source: appSource } = parseRelPath('src/ui/App.tsx')
    const aiChatAppFn = findExportedFunctionNamed(appSource, 'AiChatApp')
    expect(aiChatAppFn, '未找到导出的 AiChatApp 根组件').not.toBeNull()

    const workspaceShellDecl = findVariableDeclNamed(appSource, 'ChatWorkspaceShell')
    expect(workspaceShellDecl, '未找到热工作区组件 ChatWorkspaceShell').not.toBeNull()
    expect(
      isMemoCallExpression(workspaceShellDecl!.initializer),
      'ChatWorkspaceShell 必须用 React.memo 包裹，隔离冷壳层与热工作区',
    ).toBe(true)

    const seenRootSubscriptions: string[] = []
    const forbiddenRootCalls: string[] = []

    const visitRoot = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const name = callNameOf(node)
        if (name === 'useScopedUiVersion' || name === 'useScopedUiVersions') {
          const scopeArgText = node.arguments[1]?.getText(appSource).trim() || ''
          seenRootSubscriptions.push(scopeArgText)
          if (!ALLOWED_ROOT_SUBSCRIPTION_ARGS.has(scopeArgText)) {
            forbiddenRootCalls.push(`${name}(..., ${scopeArgText})`)
          }
        }
        if (name && FORBIDDEN_ROOT_HOT_HOOKS.has(name)) {
          forbiddenRootCalls.push(name)
        }
        if (name && FORBIDDEN_ROOT_SCOPE_BUILDERS.has(name)) {
          forbiddenRootCalls.push(node.expression.getText(appSource))
        }
      }
      ts.forEachChild(node, visitRoot)
    }
    visitRoot(aiChatAppFn!)

    expect(
      forbiddenRootCalls,
      '冷壳层顶层 AiChatApp 出现了禁止的高频流式订阅或热工作区 hook（会导致 AI 输出期间整壳被唤醒）：\n  ' +
        forbiddenRootCalls.join('\n  '),
    ).toEqual([])
    expect(new Set(seenRootSubscriptions)).toEqual(ALLOWED_ROOT_SUBSCRIPTION_ARGS)
  })

  it('自动解析 App.tsx（ShellFrame + ChatWorkspaceShell）与 OverlaySurface 挂载的全部本地组件，全部必须用 React.memo 包裹', () => {
    const { source: appSource } = parseRelPath('src/ui/App.tsx')
    const appImports = collectLocalImports('src/ui/App.tsx', appSource)
    const shellFrameNode = findFirstJsxElementNamed(appSource, 'ShellFrame')
    expect(shellFrameNode, '未找到 App.tsx 中的 <ShellFrame> 根节点').not.toBeNull()
    const shellComponents = collectJsxLocalComponents(shellFrameNode!, appImports)

    const workspaceShellDecl = findVariableDeclNamed(appSource, 'ChatWorkspaceShell')
    expect(workspaceShellDecl, '未找到 ChatWorkspaceShell 定义').not.toBeNull()
    const workspaceMemoArg =
      workspaceShellDecl?.initializer && ts.isCallExpression(workspaceShellDecl.initializer)
        ? workspaceShellDecl.initializer.arguments[0]
        : null
    const workspaceReturnExpr = workspaceMemoArg ? findReturnExpression(workspaceMemoArg) : null
    expect(workspaceReturnExpr, '未找到 ChatWorkspaceShell 的返回 JSX').not.toBeNull()
    const workspaceComponents = collectJsxLocalComponents(workspaceReturnExpr!, appImports)

    const { source: overlaySource } = parseRelPath('src/ui/surfaces/OverlaySurface.tsx')
    const overlayImports = collectLocalImports('src/ui/surfaces/OverlaySurface.tsx', overlaySource)
    const overlayComponents = collectJsxLocalComponents(overlaySource, overlayImports)

    const discovered = [...shellComponents, ...workspaceComponents, ...overlayComponents]
    // 防回归自检：ShellFrame 下当前有 9 个（ShellFrame + 8 个弹窗），ChatWorkspaceShell 下有 6 个，OverlaySurface 下有 9 个。
    expect(shellComponents.length).toBeGreaterThanOrEqual(9)
    expect(workspaceComponents.length).toBeGreaterThanOrEqual(6)
    expect(overlayComponents.length).toBeGreaterThanOrEqual(8)

    const missingMemo: string[] = []
    for (const item of discovered) {
      if (!exportedComponentWrappedInMemo(item.binding.relPath, item.binding.exportName)) {
        missingMemo.push(`${item.tagName} (${item.binding.relPath}#${item.binding.exportName})`)
      }
    }
    expect(
      missingMemo,
      '以下挂载在冷壳层、热工作区或 OverlaySurface 的常驻表面/侧栏/弹窗未用 React.memo 包裹，关闭态会随父级重渲染空转：\n  ' +
        missingMemo.join('\n  '),
    ).toEqual([])
  })

  it('src/ui/surfaces/ 下全部表面组件文件均必须以 React.memo 导出', () => {
    const surfaceFiles = uiAndStudioFiles.filter((file) => /^src\/ui\/surfaces\/[^/]+\.tsx$/.test(file.relPath))
    expect(surfaceFiles.length).toBeGreaterThanOrEqual(6)

    const missingMemo: string[] = []
    for (const file of surfaceFiles) {
      const exportName = file.relPath.slice(file.relPath.lastIndexOf('/') + 1, -'.tsx'.length)
      if (!exportedComponentWrappedInMemo(file.relPath, exportName)) {
        missingMemo.push(`${file.relPath}#${exportName}`)
      }
    }
    expect(
      missingMemo,
      '以下表面组件未用 React.memo 导出：\n  ' + missingMemo.join('\n  '),
    ).toEqual([])
  })

  it('eslint.config.mjs 必须对问题写法实时报错（含历史白名单文件与新增文件）', async () => {
    const eslint = new ESLint({ cwd: APP_ROOT })
    const cases: Array<{ label: string; filePath: string; code: string; expectError: RegExp | null }> = [
      {
        label: 'App.tsx 中 useMemo 依赖 updatedAt',
        filePath: 'src/ui/App.tsx',
        code: 'import * as React from "react"\nexport function X(chat: any) { return React.useMemo(() => chat, [chat.updatedAt]) }\n',
        expectError: /updatedAt/,
      },
      {
        label: '新增 hook 中 useMemo 依赖 updatedAt',
        filePath: 'src/ui/hooks/useSampleGuard.ts',
        code: 'import { useMemo } from "react"\nexport function X(chat: any) { return useMemo(() => chat, [chat?.updatedAt]) }\n',
        expectError: /updatedAt/,
      },
      {
        label: 'useMemo 之外裸调 createStudioMuiTheme',
        filePath: 'src/ui/App.tsx',
        code: 'declare function createStudioMuiTheme(a: any): any\nexport function X(a: any) { return createStudioMuiTheme(a) }\n',
        expectError: /useMemo 之外裸调/,
      },
      {
        label: 'useMemo 之内调用 createStudioMuiTheme 应放行',
        filePath: 'src/ui/App.tsx',
        code: 'import * as React from "react"\ndeclare function createStudioMuiTheme(a: any): any\nexport function X(a: any) { return React.useMemo(() => createStudioMuiTheme(a), [a]) }\n',
        expectError: null,
      },
      {
        label: '向 ComposerSurface 传递 activeChat 属性',
        filePath: 'src/ui/App.tsx',
        code: 'declare const ComposerSurface: any\nexport function X(chat: any) { return <ComposerSurface activeChat={chat} /> }\n',
        expectError: /activeChat/,
      },
    ]

    for (const item of cases) {
      const [result] = await eslint.lintText(item.code, { filePath: item.filePath })
      const messages = result.messages.map((m) => m.message)
      if (item.expectError === null) {
        expect(messages, `${item.label} 不应触发 ESLint 报错`).toEqual([])
      } else {
        expect(
          messages.some((m) => item.expectError!.test(m)),
          `${item.label} 未被 eslint.config.mjs 拦截，实际输出：${JSON.stringify(messages)}`,
        ).toBe(true)
      }
    }
  })
})
