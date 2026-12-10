#!/usr/bin/env node
// verify-ui-property：eucli-studio 轻量档界面随机交互属性探索原子。
//
// 外层模式：准备真实 backend-go 侧车，交给 eucli-inst 托管轻量档实例，
// 结束后核验零污染、租约回收与留证报告；内层模式（--inner）运行在租约上下文内，
// 用无头 playwright-cli 按确定性伪随机序列驱动连接窗口，逐步校验硬不变量。
//
// 任何一步违背不变量都会立即打印最小复现种子、完整动作轨迹与复现命令，
// 截取故障图并以非 0 退出；全程零弹窗、零源码工作区污染，退出必定关闭浏览器会话。

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const SCRIPT_DIR = path.dirname(SCRIPT_PATH)
// 从 .dev-tools/general-verification-tools/verify-ui-property/ 上溯 3 级即仓库根。
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..', '..')
const MANIFEST_PATH = path.join(REPO_ROOT, 'launch', 'eucli-inst.toml')
const REPO_RELATIVE_SCRIPT = path.relative(REPO_ROOT, SCRIPT_PATH).split(path.sep).join('/')

const DEFAULT_SEED = 20261210
const DEFAULT_STEPS = 24
const MAX_STEPS = 500

const POLL_INTERVAL_MS = 250
const FORM_READY_TIMEOUT_MS = 20000
const PLAYWRIGHT_TIMEOUT_MS = 120000
const CLOSE_TIMEOUT_MS = 30000
const SHORT_STATE_TIMEOUT_MS = 5000

const INITIAL_VIEWPORT = [1280, 800]
const VIEWPORTS = [
  [1280, 800],
  [960, 640],
  [720, 540],
  [1440, 900],
]
const PRESS_KEYS = ['Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'Home', 'End']

const IS_WINDOWS = process.platform === 'win32'
const CONSOLE_ERROR_LINE_PATTERN = /^\[ERROR\]/

// Emotion 在开发服务器的页面装载阶段会输出 SSR 伪类安全提示。
// 它与本工具的交互动作无关，且只在开发构建出现，属于已知噪声；其余 error 一律不放行。
const EXPECTED_CONSOLE_NOISE_PATTERNS = [
  /The pseudo class ":nth-child" is potentially unsafe when doing server-side rendering/,
]

// 动作空间与权重：reload_page 权重最低，只用于覆盖页面重建路径。
const ACTIONS = [
  { name: 'fill_url', weight: 22 },
  { name: 'fill_key', weight: 20 },
  { name: 'toggle_key_visibility', weight: 13 },
  { name: 'focus_and_key', weight: 15 },
  { name: 'resize_viewport', weight: 15 },
  { name: 'reload_page', weight: 5 },
]
const ACTION_TOTAL_WEIGHT = ACTIONS.reduce((sum, action) => sum + action.weight, 0)

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

function log(message) {
  process.stdout.write(`[verify-ui-property] ${message}\n`)
}

function warn(message) {
  process.stderr.write(`[verify-ui-property] ${message}\n`)
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function errorText(error) {
  return String(error?.message || error || '未知错误')
}

function compactOutput(text, limit = 4000) {
  const value = String(text || '').trim()
  return value.length > limit ? `${value.slice(0, limit)}…（已截断）` : value
}

async function pollUntil(description, probe, options = {}) {
  const timeoutMs = options.timeoutMs ?? FORM_READY_TIMEOUT_MS
  const intervalMs = options.intervalMs ?? POLL_INTERVAL_MS
  const deadline = Date.now() + timeoutMs
  let lastObservation = null

  while (Date.now() <= deadline) {
    try {
      const observation = await probe()
      lastObservation = observation
      if (observation?.done) return observation.value
    } catch (error) {
      lastObservation = { error: errorText(error) }
    }
    await delay(intervalMs)
  }

  throw new Error(`等待「${description}」超时（${timeoutMs}ms）；最后一次观测：${compactOutput(JSON.stringify(lastObservation))}`)
}

function writeJsonFile(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function readJsonFile(filePath, description) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch (error) {
    throw new Error(`读取${description}失败（${filePath}）：${errorText(error)}`)
  }
}

function firstMatch(text, pattern) {
  const match = String(text || '').match(pattern)
  return match ? String(match[1] || '').trim() : ''
}

// ---------------------------------------------------------------------------
// 确定性伪随机：Mulberry32，只由 --seed 驱动，不读时钟
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function randomInt(random, upperExclusive) {
  return Math.floor(random() * upperExclusive)
}

function pickOne(random, values) {
  return values[randomInt(random, values.length)]
}

// ---------------------------------------------------------------------------
// 外层模式：准备侧车 → eucli-inst 托管 → 零污染与留证核验
// ---------------------------------------------------------------------------

async function runOuter(argv) {
  let tempRoot = ''
  try {
    const options = parseOuterArgs(argv)
    const backendExe = prepareBackendExe(options.backendExe, (created) => {
      tempRoot = created
    })
    const managed = await runManagedProbe(backendExe, options)
    return inspectManagedRun(managed, options)
  } catch (error) {
    warn(`失败：${errorText(error)}`)
    return 1
  } finally {
    if (tempRoot) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
      log(`已清理临时侧车目录：${tempRoot}`)
    }
  }
}

function parseOuterArgs(argv) {
  const options = { seed: DEFAULT_SEED, steps: DEFAULT_STEPS, backendExe: '' }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const readValue = () => {
      const value = argv[index + 1]
      assert(value && !value.startsWith('--'), `${arg} 缺少参数值`)
      index += 1
      return value
    }
    if (arg === '--seed') {
      options.seed = parseSeed(readValue())
      continue
    }
    if (arg.startsWith('--seed=')) {
      options.seed = parseSeed(arg.slice('--seed='.length))
      continue
    }
    if (arg === '--steps') {
      options.steps = parseSteps(readValue())
      continue
    }
    if (arg.startsWith('--steps=')) {
      options.steps = parseSteps(arg.slice('--steps='.length))
      continue
    }
    if (arg === '--backend-exe') {
      options.backendExe = readValue()
      continue
    }
    if (arg.startsWith('--backend-exe=')) {
      options.backendExe = arg.slice('--backend-exe='.length)
      continue
    }
    throw new Error(`未知参数：${arg}`)
  }
  return options
}

