import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { relayScriptFile } from './procs.mjs'

/** cmdline 以 NUL 分隔，末尾通常也带一个 NUL。 */
export function parseCmdline(buffer) {
  return String(buffer).split('\0').filter(Boolean)
}

/** 逐个读取 /proc/<pid> 的 status 与 cmdline；进程中途退出则跳过。 */
export async function listProcessesLinux({
  procRoot = '/proc', readdir = fs.readdir, readFile = fs.readFile,
} = {}) {
  const processes = []
  for (const name of await readdir(procRoot)) {
    if (!/^\d+$/.test(name)) continue
    const dir = path.join(procRoot, name)
    let status, cmdline
    try {
      status = await readFile(path.join(dir, 'status'), 'utf8')
      cmdline = await readFile(path.join(dir, 'cmdline'))
    } catch { continue }
    const parentPid = Number(/^PPid:\s+(\d+)/m.exec(status)?.[1] ?? 0)
    const argv = parseCmdline(cmdline)
    processes.push({ pid: Number(name), parentPid, argv, commandLine: argv.join(' ') })
  }
  return processes
}

const slash = (value) => String(value ?? '').replaceAll('\\', '/')

/**
 * 命令行是否为 web 宿主：deb 内 app.asar 的 cli.js web，或源码入口 bin.ts web。
 * 只认 `cli.js web` / `bin.ts web` 相邻形式：安装器的引导命令
 * `bin.ts --profile web` 只是用 web profile 跑插件命令，不是常驻宿主。
 */
export function isWebHostLinux(process, paths) {
  const line = slash(process.commandLine)
  if (!/(?:cli\.js|bin\.ts)\s+web(?:\s|$)/.test(line)) return false
  return line.includes('dsh-desktop-host/lib/cli.js') || line.includes('apps/cli/src/bin.ts')
}

/** 命令行是否为桌面宿主（dsh-desktop-host 的 index.js）。 */
export function isDesktopHostLinux(process) {
  return slash(process.commandLine).includes('dsh-desktop-host/lib/index.js')
}

/**
 * Electron 外壳本身：命令行的可执行文件部分恰好是应用可执行文件（允许后缀参数），
 * 且不是 web 宿主或其子进程。路径按边界比较，避免 `.../deepseek-harness-helper`
 * 之类的前缀误命中。
 */
export function isElectronShellLinux(process, paths) {
  const exe = slash(paths?.exe)
  // exe 为空时 startsWith('') 会匹配一切，必须先排除。
  if (exe === '') return false
  const line = slash(process.commandLine)
  return (line === exe || line.startsWith(`${exe} `))
    && !line.includes('--expose-internals')
    && !line.includes('dsh-desktop-host/lib/cli.js')
}

/** 由本检出目录启动的 relay，按完整脚本路径匹配。 */
export function isRelayProcessLinux(process) {
  return slash(process.commandLine).includes(slash(relayScriptFile))
}

/** 某个 pid 正在监听的 TCP 端口；读取失败视为没有。 */
export async function listListeningPortsLinux(pid, { run = defaultRun } = {}) {
  const { stdout } = await run(['-ltnp'])
  const ports = new Set()
  for (const line of String(stdout ?? '').split('\n')) {
    if (!line.includes(`pid=${pid},`)) continue
    const match = /:(\d+)\s+\S+\s+users:/.exec(line)
    if (match) ports.add(Number(match[1]))
  }
  return [...ports]
}

function defaultRun(args) {
  return new Promise((resolve, reject) => {
    execFile('ss', args, { maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error); else resolve({ stdout })
    })
  })
}

// SIGKILL 之后最多复查 5 次、每次间隔 100ms（约 500ms），确认进程确实消失。
const SIGKILL_RECHECK_ROUNDS = 5
const SIGKILL_RECHECK_INTERVAL_MS = 100

/**
 * 结束进程：始终先 SIGTERM；timeoutMs > 0 时等待优雅退出。
 * 仍存活时，force 才升级到 SIGKILL，否则如实报告 killed:false。
 * ESRCH 表示进程已消失，按成功处理。
 */
export async function killTreeLinux(pid, {
  force = false, timeoutMs = 0, kill = process.kill,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  // signal 0 只做存在性检查；只有 ESRCH 才代表进程消失，
  // 其它错误（如 EPERM）不能当成已经结束。
  const gone = () => {
    try { kill(Number(pid), 0); return false } catch (error) { return error?.code === 'ESRCH' }
  }

  try { kill(Number(pid), 'SIGTERM') } catch (error) {
    if (error?.code === 'ESRCH') return { killed: true, forced: false }
    throw error
  }

  if (timeoutMs > 0) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (gone()) return { killed: true, forced: false }
      await sleep(100)
    }
  }
  if (gone()) return { killed: true, forced: false }
  if (!force) return { killed: false, forced: false }

  try { kill(Number(pid), 'SIGKILL') } catch (error) {
    if (error?.code === 'ESRCH') return { killed: true, forced: true }
    throw error
  }
  // SIGKILL 不可被忽略，但进程仍可能短暂滞留（如 D 状态）；与 Windows 的
  // killTree 一样，不能只凭“已发信号”就报告成功。最多复查 5 次、共约
  // 500ms，sleep 可注入便于测试。
  for (let round = 0; round < SIGKILL_RECHECK_ROUNDS; round += 1) {
    await sleep(SIGKILL_RECHECK_INTERVAL_MS)
    if (gone()) return { killed: true, forced: true }
  }
  throw new Error(`无法结束进程 ${pid}（SIGKILL 后仍然存在）`)
}
