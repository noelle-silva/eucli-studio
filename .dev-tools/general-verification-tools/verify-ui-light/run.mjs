#!/usr/bin/env node
// verify-ui-light：eucli-studio 轻量档界面自动化验收原子。
//
// 外层模式：准备真实 backend-go 侧车，交给 eucli-inst 托管轻量档实例，
// 运行结束后核验租约回收与留证；内层模式（--inner）运行在租约上下文内，
// 由无头 playwright-cli 驱动真实页面完成连接窗口的完整交互回环。
//
// 全程零弹窗、零源码工作区污染：临时侧车只落在系统临时目录，
// playwright-cli 的工作目录固定为 EUCLI_INST_EVIDENCE_DIR，退出即回收浏览器会话。

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const SCRIPT_DIR = path.dirname(SCRIPT_PATH)
// 从 .dev-tools/general-verification-tools/verify-ui-light/ 上溯 3 级即仓库根。
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..', '..')
const MANIFEST_PATH = path.join(REPO_ROOT, 'launch', 'eucli-inst.toml')

const POLL_INTERVAL_MS = 250
const UI_READY_TIMEOUT_MS = 20000
const CONNECT_TIMEOUT_MS = 20000
const SHORT_STATE_TIMEOUT_MS = 5000
const PLAYWRIGHT_TIMEOUT_MS = 120000
const CLOSE_TIMEOUT_MS = 30000
const DEV_ENDPOINT_TIMEOUT_MS = 10000
const SCREENSHOT_MIN_BYTES = 1024

const TEST_BOX_URL = 'http://127.0.0.1:1'
const TEST_BOX_KEY = 'smoke-test-key-01'
const VIEWPORT_WIDTH = '1280'
const VIEWPORT_HEIGHT = '800'

const IS_WINDOWS = process.platform === 'win32'

// 仅允许过滤两类已知开发噪声，其余 console error 一律失败：
// 1. 专门向故意不可达地址 127.0.0.1:1 发起连接的日志；
//    负向断言 (?!\d) 避免把 127.0.0.1:1431 这类真实端口误判为测试地址。
// 2. Emotion 开发构建对 :nth-child 的 SSR 提示；这是样式库的开发期提醒，
//    不是未捕获异常、React 报错或资源加载失败，且来自 node_modules 依赖块。
const EXPECTED_BOX_NOISE_PATTERN = /127\.0\.0\.1:1(?!\d)/
const EMOTION_SSR_WARNING_PATTERN = /The pseudo class ":nth-child" is potentially unsafe when doing server-side rendering\. Try changing it to ":nth-of-type"\./
const VITE_DEV_DEP_PATTERN = /node_modules\/(?:\.vite\/deps|@fs\/[^ ]+\/\.vite\/deps)\//
const CONSOLE_ERROR_LINE_PATTERN = /^\[ERROR\]/

function isKnownConsoleNoise(line) {
  if (EXPECTED_BOX_NOISE_PATTERN.test(line)) return true
  return EMOTION_SSR_WARNING_PATTERN.test(line) && VITE_DEV_DEP_PATTERN.test(line)
}

const INSTALL_ERROR_LISTENER_CODE = [
  '() => {',
  'window.__eucliVerifyErrors = [];',
  "window.addEventListener('error', function (event) { window.__eucliVerifyErrors.push('error: ' + String(event.message)) });",
  "window.addEventListener('unhandledrejection', function (event) { var reason = event.reason; var text = 'unknown'; if (reason) { if (reason.message) { text = reason.message } else { text = String(reason) } } window.__eucliVerifyErrors.push('unhandledrejection: ' + text) });",
  'return true',
  '}',
].join(' ')

const READ_ERRORS_CODE = [
  '() => {',
  'var list = window.__eucliVerifyErrors;',
  'if (!list) { return { installed: false, items: [] } }',
  'return { installed: true, items: list }',
  '}',
].join(' ')