function parseSeed(raw) {
  const text = String(raw ?? '').trim()
  const seed = Number(text)
  assert(text && Number.isSafeInteger(seed), `--seed 必须是安全整数，收到：${text || '(空)'}`)
  return seed
}

function parseSteps(raw) {
  const text = String(raw ?? '').trim()
  const steps = Number(text)
  assert(text && Number.isInteger(steps) && steps >= 1 && steps <= MAX_STEPS, `--steps 必须是 1..${MAX_STEPS} 的整数，收到：${text || '(空)'}`)
  return steps
}

function prepareBackendExe(requestedExe, rememberTempRoot) {
  if (requestedExe) {
    const requestedPath = path.resolve(process.cwd(), requestedExe)
    if (isUsableBackendExe(requestedPath)) {
      log(`使用外部侧车：${requestedPath}`)
      return requestedPath
    }
    warn(`--backend-exe 指向的文件不存在或为空：${requestedPath}，改为现场编译`)
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'eucli-studio-ui-property-'))
  rememberTempRoot(tempRoot)
  const exeName = IS_WINDOWS ? 'eucli-studio-backend.exe' : 'eucli-studio-backend'
  const exePath = path.join(tempRoot, exeName)

  log('现场编译最新 backend-go 侧车到临时目录…')
  const build = spawnSync('go', ['-C', 'backend-go', 'build', '-o', exePath, '.'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    windowsHide: true,
  })
  if (build.error) throw new Error(`无法执行 go 编译：${errorText(build.error)}`)
  if (build.status !== 0) throw new Error(`go build 失败（退出码 ${build.status ?? 'null'}）`)
  if (!isUsableBackendExe(exePath)) throw new Error(`go build 未产出有效侧车：${exePath}`)

  log(`侧车编译完成：${exePath}`)
  return exePath
}

function isUsableBackendExe(filePath) {
  try {
    const stat = fs.statSync(filePath)
    return stat.isFile() && stat.size > 0
  } catch {
    return false
  }
}

