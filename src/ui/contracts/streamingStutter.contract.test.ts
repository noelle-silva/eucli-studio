// 契约·流式全局卡顿防回退门禁（AST 级静态拦截）。
//
// 背景：在 AI 开始输出思维链与首次工具调用到达时，以下六类错误写法会直接引发
// 整棵应用树同步卡顿（在输入框持续按住按键会明显顿一下）：
//   1. App 根在 render 体内裸调 resolveColorThemePreview / createStudioMuiTheme，
//      导致自定义导入主题每次渲染都新建 MUI Theme，击穿 ThemeProvider / GlobalStyles；
//   2. useChatMessageIndex / useChatMessageView 把 chat.updatedAt 放进拓扑 useMemo 依赖，
//      导致每次时间戳推进都重建 branchSiblings 数组，击穿所有历史 MessageRow 的 memo；
//   3. App 把易变的整份 activeChat 对象塞给 ComposerSurface，导致后台 session.change
//      合并会话时把输入区连带重渲染；
//   4. App 根的 useStickFollow 同步 React state，滚动消息区触发整棵应用根重渲染；
//   5. useStickFollow.schedulePin 在提交期同步读 el.scrollTop，触发强制同步排版；
//   6. SidebarBPanel 或 App 级常驻弹窗未用 React.memo 包裹，跟随 App 根每次重渲染空转。
//
// 本契约用 TypeScript AST 直接扫描源码，一旦上述坏写法回流立即在单测期拦截。
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as ts from 'typescript'
import { describe, expect, it } from 'vitest'

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function parseSource(relPath: string): ts.SourceFile {
  const fullPath = resolve(APP_ROOT, relPath)
  const text = readFileSync(fullPath, 'utf8')
  const kind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  return ts.createSourceFile(relPath, text, ts.ScriptTarget.Latest, true, kind)
}