const FORM_STATE_CODE = [
  '() => {',
  "var form = document.querySelector('form.eucliConnectForm');",
  "var title = document.querySelector('#eucliConnectTitle');",
  "var facts = document.querySelector('.releaseFacts');",
  "var loading = document.querySelector('.eucliConnectLoading');",
  "var issue = document.querySelector('.eucliConnectIssue');",
  'return {',
  'hasForm: Boolean(form),',
  "title: title ? String(title.textContent) : '',",
  "facts: facts ? String(facts.textContent) : '',",
  'loading: Boolean(loading),',
  "issue: issue ? String(issue.textContent) : '',",
  'errors: window.__eucliVerifyErrors ? window.__eucliVerifyErrors.length : -1',
  '}',
  '}',
].join(' ')

const SUBMIT_BUTTON_STATE_CODE = [
  '() => {',
  "var button = document.querySelector('form.eucliConnectForm button[type=submit]');",
  'if (!button) { return { present: false, disabled: null, text: \'\' } }',
  'return { present: true, disabled: button.disabled, text: String(button.textContent) }',
  '}',
].join(' ')

const INPUT_STATE_CODE = [
  '() => {',
  "var url = document.querySelector('#eucliBoxUrl');",
  "var key = document.querySelector('#eucliBoxKey');",
  'return {',
  'url: url ? url.value : null,',
  'keyType: key ? key.type : null',
  '}',
  '}',
].join(' ')

const CLEAR_INPUT_CODE = [
  '(el) => {',
  "var descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');",
  "descriptor.set.call(el, '');",
  "el.dispatchEvent(new Event('input', { bubbles: true }));",
  'return el.value',
  '}',
].join(' ')

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

function log(message) {
  process.stdout.write(`[verify-ui-light] ${message}\n`)
}

function warn(message) {
  process.stderr.write(`[verify-ui-light] ${message}\n`)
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
  const timeoutMs = options.timeoutMs ?? UI_READY_TIMEOUT_MS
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

function recordCheck(checks, name, detail) {
  checks.push({ name, ok: true, detail })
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

function normalizedPathForCompare(value) {
  const resolved = path.resolve(String(value || ''))
  try {
    return fs.realpathSync.native(resolved)
  } catch {
    return resolved
  }
}

function samePath(left, right) {
  const leftPath = normalizedPathForCompare(left)
  const rightPath = normalizedPathForCompare(right)
  return IS_WINDOWS ? leftPath.toLowerCase() === rightPath.toLowerCase() : leftPath === rightPath
}

// ---------------------------------------------------------------------------
// 外层模式：准备侧车 → eucli-inst 托管 → 租约与留证核验
// ---------------------------------------------------------------------------

async function runOuter(argv) {
  let tempRoot = ''
  try {
    const options = parseOuterArgs(argv)
    const backendExe = prepareBackendExe(options.backendExe, (created) => {
      tempRoot = created
    })
    const managed = await runManagedProbe(backendExe)
    return inspectManagedRun(managed)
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
  let backendExe = ''
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--backend-exe') {
      const value = argv[index + 1]
      assert(value && !value.startsWith('--'), '--backend-exe 缺少路径参数')
      backendExe = value
      index += 1
      continue
    }
    if (arg.startsWith('--backend-exe=')) {
      backendExe = arg.slice('--backend-exe='.length)
      continue
    }
    throw new Error(`未知参数：${arg}`)
  }
  return { backendExe }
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

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'eucli-studio-ui-light-'))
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

