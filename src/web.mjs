import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LauncherError } from './errors.mjs'
import { createProcessTools } from './platform.mjs'
import { probePort } from './ports.mjs'
import { buildWebInvocation } from './webinvoke.mjs'

const RELAY_SCRIPT = fileURLToPath(new URL('./relay.mjs', import.meta.url))

// 结束进程的默认实现按宿主平台选择（Linux 不再调用 taskkill）。
const DEFAULT_TOOLS = createProcessTools()

/** CLI arguments for the web profile, one trusted host per extra address. */
export function buildWebArgs({ port, addresses = [], host = '127.0.0.1' }) {
  return [
    'web', '--host', host, '--port', String(port), '--no-open',
    ...addresses.flatMap((address) => ['--trusted-host', `${address}:${port}`]),
  ]
}

/** The tokenised url the host prints once it listens. */
export function extractTokenUrl(text) {
  const match = /https?:\/\/[^\s"'<>]*\?token=[^\s"'<>]+/.exec(String(text ?? ''))
  return match ? match[0] : null
}

/** The token carried by a tokenised url, or '' when there is none. */
export function tokenFromUrl(url) {
  if (!url) return ''
  try {
    return new URL(url).searchParams.get('token') ?? ''
  } catch {
    return ''
  }
}

/** An HTTP answer at `/` means the host really serves, not just accepts TCP. */
export async function httpReady(port, fetchImpl = globalThis.fetch, timeoutMs = 2000) {
  try {
    await fetchImpl(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(timeoutMs) })
    return true
  } catch {
    return false
  }
}

/** Poll until the port accepts connections and answers HTTP. */
export async function waitReady({
  port, timeoutMs = 60000, probe = probePort, httpProbe = httpReady, intervalMs = 500,
}) {
  const deadline = Date.now() + timeoutMs
  do {
    if (await probe(port) && await httpProbe(port)) return true
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  } while (Date.now() < deadline)
  return false
}

/**
 * Spawn the host detached, with its output going to a file and never to a
 * pipe. The launcher exits as soon as the switch is done: on Windows a
 * non-detached child is taken down with its parent, and a pipe would close
 * with the launcher too, so the host would die right after being reported up.
 * 启动形式由 buildWebInvocation 生成的 invocation 描述。
 */
export function spawnWebHost({ invocation, logFile, spawnImpl = spawn }) {
  // Truncate: a reused port must not leave an old token url behind for
  // waitForToken to hand to the browser.
  const out = logFile ? fs.openSync(logFile, 'w') : 'ignore'
  try {
    const child = spawnImpl(invocation.command, invocation.args, {
      cwd: invocation.cwd,
      env: invocation.env,
      windowsHide: true,
      detached: true,
      stdio: ['ignore', out, out],
    })
    child.unref?.()
    return child
  } finally {
    if (typeof out === 'number') fs.closeSync(out)
  }
}

/** Read the token url out of the host's log file. */
export async function waitForToken({
  file, timeoutMs = 15000, intervalMs = 100, read = (target) => fs.readFileSync(target, 'utf8'),
}) {
  const deadline = Date.now() + timeoutMs
  do {
    let text = ''
    try {
      text = read(file)
    } catch {
      text = ''
    }
    const url = extractTokenUrl(text)
    if (url) return url
    if (Date.now() >= deadline) break
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  } while (Date.now() < deadline)
  throw new LauncherError(
    'no-token-url',
    `web 没有在 ${timeoutMs}ms 内打印带 token 的地址（日志：${file}）`,
  )
}

/** The relay must outlive the launcher, so it runs as its own detached node process. */
function defaultSpawnRelay({ targetPort, listenPort, addresses }) {
  const child = spawn(process.execPath, [
    RELAY_SCRIPT,
    '--target-port', String(targetPort),
    '--listen-port', String(listenPort),
    '--addresses', (addresses ?? []).join(','),
  ], { detached: true, stdio: 'ignore', windowsHide: true })
  child.unref()
  return { pid: child.pid }
}

/** Open the tokenised url in the default browser; a reporting channel calls it. */
export function openBrowser(url) {
  spawn('cmd', ['/c', 'start', '', url], { windowsHide: true, detached: true, stdio: 'ignore' }).unref()
}

/**
 * The token url is the only way into the host, and the host is detached from
 * the launcher's console, so put it where a human can copy it: clipboard plus
 * a dialog. The url travels through the environment, so no quoting bugs.
 */