function runManagedProbe(backendExe, options) {
  return new Promise((resolve, reject) => {
    const args = [
      'run',
      '--manifest', MANIFEST_PATH,
      '--var', `backend_exe=${backendExe}`,
      '--',
      process.execPath, SCRIPT_PATH,
      '--inner',
      '--seed', String(options.seed),
      '--steps', String(options.steps),
    ]
    log(`托管运行：eucli-inst run（seed=${options.seed}，steps=${options.steps}）`)

    const child = spawn('eucli-inst', args, {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let output = ''
    const forward = (stream) => (chunk) => {
      const text = chunk.toString('utf8')
      output += text
      stream.write(text)
    }
    child.stdout.on('data', forward(process.stdout))
    child.stderr.on('data', forward(process.stderr))
    child.once('error', (error) => reject(new Error(`无法启动 eucli-inst：${errorText(error)}`)))
    child.once('close', (code) => resolve({ code: code ?? 1, output }))
  })
}

function inspectManagedRun(managed, options) {
  const leaseId = firstMatch(managed.output, /run finished:\s*lease\s+(\S+)/)
  const evidenceDir = firstMatch(managed.output, /^\s*evidence:[ \t]*(.+)$/m)
  const protectClean = /protect:\s*clean/.test(managed.output)
  const commandExit = Number(firstMatch(managed.output, /command exit:\s*(\d+)/))

  if (leaseId) log(`本次租约：${leaseId}`)
  log(`本次命令退出码：${Number.isInteger(commandExit) ? commandExit : managed.code}`)

  verifyLeaseReleased(leaseId)

  if (managed.code !== 0) {
    warn(`eucli-inst run 退出码 ${managed.code}`)
    return managed.code
  }

  assert(protectClean, 'eucli-inst 未报告 protect: clean，工作区保护未通过')
  assert(Number.isInteger(commandExit) && commandExit === 0, `eucli-inst 报告的命令退出码非 0：${commandExit}`)
  assert(evidenceDir, '无法从 eucli-inst 输出解析留证目录（evidence）')
  verifyEvidence(path.resolve(REPO_ROOT, evidenceDir.trim()), options)
  log('PASS：界面随机交互属性探索通过')
  return 0
}

function verifyLeaseReleased(leaseId) {
  const result = spawnSync('eucli-inst', ['ls', '--json'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
  })
  if (result.error) throw new Error(`执行 eucli-inst ls --json 失败：${errorText(result.error)}`)
  if (result.status !== 0) throw new Error(`eucli-inst ls --json 退出码 ${result.status}`)

  let payload = null
  try {
    payload = JSON.parse(String(result.stdout || '').trim())
  } catch (error) {
    throw new Error(`解析 eucli-inst ls --json 输出失败：${errorText(error)}`)
  }

  const leases = Array.isArray(payload?.data) ? payload.data : []
  if (!leaseId) {
    log(`eucli-inst ls --json 返回 ${leases.length} 份活跃租约；本次租约 ID 不可解析，仅确认命令成功`)
    return
  }

  const stillActive = leases.some((lease) => String(lease?.leaseId || lease?.id || '') === leaseId)
  assert(!stillActive, `本次租约 ${leaseId} 仍残留在活跃列表中`)
  log(`租约已回收：${leaseId}`)
}

function verifyEvidence(evidenceDir, options) {
  const reportPath = path.join(evidenceDir, 'verify-ui-property.report.json')
  const report = readJsonFile(reportPath, '留证报告')
  assert(report.ok === true, '留证报告 ok 不为 true')
  assert(report.seed === options.seed, `留证报告 seed 与请求不一致：${report.seed} ≠ ${options.seed}`)
  assert(report.steps === options.steps, `留证报告 steps 与请求不一致：${report.steps} ≠ ${options.steps}`)
  log(`留证报告：${reportPath}（${Array.isArray(report.history) ? report.history.length : 0} 步动作）`)
}

// ---------------------------------------------------------------------------
// 内层模式：租约上下文内的无头随机交互
// ---------------------------------------------------------------------------

async function runInner(argv) {
  const options = parseInnerArgs(argv)
  const session = `eucli-ui-prop-${String(process.env.EUCLI_INST_LEASE_ID || '').trim() || process.pid}`
  const actionCounts = {}
  const history = []
  let settings = null
  let reportPath = ''
  let playwright = null
  let browserAttempted = false

  try {
    settings = readInnerSettings()
    fs.mkdirSync(settings.evidenceDir, { recursive: true })
    reportPath = path.join(settings.evidenceDir, 'verify-ui-property.report.json')
    playwright = createPlaywrightRunner(session, settings.evidenceDir)

    browserAttempted = true
    await openBrowser(playwright, settings.webPort)
    await waitForConnectionForm(playwright, '启动')
    installErrorHook(playwright)

    const random = mulberry32(options.seed)
    for (let step = 1; step <= options.steps; step += 1) {
      const action = pickAction(random)
      const record = { step, action: action.name, detail: {} }
      history.push(record)
      actionCounts[action.name] = (actionCounts[action.name] || 0) + 1

      await performAction(playwright, action.name, random, record)
      if (action.name === 'reload_page') {
        installErrorHook(playwright)
        await waitForConnectionForm(playwright, `第 ${step} 步重载后`)
      }

      const state = await playwright.evalValue(INVARIANT_STATE_CODE)
      const problems = validateInvariants(state)
      if (problems.length) {
        throw new PropertyViolation(step, problems, state)
      }
    }

    const consoleCheck = readConsoleErrors(playwright)
    assert(consoleCheck.unexpected.length === 0, `页面控制台存在未预期错误：\n${consoleCheck.unexpected.join('\n')}`)
    log(`控制台错误检查：共 ${consoleCheck.total} 条，过滤已知开发期提示 ${consoleCheck.filtered} 条，未预期 0 条`)

    const report = {
      ok: true,
      seed: options.seed,
      steps: options.steps,
      actionCounts,
      history,
      consoleErrors: consoleCheck.unexpected.length,
      consoleNoiseFiltered: consoleCheck.filtered,
    }
    writeJsonFile(reportPath, report)
    log(`内层探索通过：${options.steps} 步全部满足不变量`)
    process.stdout.write(`[verify-ui-property] ${JSON.stringify({
      ok: true,
      seed: options.seed,
      steps: options.steps,
      actionCounts,
      report: reportPath,
    })}\n`)
    return 0
  } catch (error) {
    const message = errorText(error)
    warn(`内层探索失败：${message}`)
    if (settings && playwright && browserAttempted) {
      const failure = await captureFailureEvidence(playwright, settings, options, history, error)
      printFailureRepro(failure)
    }
    if (settings && reportPath) {
      try {
        writeJsonFile(reportPath, {
          ok: false,
          seed: options.seed,
          steps: options.steps,
          actionCounts,
          history,
          error: message,
        })
      } catch (reportError) {
        warn(`写入失败留证报告出错：${errorText(reportError)}`)
      }
    }
    return 1
  } finally {
    closeBrowserSession(playwright, browserAttempted)
  }
}

function parseInnerArgs(argv) {
  const options = { seed: DEFAULT_SEED, steps: DEFAULT_STEPS }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const readValue = () => {
      const value = argv[index + 1]
      assert(value && !value.startsWith('--'), `${arg} 缺少参数值`)
      index += 1
      return value
    }
    if (arg === '--seed') {
      options.seed = parseSeed(readValue())
      continue
    }
    if (arg.startsWith('--seed=')) {
      options.seed = parseSeed(arg.slice('--seed='.length))
      continue
    }
    if (arg === '--steps') {
      options.steps = parseSteps(readValue())
      continue
    }
    if (arg.startsWith('--steps=')) {
      options.steps = parseSteps(arg.slice('--steps='.length))
      continue
    }
    if (arg === '--inner') continue
    throw new Error(`未知参数：${arg}`)
  }
  return options
}

function readInnerSettings() {
  const webPortRaw = String(process.env.EUCLI_INST_PORT_WEB || '').trim()
  const evidenceDirRaw = String(process.env.EUCLI_INST_EVIDENCE_DIR || '').trim()
  const missing = []
  if (!webPortRaw) missing.push('EUCLI_INST_PORT_WEB')
  if (!evidenceDirRaw) missing.push('EUCLI_INST_EVIDENCE_DIR')
  if (missing.length) {
    throw new Error(`缺少必需环境变量：${missing.join('、')}（请在 eucli-inst run 的租约上下文内使用 --inner）`)
  }

  const webPort = Number(webPortRaw)
  if (!Number.isInteger(webPort) || webPort < 1 || webPort > 65535) {
    throw new Error(`EUCLI_INST_PORT_WEB 不合法：${webPortRaw}`)
  }

  return {
    webPort,
    evidenceDir: path.resolve(evidenceDirRaw),
  }
}

class PropertyViolation extends Error {
  constructor(step, problems, state) {
    super(`第 ${step} 步违背界面不变量：${problems.join('；')}`)
    this.name = 'PropertyViolation'
    this.step = step
    this.problems = problems
    this.state = state
  }
}

// ---------------------------------------------------------------------------
// playwright-cli 驱动
// ---------------------------------------------------------------------------

function createPlaywrightRunner(session, evidenceDir) {
  const executable = IS_WINDOWS ? 'cmd.exe' : 'playwright-cli'
  const launcher = IS_WINDOWS ? ['/d', '/c', 'playwright-cli'] : []

  function run(command, args = [], options = {}) {
    const result = spawnSync(executable, [...launcher, `-s=${session}`, command, ...args], {
      cwd: evidenceDir,
      encoding: 'utf8',
      windowsHide: true,
      timeout: options.timeoutMs ?? PLAYWRIGHT_TIMEOUT_MS,
      maxBuffer: 32 * 1024 * 1024,
    })
    if (result.error) throw new Error(`playwright-cli ${command} 无法执行：${errorText(result.error)}`)
    if (result.status !== 0) {
      throw new Error(`playwright-cli ${command} 失败（退出码 ${result.status ?? 'null'}）：${compactOutput(`${result.stdout || ''}${result.stderr || ''}`)}`)
    }
    return String(result.stdout || '')
  }

  async function evalValue(code, target) {
    const args = [code]
    if (target) args.push(target)
    try {
      return parseEvalResult(run('eval', args))
    } catch (error) {
      throw new Error(`页面求值失败（${target || '无目标'}）：${compactOutput(code, 160)}\n${errorText(error)}`)
    }
  }

  return { run, evalValue }
}

function parseEvalResult(stdout) {
  const resultText = extractResultText(stdout)
  if (resultText === 'undefined') return undefined
  try {
    return JSON.parse(resultText)
  } catch {
    return resultText
  }
}

function extractResultText(stdout) {
  const marker = '### Result'
  const markerIndex = stdout.indexOf(marker)
  assert(markerIndex >= 0, `playwright-cli 输出缺少「${marker}」：${compactOutput(stdout)}`)
  let rest = stdout.slice(markerIndex + marker.length)
  const nextSection = rest.indexOf('\n### ')
  if (nextSection >= 0) rest = rest.slice(0, nextSection)
  return rest.trim()
}

async function openBrowser(playwright, webPort) {
  const pageUrl = `http://127.0.0.1:${webPort}/`
  log(`无头会话打开页面：${pageUrl}`)
  playwright.run('open', [pageUrl])
  log(`设置初始视口：${INITIAL_VIEWPORT[0]}×${INITIAL_VIEWPORT[1]}`)
  playwright.run('resize', [String(INITIAL_VIEWPORT[0]), String(INITIAL_VIEWPORT[1])])
}

async function waitForConnectionForm(playwright, phaseLabel) {
  return pollUntil(`连接表单态（${phaseLabel}）`, async () => {
    const state = await playwright.evalValue(INVARIANT_STATE_CODE)
    if (!state || typeof state !== 'object') return { done: false, detail: state }
    const ready = state.formPresent === true
      && state.titlePresent === true
      && String(state.titleText || '').includes('连接 eucli-box')
      && state.urlPresent === true
      && state.keyPresent === true
      && state.urlDisabled === false
      && state.keyDisabled === false
    return { done: ready, value: state, detail: state }
  }, { timeoutMs: FORM_READY_TIMEOUT_MS })
}

// ---------------------------------------------------------------------------
// 页面探针与不变量
// ---------------------------------------------------------------------------

function installErrorHook(playwright) {
  playwright.run('eval', [INSTALL_ERROR_HOOK_CODE])
}

const INSTALL_ERROR_HOOK_CODE = [
  '() => {',
  "if (window.__eucliPropErrorsInstalled) { return true }",
  'window.__eucliPropErrors = [];',
  "window.addEventListener('error', function (event) { window.__eucliPropErrors.push('error: ' + String(event.message)) });",
  "window.addEventListener('unhandledrejection', function (event) { var reason = event.reason; var text = 'unknown'; if (reason) { if (reason.message) { text = reason.message } else { text = String(reason) } } window.__eucliPropErrors.push('unhandledrejection: ' + text) });",
  'window.__eucliPropErrorsInstalled = true;',
  'return true',
  '}',
].join(' ')

const INVARIANT_STATE_CODE = [
  '() => {',
  "var dialog = document.querySelector('.eucliConnectDialog');",
  "var title = document.querySelector('#eucliConnectTitle');",
  "var form = document.querySelector('form.eucliConnectForm');",
  "var url = document.querySelector('#eucliBoxUrl');",
  "var key = document.querySelector('#eucliBoxKey');",
  "var submit = document.querySelector('form.eucliConnectForm button[type=submit]');",
  "var reveal = document.querySelector('.eucliConnectReveal');",
  'return {',
  'errorsInstalled: Array.isArray(window.__eucliPropErrors),',
  'errorCount: Array.isArray(window.__eucliPropErrors) ? window.__eucliPropErrors.length : -1,',
  'errors: Array.isArray(window.__eucliPropErrors) ? window.__eucliPropErrors.slice(0, 5) : [],',
  'dialogPresent: Boolean(dialog),',
  'dialogWidth: dialog ? dialog.clientWidth : 0,',
  'dialogHeight: dialog ? dialog.clientHeight : 0,',
  'titlePresent: Boolean(title),',
  "titleText: title ? String(title.textContent || '').trim() : '',",
  'formPresent: Boolean(form),',
  'urlPresent: Boolean(url),',
  'urlValue: url ? String(url.value) : null,',
  'urlDisabled: url ? Boolean(url.disabled) : null,',
  'keyPresent: Boolean(key),',
  'keyValue: key ? String(key.value) : null,',
  'keyDisabled: key ? Boolean(key.disabled) : null,',
  "keyType: key ? String(key.type) : null,",
  'submitPresent: Boolean(submit),',
  'submitDisabled: submit ? Boolean(submit.disabled) : null,',
  "submitText: submit ? String(submit.textContent || '').trim() : '',",
  'revealPresent: Boolean(reveal),',
  "revealLabel: reveal ? String(reveal.getAttribute('aria-label') || '') : '',",
  '}',
  '}',
].join(' ')

function validateInvariants(state) {
  const problems = []
  if (!state || typeof state !== 'object') return ['页面不变量探针未返回有效对象']

  if (state.errorsInstalled !== true) {
    problems.push('错误收集钩子未安装')
  } else if (state.errorCount !== 0) {
    problems.push(`捕获到 ${state.errorCount} 条未处理异常：${(state.errors || []).join(' | ')}`)
  }

  if (state.dialogPresent !== true || !(state.dialogWidth > 0) || !(state.dialogHeight > 0)) {
    problems.push('根对话框 .eucliConnectDialog 未挂载或已白屏折叠')
  }
  if (state.titlePresent !== true || !String(state.titleText || '').trim()) {
    problems.push('#eucliConnectTitle 未挂载或内容为空')
  } else if (!String(state.titleText).includes('连接 eucli-box')) {
    problems.push(`#eucliConnectTitle 内容异常：${state.titleText}`)
  }

  if (state.formPresent !== true || state.submitPresent !== true) {
    problems.push('连接表单或提交按钮未挂载')
  } else if (!String(state.submitText || '').includes('连接中')) {
    if (state.urlPresent !== true || state.urlValue === null) {
      problems.push('#eucliBoxUrl 未挂载')
    } else {
      const expectedDisabled = !String(state.urlValue).trim()
      if (state.submitDisabled !== expectedDisabled) {
        problems.push(`提交按钮 disabled=${state.submitDisabled} 与 !url.trim()=${expectedDisabled} 不一致`)
      }
    }
  }

  if (state.keyPresent !== true || state.revealPresent !== true) {
    problems.push('访问 Key 输入域或可见性切换按钮未挂载')
  } else if (state.keyValue === null || state.keyType === null) {
    problems.push('访问 Key 输入域状态不可读')
  } else {
    const keyEmpty = String(state.keyValue) === ''
    const keyShown = state.revealLabel === '隐藏访问 Key'
    const expectedType = keyEmpty || keyShown ? 'text' : 'password'
    if (state.keyType !== expectedType) {
      problems.push(`#eucliBoxKey type=${state.keyType} 与空值=${keyEmpty} / aria-label=${state.revealLabel || '(空)'} 不一致`)
    }
  }

  return problems
}

function readConsoleErrors(playwright) {
  const stdout = playwright.run('console', ['error'])
  const resultText = extractResultText(stdout)
  const errorLines = resultText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => CONSOLE_ERROR_LINE_PATTERN.test(line))

  const unexpected = []
  let filtered = 0
  for (const line of errorLines) {
    if (EXPECTED_CONSOLE_NOISE_PATTERNS.some((pattern) => pattern.test(line))) {
      filtered += 1
      continue
    }
    unexpected.push(line)
  }
  return { total: errorLines.length, filtered, unexpected }
}