function isCallNamed(node: ts.CallExpression, name: string): boolean {
  const expr = node.expression
  if (ts.isIdentifier(expr)) return expr.text === name
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text === name
  return false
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

function exportedComponentWrappedInMemo(relPath: string, exportName: string): boolean {
  const source = parseSource(relPath)
  let found = false
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableStatement(node) &&
      node.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      for (const decl of node.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.name.text === exportName &&
          decl.initializer &&
          ts.isCallExpression(decl.initializer) &&
          isCallNamed(decl.initializer, 'memo')
        ) {
          found = true
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

describe('契约·流式全局卡顿防回退门禁', () => {
  it('App.tsx 中的主题解析与 MUI Theme 构造必须位于 useMemo 内，不得在 render 体裸调', () => {
    const app = parseSource('src/ui/App.tsx')
    for (const fnName of ['resolveColorThemePreview', 'getColorThemeColors', 'createStudioMuiTheme']) {
      const calls = collectMatchingCalls(app, fnName)
      expect(calls.length, `App.tsx 应包含 ${fnName} 调用`).toBeGreaterThan(0)
      for (const call of calls) {
        expect(
          hasAncestorCall(call, 'useMemo'),
          `App.tsx 中 ${fnName} 未包裹在 useMemo 内，自定义主题会在每次 App 重渲染时重建 ThemeProvider 与 GlobalStyles`,
        ).toBe(true)
      }
    }
  })

  it('useChatMessageIndex 与 useChatMessageView 的 useMemo 依赖数组不得出现 updatedAt', () => {
    for (const relPath of ['src/ui/hooks/useChatMessageIndex.ts', 'src/ui/hooks/useChatMessageView.ts']) {
      const source = parseSource(relPath)
      const memoCalls = collectMatchingCalls(source, 'useMemo')
      expect(memoCalls.length).toBeGreaterThan(0)
      for (const call of memoCalls) {
        const depsArg = call.arguments[1]
        if (!depsArg) continue
        const depsText = depsArg.getText(source)
        expect(
          depsText,
          `${relPath} 的 useMemo 依赖数组包含 updatedAt，会导致流式时间戳推进时重建分支兄弟数组并击穿全部历史 MessageRow memo`,
        ).not.toMatch(/\bupdatedAt\b/)
      }
    }
  })

  it('App.tsx 传给 ComposerSurface 的 composerProps 不得携带易变对象 activeChat', () => {
    const app = parseSource('src/ui/App.tsx')
    let composerPropsInit: ts.Node | null = null
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'composerProps') {
        composerPropsInit = node.initializer || null
      }
      ts.forEachChild(node, visit)
    }
    visit(app)
    expect(composerPropsInit, '未找到 App.tsx 中的 composerProps 定义').not.toBeNull()
    const text = composerPropsInit!.getText(app)
    expect(text).toContain('hasActiveChat')
    expect(
      text,
      'composerProps 不得传递整份 activeChat 对象（请改用原始布尔 hasActiveChat），避免后台快照合并时把输入区连带重渲染',
    ).not.toMatch(/\bactiveChat\b(?!Id|TargetId)/)
  })

  it('App.tsx 中的 useStickFollow 必须关闭 React state 同步（trackFollowingState: false）', () => {
    const app = parseSource('src/ui/App.tsx')
    const calls = collectMatchingCalls(app, 'useStickFollow')
    expect(calls.length).toBe(1)
    const argText = calls[0].arguments[0]?.getText(app) || ''
    expect(
      argText,
      'App.tsx 中的 useStickFollow 必须设置 trackFollowingState: false，避免滚动消息区触发整棵应用根重渲染',
    ).toMatch(/trackFollowingState\s*:\s*false/)
  })

  it('useStickFollow.schedulePin 不得在 requestAnimationFrame 之前同步读取 scrollTop', () => {
    const source = parseSource('src/ui/scroll/useStickFollow.ts')
    let schedulePinDecl: ts.VariableDeclaration | null = null
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'schedulePin') {
        schedulePinDecl = node
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    expect(schedulePinDecl, '未找到 schedulePin 定义').not.toBeNull()

    const syncScrollTopReads: string[] = []
    const scanSync = (node: ts.Node) => {
      // requestAnimationFrame 回调内部属于下一帧，不在同步提交期。
      if (ts.isCallExpression(node) && isCallNamed(node, 'requestAnimationFrame')) return
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'scrollTop') {
        // 允许读取缓存对象 geometryRef.current?.scrollTop，只禁止直接读 DOM 节点 el.scrollTop。
        const exprText = node.expression.getText(source)
        if (!exprText.includes('geometryRef')) {
          syncScrollTopReads.push(node.getText(source))
        }
      }
      ts.forEachChild(node, scanSync)
    }
    scanSync(schedulePinDecl!)
    expect(
      syncScrollTopReads,
      `schedulePin 在 rAF 前同步读取了 DOM scrollTop（${syncScrollTopReads.join(', ')}），会在 useLayoutEffect 提交期触发强制排版`,
    ).toEqual([])
  })

  it('SidebarBPanel 与全部 App 级常驻弹窗必须用 React.memo 包裹，关闭态不得跟随 App 根空转', () => {
    const guardedComponents: Array<[string, string]> = [
      ['src/ui/components/SidebarBPanel.tsx', 'SidebarBPanel'],
      ['src/ui/dialogs/ProvidersDialog.tsx', 'ProvidersDialog'],
      ['src/ui/dialogs/RoleDialog.tsx', 'RoleDialog'],
      ['src/ui/dialogs/GroupDialog.tsx', 'GroupDialog'],
      ['src/ui/dialogs/WorkspaceDialog.tsx', 'WorkspaceDialog'],
      ['src/ui/dialogs/ToolWorkDirectoryPromptDialog.tsx', 'ToolWorkDirectoryPromptDialog'],
      ['src/ui/dialogs/ConfirmDialog.tsx', 'ConfirmDialog'],
      ['src/ui/dialogs/MermaidDialog.tsx', 'MermaidDialog'],
      ['src/ui/dialogs/ImageDialog.tsx', 'ImageDialog'],
    ]
    for (const [relPath, exportName] of guardedComponents) {
      expect(
        exportedComponentWrappedInMemo(relPath, exportName),
        `${relPath} 的 ${exportName} 必须用 React.memo 包裹，避免流式/列表刷新穿透 App 根后引发整壳空转`,
      ).toBe(true)
    }
  })
})