const CLIPBOARD_SCRIPT = 'Add-Type -AssemblyName System.Windows.Forms; '
  + 'Set-Clipboard -Value $env:DSH_TOOLS_URL'

const DIALOG_SCRIPT = [
  'Add-Type -AssemblyName System.Windows.Forms',
  '$u = $env:DSH_TOOLS_URL',
  '[void][System.Windows.Forms.MessageBox]::Show('
  + '"浏览器 Web 已启动。`n`n$u`n`n地址已复制到剪贴板，可直接粘贴到浏览器。", '
  + '"DSH 外壳工具", '
  + '[System.Windows.Forms.MessageBoxButtons]::OK, '
  + '[System.Windows.Forms.MessageBoxIcon]::Information)',
].join('; ')

/**
 * A bare detached powershell exits with code 0 and runs nothing, so the script
 * goes through cmd (which gives it a console) as an encoded command (which
 * needs no quoting), with the url passed in the environment.
 */
function runPowerShell({ script, url, spawnProcess = spawn, env = process.env, logFile }) {
  const out = logFile ? fs.openSync(logFile, 'a') : 'ignore'
  try {
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const child = spawnProcess(
      'cmd.exe',
      ['/c', 'powershell.exe', '-NoProfile', '-STA', '-EncodedCommand', encoded],
      {
        env: { ...env, DSH_TOOLS_URL: String(url ?? '') },
        detached: true,
        stdio: ['ignore', out, out],
        windowsHide: true,
      },
    )
    child.unref?.()
    return { pid: child.pid }
  } finally {
    if (typeof out === 'number') fs.closeSync(out)
  }
}

/** Put the url on the clipboard; the dialog is a separate channel now. */
export function copyToClipboard({ url, spawnProcess = spawn, env = process.env, logFile } = {}) {
  return runPowerShell({ script: CLIPBOARD_SCRIPT, url, spawnProcess, env, logFile })
}

export function showUrlDialog({ url, spawnProcess = spawn, env = process.env, logFile } = {}) {
  return runPowerShell({ script: DIALOG_SCRIPT, url, spawnProcess, env, logFile })
}

/**
 * Start the web host and publish it through a separate relay process.
 * Every failure unwinds what this call already started.
 */
export async function startWeb({
  paths, port, addresses = [], logFile, spawnProcess = spawnWebHost, wait = waitReady,
  readLog, spawnRelay = defaultSpawnRelay, kill = DEFAULT_TOOLS.killTree,
  onSpawn = async () => {}, notifyUrl = async () => {}, tokenTimeoutMs = 15000, log = () => {},
}) {
  const webLog = logFile ?? path.join(paths.logDir ?? os.tmpdir(), `web-host-${port}.log`)
  const invocation = buildWebInvocation({ paths, port, addresses })
  const child = spawnProcess({ invocation, logFile: webLog })
  let relayPid = null
  const failed = new Promise((resolve) => child.once('error', (error) => resolve({ error })))

  try {
    await onSpawn(child.pid)
    const outcome = await Promise.race([wait({ port }).then((ready) => ({ ready })), failed])
    if (outcome.error) {
      throw new LauncherError('spawn-failed', `无法启动 web：${outcome.error?.message ?? outcome.error}`)
    }
    if (!outcome.ready) {
      throw new LauncherError('start-timeout', `web 在端口 ${port} 上没有就绪（日志：${webLog}）`)
    }
    const url = await waitForToken({ file: webLog, timeoutMs: tokenTimeoutMs, read: readLog })
    if (addresses.length > 0) {
      relayPid = (await spawnRelay({ targetPort: port, listenPort: port, addresses, log }))?.pid ?? null
    }
    log(`[web] 主机日志：${webLog}`)
    try {
      await notifyUrl({ url, relayPid, logFile: webLog })
    } catch (error) {
      // The url also lives in state and the log; a failed dialog must not
      // tear down a host that is already listening.
      log(`[web] 无法显示地址对话框：${error?.message ?? error}`)
    }
    return { pid: child.pid, port, url, relayPid, child, logFile: webLog }
  } catch (error) {
    if (relayPid) await kill(relayPid, { force: true }).catch(() => {})
    if (child.pid) await kill(child.pid, { force: true }).catch(() => {})
    throw error
  }
}

/** Stop the host: the relay first, then the host process tree. */
export async function stopWeb({ relayPid, pid, kill = DEFAULT_TOOLS.killTree }) {
  const result = { killed: true, forced: false }
  if (relayPid) await kill(relayPid, { force: true }).catch(() => {})
  if (pid) return await kill(pid, { force: true })
  return result
}