// ---------------------------------------------------------------------------
// 随机动作
// ---------------------------------------------------------------------------

function pickAction(random) {
  let roll = randomInt(random, ACTION_TOTAL_WEIGHT)
  for (const action of ACTIONS) {
    if (roll < action.weight) return action
    roll -= action.weight
  }
  return ACTIONS[ACTIONS.length - 1]
}

async function performAction(playwright, actionName, random, record) {
  if (actionName === 'fill_url') {
    const value = randomUrlValue(random)
    record.detail = { value }
    await fillInput(playwright, '#eucliBoxUrl', value)
    return
  }
  if (actionName === 'fill_key') {
    const value = randomKeyValue(random)
    record.detail = { value }
    await fillInput(playwright, '#eucliBoxKey', value)
    return
  }
  if (actionName === 'toggle_key_visibility') {
    playwright.run('click', ['.eucliConnectReveal'])
    return
  }
  if (actionName === 'focus_and_key') {
    const target = pickOne(random, ['#eucliBoxUrl', '#eucliBoxKey'])
    const key = pickOne(random, PRESS_KEYS)
    record.detail = { target, key }
    const focused = await playwright.evalValue(FOCUS_INPUT_CODE, target)
    assert(focused === true, `聚焦 ${target} 失败`)
    playwright.run('press', [key])
    return
  }
  if (actionName === 'resize_viewport') {
    const [width, height] = pickOne(random, VIEWPORTS)
    record.detail = { width, height }
    playwright.run('resize', [String(width), String(height)])
    return
  }
  if (actionName === 'reload_page') {
    playwright.run('reload')
    return
  }
  throw new Error(`未知动作：${actionName}`)
}