function runManagedProbe(backendExe) {
  return new Promise((resolve, reject) => {
    const args = ['run', '--manifest', MANIFEST_PATH, '--var', `backend_exe=${backendExe}`, '--', process.execPath, SCRIPT_PATH, '--inner']
    log('托管运行：eucli-inst run（内层探针经租约上下文启动）')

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

function inspectManagedRun(managed) {
  const leaseId = firstMatch(managed.output, /run finished:\s*lease\s+(\S+)/)
  const evidenceDir = firstMatch(managed.output, /^\s*evidence:[ \t]*(.+)$/m)
  const protectClean = /protect:\s*clean/.test(managed.output)
  const commandExitText = firstMatch(managed.output, /command exit:\s*(\d+)/)
  const commandExit = commandExitText ? Number(commandExitText) : null

  if (leaseId) log(`本次租约：${leaseId}`)
  log(`本次命令退出码：${commandExit ?? managed.code}`)

  if (managed.code !== 0) {
    warn(`eucli-inst run 退出码 ${managed.code}，跳过留证校验`)
    verifyLeaseReleased(leaseId)
    return managed.code
  }

  assert(protectClean, 'eucli-inst 未报告 protect: clean，工作区保护未通过')
  assert(commandExit === 0, `eucli-inst 报告的命令退出码非 0：${commandExit ?? '(缺失)'}`)

  verifyLeaseReleased(leaseId)
  assert(evidenceDir, '无法从 eucli-inst 输出解析留证目录（evidence）')
  verifyEvidence(path.resolve(REPO_ROOT, evidenceDir.trim()))
  log('PASS：轻量档界面自动化验收通过')
  return 0
}

function firstMatch(text, pattern) {
  const match = String(text || '').match(pattern)
  return match ? String(match[1] || '').trim() : ''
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

function verifyEvidence(evidenceDir) {
  const screenshotPath = path.join(evidenceDir, 'ui-light-verified.png')
  const reportPath = path.join(evidenceDir, 'verify-ui-light.report.json')

  assert(fs.existsSync(screenshotPath), `截图不存在：${screenshotPath}`)
  const screenshotStat = fs.statSync(screenshotPath)
  assert(screenshotStat.size > SCREENSHOT_MIN_BYTES, `截图体积不足：${screenshotStat.size} 字节（要求 > ${SCREENSHOT_MIN_BYTES}）`)

  const report = readJsonFile(reportPath, '留证报告')
  assert(report.ok === true, '留证报告 ok 不为 true')
  assert(samePath(report.screenshot, screenshotPath), '留证报告记录的截图路径与期望不一致')

  log(`截图留证：${screenshotPath}（${screenshotStat.size} 字节，> 1KB）`)
  log(`留证报告：${reportPath}（${Array.isArray(report.checks) ? report.checks.length : 0} 项检查）`)
}

// ---------------------------------------------------------------------------
// 内层模式：租约上下文内的无头界面验收
// ---------------------------------------------------------------------------

async function runInner() {
  const session = `eucli-ui-light-${String(process.env.EUCLI_INST_LEASE_ID || '').trim() || process.pid}`
  const checks = []
  let settings = null
  let report = null
  let playwright = null
  let browserAttempted = false

  try {
    settings = readInnerSettings()
    fs.mkdirSync(settings.evidenceDir, { recursive: true })
    playwright = createPlaywrightRunner(session, settings.evidenceDir)
    report = {
      ok: false,
      webPort: settings.webPort,
      clientVersion: settings.clientVersion,
      screenshot: '',
      checks,
    }

    await verifyDevEndpoint(settings, checks)
    browserAttempted = true
    await openBrowser(playwright, settings.webPort)
    const initial = await waitForConnectionForm(playwright, settings, '启动')
    log('连接表单态已就绪（真实 bootstrap 握手完成）')
    recordCheck(checks, 'startup-form', {
      title: initial.title,
      clientVersion: settings.clientVersion,
      compatibility: settings.compatibilityText,
    })

    const initialIssue = String(initial.issue || '')
    await verifySubmitGating(playwright, checks)
    await verifyConnectionAttempt(playwright, checks, initialIssue)
    const reloaded = await verifyConfigPersistence(playwright, settings, initialIssue)
    recordCheck(checks, 'config-persistence', { eucliBoxUrl: reloaded.url })

    const runtimeErrors = await assertNoRuntimeErrors(playwright, 'reload 后')
    const consoleResult = await verifyConsoleClean(playwright)
    recordCheck(checks, 'console-errors', consoleResult)
    recordCheck(checks, 'runtime-errors', { count: runtimeErrors.items.length })

    const screenshotPath = captureScreenshot(playwright, settings.evidenceDir)
    report.ok = true
    report.screenshot = screenshotPath
    writeJsonFile(path.join(settings.evidenceDir, 'verify-ui-light.report.json'), report)
    log(`内层探针通过；逐项检查：${checks.map((check) => check.name).join(' → ')}`)
    process.stdout.write(`[verify-ui-light] ${JSON.stringify({
      ok: true,
      webPort: settings.webPort,
      clientVersion: settings.clientVersion,
      screenshot: screenshotPath,
      checks: checks.map((check) => check.name),
    })}\n`)
    return 0
  } catch (error) {
    const message = errorText(error)
    warn(`内层探针失败：${message}`)
    if (settings && report) {
      report.error = message
      try {
        writeJsonFile(path.join(settings.evidenceDir, 'verify-ui-light.report.json'), report)
      } catch (reportError) {
        warn(`写入失败留证报告出错：${errorText(reportError)}`)
      }
    }
    return 1
  } finally {
    closeBrowserSession(playwright, browserAttempted)
  }
}

function readInnerSettings() {
  const required = ['EUCLI_INST_PORT_WEB', 'EUCLI_INST_DATA_DIR', 'EUCLI_INST_EVIDENCE_DIR']
  const missing = required.filter((name) => !String(process.env[name] || '').trim())
  if (missing.length) {
    throw new Error(`缺少必需环境变量：${missing.join('、')}（请在 eucli-inst run 的租约上下文内使用 --inner）`)
  }

  const webPort = Number(String(process.env.EUCLI_INST_PORT_WEB).trim())
  if (!Number.isInteger(webPort) || webPort < 1 || webPort > 65535) {
    throw new Error(`EUCLI_INST_PORT_WEB 不合法：${process.env.EUCLI_INST_PORT_WEB}`)
  }

  const packageVersion = String(readJsonFile(path.join(REPO_ROOT, 'package.json'), 'package.json').version || '').trim()
  assert(packageVersion, 'package.json 缺少有效版本号')

  const release = readJsonFile(path.join(REPO_ROOT, 'release.json'), 'release.json')
  const minimumVersion = String(release?.eucliBoxCompatibility?.minimumVersion || '').trim()
  const maximumVersionExclusive = String(release?.eucliBoxCompatibility?.maximumVersionExclusive || '').trim()
  assert(minimumVersion && maximumVersionExclusive, 'release.json 缺少有效的本体适用范围')

  return {
    webPort,
    dataDir: path.resolve(String(process.env.EUCLI_INST_DATA_DIR).trim()),
    evidenceDir: path.resolve(String(process.env.EUCLI_INST_EVIDENCE_DIR).trim()),
    clientVersion: packageVersion,
    compatibilityText: `[${minimumVersion}, ${maximumVersionExclusive})`,
  }
}

async function verifyDevEndpoint(settings, checks) {
  const endpointUrl = `http://127.0.0.1:${settings.webPort}/__studio_dev_endpoint`
  let response
  try {
    response = await fetch(endpointUrl, {
      cache: 'no-store',
      signal: AbortSignal.timeout(DEV_ENDPOINT_TIMEOUT_MS),
    })
  } catch (error) {
    const cause = error?.cause?.code || error?.cause?.message || ''
    throw new Error(`无法连接开发桥接端点 ${endpointUrl}：${errorText(error)}${cause ? `（${cause}）` : ''}`)
  }
  assert(response.status === 200, `开发桥接端点状态码应为 200，实际 ${response.status}`)

  const cacheControl = String(response.headers.get('cache-control') || '')
  assert(cacheControl.toLowerCase().includes('no-store'), `开发桥接端点 Cache-Control 缺少 no-store：${cacheControl || '(空)'}`)

  const payload = await response.json()
  const backendUrl = String(payload?.url || '').trim()
  const token = String(payload?.token || '').trim()
  const dataDir = String(payload?.dataDir || '').trim()

  assert(backendUrl.startsWith('ws://127.0.0.1:'), `开发桥接端点 url 不是本机 WebSocket 地址：${backendUrl || '(空)'}`)
  assert(token, '开发桥接端点 token 为空')
  assert(dataDir, '开发桥接端点 dataDir 为空')
  assert(samePath(dataDir, settings.dataDir), `开发桥接端点 dataDir 与 EUCLI_INST_DATA_DIR 不一致：${dataDir} ≠ ${settings.dataDir}`)

  recordCheck(checks, 'dev-endpoint', {
    status: response.status,
    cacheControl,
    url: backendUrl,
    dataDir: dataDir,
  })
}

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
  log(`设置标准视口：${VIEWPORT_WIDTH}×${VIEWPORT_HEIGHT}`)
  playwright.run('resize', [VIEWPORT_WIDTH, VIEWPORT_HEIGHT])
  log('安装页面未处理异常监听')
  await playwright.evalValue(INSTALL_ERROR_LISTENER_CODE)
}

async function waitForConnectionForm(playwright, settings, phaseLabel) {
  return pollUntil(`连接表单态（${phaseLabel}）`, async () => {
    const state = await playwright.evalValue(FORM_STATE_CODE)
    if (!state || typeof state !== 'object') return { done: false, detail: state }
    const facts = String(state.facts || '')
    const title = String(state.title || '')
    const ready = state.hasForm === true
      && state.loading === false
      && title.includes('连接 eucli-box')
      && facts.includes(settings.clientVersion)
      && facts.includes(settings.compatibilityText)
      && state.errors === 0
    return { done: ready, value: state, detail: state }
  }, { timeoutMs: UI_READY_TIMEOUT_MS })
}

async function verifySubmitGating(playwright, checks) {
  await playwright.evalValue(CLEAR_INPUT_CODE, '#eucliBoxUrl')
  const cleared = await pollUntil('地址为空时提交按钮禁用', async () => {
    const button = await playwright.evalValue(SUBMIT_BUTTON_STATE_CODE)
    return { done: button?.present === true && button?.disabled === true, value: button, detail: button }
  }, { timeoutMs: SHORT_STATE_TIMEOUT_MS })

  playwright.run('fill', ['#eucliBoxUrl', TEST_BOX_URL])
  playwright.run('fill', ['#eucliBoxKey', TEST_BOX_KEY])

  const enabled = await pollUntil('地址与 Key 就绪后提交按钮启用', async () => {
    const button = await playwright.evalValue(SUBMIT_BUTTON_STATE_CODE)
    return { done: button?.present === true && button?.disabled === false, value: button, detail: button }
  }, { timeoutMs: SHORT_STATE_TIMEOUT_MS })

  const masked = await playwright.evalValue(INPUT_STATE_CODE)
  assert(masked?.keyType === 'password', `访问 Key 默认应为 password，实际 ${masked?.keyType || '(缺失)'}`)

  playwright.run('click', ['.eucliConnectReveal'])
  await pollKeyType(playwright, 'text', '显示访问 Key')
  playwright.run('click', ['.eucliConnectReveal'])
  await pollKeyType(playwright, 'password', '再次隐藏访问 Key')

  recordCheck(checks, 'submit-gating', {
    clearedDisabled: cleared.disabled,
    filledDisabled: enabled.disabled,
    maskedType: 'password',
  })
}

async function pollKeyType(playwright, expectedType, description) {
  await pollUntil(description, async () => {
    const state = await playwright.evalValue(INPUT_STATE_CODE)
    return { done: state?.keyType === expectedType, value: state, detail: state }
  }, { timeoutMs: SHORT_STATE_TIMEOUT_MS })
}

async function verifyConnectionAttempt(playwright, checks, initialIssue) {
  const before = await playwright.evalValue(SUBMIT_BUTTON_STATE_CODE)
  assert(before?.present === true && before?.disabled === false, '提交按钮未处于可点击状态')

  playwright.run('click', ['form.eucliConnectForm button[type=submit]'])

  const result = await pollUntil('连接尝试结束并出现失败提示', async () => {
    const form = await playwright.evalValue(FORM_STATE_CODE)
    if (!form?.hasForm) return { done: false, detail: form }
    const button = await playwright.evalValue(SUBMIT_BUTTON_STATE_CODE)
    const issue = String(form.issue || '')
    const saving = button?.present === true && String(button.text || '').includes('连接中')
    const done = !saving && issue !== '' && issue !== initialIssue && issue.includes('127.0.0.1:1')
    return { done, value: { issue, button }, detail: { issue, button, saving } }
  }, { timeoutMs: CONNECT_TIMEOUT_MS })

  assert(!String(result.button?.text || '').includes('连接中'), '连接尝试结束后提交按钮仍停留在「连接中…」')
  recordCheck(checks, 'connection-attempt', { issue: result.issue })
  await assertNoRuntimeErrors(playwright, '连接尝试后')
}

async function verifyConfigPersistence(playwright, settings, initialIssue) {
  playwright.run('reload')
  await playwright.evalValue(INSTALL_ERROR_LISTENER_CODE)
  const form = await waitForConnectionForm(playwright, settings, '刷新后')
  assert(String(form.issue || '') !== initialIssue, '刷新后连接提示仍为初始未配置文案，配置持久化未生效')

  const value = await pollUntil('刷新后回填已持久化的业务端地址', async () => {
    const state = await playwright.evalValue(INPUT_STATE_CODE)
    return { done: state?.url === TEST_BOX_URL, value: state, detail: state }
  }, { timeoutMs: UI_READY_TIMEOUT_MS })

  return { url: value.url }
}

async function assertNoRuntimeErrors(playwright, stageLabel) {
  const state = await playwright.evalValue(READ_ERRORS_CODE)
  assert(state?.installed === true, `${stageLabel}：window.__eucliVerifyErrors 未安装`)
  assert(state.items.length === 0, `${stageLabel}：页面捕获到未处理异常：${state.items.join(' | ')}`)
  return state
}

async function verifyConsoleClean(playwright) {
  const stdout = playwright.run('console', ['error'])
  const resultText = extractResultText(stdout)
  const errorLines = resultText.split(/\r?\n/).map((line) => line.trim()).filter((line) => CONSOLE_ERROR_LINE_PATTERN.test(line))
  const known = errorLines.filter((line) => isKnownConsoleNoise(line))
  const unexpected = errorLines.filter((line) => !isKnownConsoleNoise(line))
  assert(unexpected.length === 0, `控制台存在未预期错误：\n${unexpected.join('\n')}`)
  log(`控制台错误检查：共 ${errorLines.length} 条，已知开发噪声 ${known.length} 条，未预期 0 条`)
  return { total: errorLines.length, known: known.length }
}

function captureScreenshot(playwright, evidenceDir) {
  const screenshotPath = path.join(evidenceDir, 'ui-light-verified.png')
  fs.rmSync(screenshotPath, { force: true })
  playwright.run('screenshot', [`--filename=${screenshotPath}`])
  assert(fs.existsSync(screenshotPath), `截图未生成：${screenshotPath}`)
  const stat = fs.statSync(screenshotPath)
  assert(stat.size > SCREENSHOT_MIN_BYTES, `截图体积不足：${stat.size} 字节（要求 > ${SCREENSHOT_MIN_BYTES}）`)
  log(`截图已保存：${screenshotPath}（${stat.size} 字节）`)
  return screenshotPath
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
const run = isInnerMode ? runInner : () => runOuter(process.argv.slice(2))
run().then((code) => {
  process.exitCode = code
})
