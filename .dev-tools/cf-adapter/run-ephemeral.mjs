import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

// eucli-run 动作入口：只依赖 Node 内置模块，不写任何磁盘文件。
// 把一次正式打包 / 回归测试放进 eucli-cf 临时分支隔离执行：
// package 成功时保留临时分支（产物 ZIP 留在其运行区），由 package-cleanup 统一退役。

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const EPHEMERAL_PKG_PREFIX = '000-ephemeral/pkg-'

function cmdQuote(value) {
  const raw = String(value)
  if (!raw) return '""'
  if (!/[\s"^&|<>%]/.test(raw)) return raw
  return `"${raw.replaceAll('%', '%%').replace(/["^]/g, m => `^${m}`)}"`
}

function cfSpawnSpec(args) {
  if (process.platform === 'win32') {
    return {
      command: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', ['eucli-cf.cmd', ...args].map(cmdQuote).join(' ')],
    }
  }
  return { command: 'eucli-cf', args }
}

function cfJson(args, cwd) {
  const spec = cfSpawnSpec(args)
  const result = spawnSync(spec.command, spec.args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (result.error) throw result.error
  const stdout = String(result.stdout || '').trim()
  if (result.status !== 0) {
    let reason = ''
    try {
      reason = String(JSON.parse(stdout)?.reason || '').trim()
    } catch {
      // 非 JSON 输出时回显原始 stdout
    }
    const stderr = String(result.stderr || '').trim()
    throw new Error(reason || stdout || stderr || `eucli-cf ${args.join(' ')} 失败（退出码 ${result.status}）`)
  }
  try {
    return JSON.parse(stdout)
  } catch {
    throw new Error(`eucli-cf ${args.join(' ')} 输出不是合法 JSON: ${stdout.slice(0, 500)}`)
  }
}

function waitJob(jobId, cwd) {
  for (let round = 0; round < 6; round += 1) {
    const job = cfJson(['wait', jobId, '--timeout', '300'], cwd)
    if (job.state === 'running') continue
    if (job.state !== 'succeeded') {
      const reason = String(job?.result?.reason || job?.reason || '').trim()
      throw new Error(`作业 ${jobId} 未成功（state=${job.state}${reason ? `: ${reason}` : ''}）`)
    }
    return job
  }
  throw new Error(`作业 ${jobId} 等待超时（6 轮后仍在运行）`)
}

function retireBranch(branch, cwd) {
  const job = cfJson(['branch', 'retire', branch], cwd)
  waitJob(job.id, cwd)
  process.stderr.write(`[cf-ephemeral] retired ${branch}\n`)
}

function openBranch(branch) {
  const job = cfJson(['branch', 'new', branch], repoRoot)
  return waitJob(job.id, repoRoot)
}

function execInBranch(branch, worktree, command, stdoutTarget) {
  const spec = cfSpawnSpec(['exec', '--branch', branch, '--', ...command])
  return new Promise((resolve, reject) => {
    const child = spawn(spec.command, spec.args, { cwd: worktree, shell: false, stdio: ['ignore', stdoutTarget, 'inherit'] })
    child.on('error', reject)
    child.on('exit', code => resolve(code ?? 1))
  })
}

async function cmdPackage() {
  const branch = `000-ephemeral/pkg-${Date.now().toString(36)}-${process.pid}`
  const job = openBranch(branch)
  if (job?.result?.depsStatus === 'failed') {
    retireBranch(branch, repoRoot)
    throw new Error(`临时分支 ${branch} 依赖准备失败`)
  }
  const worktree = String(job?.result?.worktree || '').trim()
  if (!worktree) {
    retireBranch(branch, repoRoot)
    throw new Error(`临时分支 ${branch} 未返回工作树路径`)
  }

  try {
    const chunks = []
    const spec = cfSpawnSpec(['exec', '--branch', branch, '--', 'node', '.dev-tools/cf-adapter/index.mjs', 'package'])
    const child = spawn(spec.command, spec.args, { cwd: worktree, shell: false, stdio: ['ignore', 'pipe', 'inherit'] })
    child.stdout.on('data', chunk => chunks.push(chunk))
    const code = await new Promise((resolve, reject) => {
      child.on('error', reject)
      child.on('exit', exitCode => resolve(exitCode ?? 1))
    })
    const output = Buffer.concat(chunks).toString('utf8').trim()
    if (code !== 0) throw new Error(`临时分支 ${branch} 打包失败（退出码 ${code}）`)
    let parsed
    try {
      parsed = JSON.parse(output)
    } catch {
      throw new Error(`临时分支 ${branch} 打包输出不是合法 JSON: ${output.slice(0, 500)}`)
    }
    if (!parsed?.zipPath) throw new Error(`临时分支 ${branch} 打包输出缺少 zipPath`)
    process.stdout.write(`${JSON.stringify({ ...parsed, branch })}\n`)
  } catch (error) {
    try {
      retireBranch(branch, repoRoot)
    } catch (retireError) {
      throw new Error(`${error.message}；且退役临时分支 ${branch} 失败: ${retireError.message}`)
    }
    throw error
  }
}

async function cmdPackageCleanup() {
  const targetBranch = String(process.argv[3] || '').trim()
  const retired = []
  if (targetBranch) {
    if (!targetBranch.startsWith(EPHEMERAL_PKG_PREFIX)) {
      throw new Error(`拒绝退役非临时打包分支: ${targetBranch}`)
    }
    retireBranch(targetBranch, repoRoot)
    retired.push(targetBranch)
  } else {
    const status = cfJson(['status'], repoRoot)
    const branches = Array.isArray(status.branches) ? status.branches : []
    for (const entry of branches) {
      const name = String(entry?.name || '')
      if (!name.startsWith(EPHEMERAL_PKG_PREFIX)) continue
      retireBranch(name, repoRoot)
      retired.push(name)
    }
  }
  process.stdout.write(`${JSON.stringify({ status: 'ok', retired })}\n`)
}

async function cmdTest() {
  const branch = `000-ephemeral/test-${Date.now().toString(36)}-${process.pid}`
  const job = openBranch(branch)
  const worktree = String(job?.result?.worktree || '').trim()
  let exitCode = 1
  try {
    if (!worktree) throw new Error(`临时分支 ${branch} 未返回工作树路径`)
    if (job?.result?.depsStatus === 'failed') throw new Error(`临时分支 ${branch} 依赖准备失败`)
    exitCode = await execInBranch(branch, worktree, ['npm', 'run', 'test'], 'inherit')
  } finally {
    retireBranch(branch, repoRoot)
  }
  process.exitCode = exitCode
}

async function main() {
  const sub = String(process.argv[2] || '').trim()
  switch (sub) {
    case 'package':
      await cmdPackage()
      break
    case 'package-cleanup':
      await cmdPackageCleanup()
      break
    case 'test':
      await cmdTest()
      break
    default:
      throw new Error(`未知子命令: ${sub || '(空)'}（支持 package / package-cleanup / test）`)
  }
}

main().catch(error => {
  process.stderr.write(`[cf-ephemeral] ${String(error?.message || error)}\n`)
  process.exitCode = 1
})