async function fillInput(playwright, selector, value) {
  // 值经 UTF-8 + Base64 传入页面，避免命令行元字符和编码差异影响真实输入内容。
  const encoded = Buffer.from(String(value), 'utf8').toString('base64')
  const code = [
    '(el) => {',
    `var text = new TextDecoder().decode(Uint8Array.from(atob('${encoded}'), function (ch) { return ch.charCodeAt(0) }));`,
    "var descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');",
    'descriptor.set.call(el, text);',
    "el.dispatchEvent(new Event('input', { bubbles: true }));",
    'return el.value',
    '}',
  ].join(' ')
  const applied = await playwright.evalValue(code, selector)
  assert(
    String(applied) === String(value),
    `${selector} 输入未生效：期望 ${JSON.stringify(value)}，实际 ${JSON.stringify(applied)}`,
  )
}

const FOCUS_INPUT_CODE = [
  '(el) => {',
  'el.focus();',
  'return document.activeElement === el',
  '}',
].join(' ')

const SPECIAL_CHARS = 'abzAZ09<>&"\'`{}[]()!@#$%^&*+=~|\\:;,./?_-\t'
const UNICODE_CHARS = '连接测试抓取中文数据😀🎛️Ⅻ'

function randomSpecialString(random, maxLength) {
  const length = randomInt(random, maxLength + 1)
  // 按码点取样，绝不把代理对拆成两个孤立半区：input 的值净化会把孤立代理替换为 U+FFFD。
  const source = Array.from(random() < 0.5 ? SPECIAL_CHARS : `${SPECIAL_CHARS}${UNICODE_CHARS}`)
  let value = ''
  for (let index = 0; index < length; index += 1) {
    value += source[randomInt(random, source.length)]
  }
  return value
}

function randomUrlValue(random) {
  const category = randomInt(random, 6)
  if (category === 0) return ''
  if (category === 1) return ' \t '
  if (category === 2) {
    return pickOne(random, ['http://127.0.0.1:8765', 'https://example.com/eucli?x=1', 'ws://127.0.0.1:1/path'])
  }
  if (category === 3) return 'https://例子.测试/路径?查询=中文&片段=😀'
  if (category === 4) return randomSpecialString(random, 80)
  return `${randomSpecialString(random, 120)}${'x'.repeat(60)}`
}

function randomKeyValue(random) {
  const category = randomInt(random, 5)
  if (category === 0) return ''
  if (category === 1) return `key-${randomInt(random, 100000)}`
  if (category === 2) return randomSpecialString(random, 40)
  if (category === 3) return `密钥-${randomSpecialString(random, 30)}😀`
  return 'k'.repeat(120)
}

// ---------------------------------------------------------------------------
// 失败留证与关闭会话
// ---------------------------------------------------------------------------

async function captureFailureEvidence(playwright, settings, options, history, error) {
  const failure = {
    seed: options.seed,
    steps: options.steps,
    stepIndex: error instanceof PropertyViolation ? error.step : history.length,
    problems: error instanceof PropertyViolation ? error.problems : [errorText(error)],
    screenshot: '',
  }
  const screenshotPath = path.join(settings.evidenceDir, `failure-step-${failure.stepIndex}.png`)
  try {
    playwright.run('screenshot', [`--filename=${screenshotPath}`])
    if (fs.existsSync(screenshotPath)) failure.screenshot = screenshotPath
  } catch (screenshotError) {
    warn(`故障截图失败：${errorText(screenshotError)}`)
  }

  warn(`最小复现种子：seed=${failure.seed}，故障步：${failure.stepIndex}/${failure.steps}`)
  warn(`完整动作轨迹：${JSON.stringify(history)}`)
  if (failure.screenshot) warn(`故障截图：${failure.screenshot}`)
  return failure
}

function printFailureRepro(failure) {
  const repro = `node ${REPO_RELATIVE_SCRIPT} --seed ${failure.seed} --steps ${Math.max(1, failure.stepIndex)}`
  warn(`复现命令：${repro}`)
  process.stdout.write(`[verify-ui-property] ${JSON.stringify({
    ok: false,
    seed: failure.seed,
    steps: failure.steps,
    stepIndex: failure.stepIndex,
    problems: failure.problems,
    screenshot: failure.screenshot,
    repro,
  })}\n`)
}

function closeBrowserSession(playwright, attempted) {
  if (!playwright || !attempted) return
  try {
    playwright.run('close', [], { timeoutMs: CLOSE_TIMEOUT_MS })
    log('无头浏览器会话已关闭')
  } catch (error) {
    warn(`关闭无头浏览器会话失败（请检查是否有残留进程）：${errorText(error)}`)
  }
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

const isInnerMode = process.argv.slice(2).includes('--inner')
const run = isInnerMode ? () => runInner(process.argv.slice(2)) : () => runOuter(process.argv.slice(2))
run().then((code) => {
  process.exitCode = code
})
