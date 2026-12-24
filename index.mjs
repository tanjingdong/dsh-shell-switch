import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLogger } from './src/log.mjs'
import { detectCurrent } from './src/launcher.mjs'
import { profileHealth } from './src/health.mjs'
import { resolvePaths } from './src/paths.mjs'
import { buildWebhookBody, sendWebhook } from './src/report.mjs'
import { TEMPLATE_SAMPLE, readReportConfig, reportConfigFile } from './src/report-config.mjs'
import { createDesktopShortcut, shortcutSpec } from './src/shortcut.mjs'
import { createHandoffRoutes } from './routes.mjs'
import { createChannelHost } from './src/channel/host.mjs'
import { mountChannelRoutes } from './src/channel/routes.mjs'

export const name = 'dsh-shell-switch'
export const inject = ['webServer']

const REPO_ROOT = fileURLToPath(new URL('.', import.meta.url))

// Re-exported for the route wiring and for tests; the implementation moved to
// src/shortcut.mjs so the installer does not have to import the plugin host.
export { shortcutSpec }

const LAUNCHER_CLI = fileURLToPath(new URL('./src/cli.mjs', import.meta.url))
const LAUNCHER_CWD = path.dirname(path.dirname(LAUNCHER_CLI))

function vendoredNode(env) {
  const home = env.USERPROFILE
  return home ? path.join(home, '.dsh', 'plugins', 'rea-bundle', 'vendor', 'node', 'node.exe') : null
}

/** Prefer an explicit node, then rea's vendored node, then PATH. */
export function resolveNodeBinary({ env = process.env, exists = fs.existsSync } = {}) {
  const explicit = env.DSH_SWITCH_NODE
  if (explicit && exists(explicit)) return explicit
  const vendored = vendoredNode(env)
  if (vendored && exists(vendored)) return vendored
  return 'node'
}

/**
 * 启动器子进程的环境：deb/app 模式复用应用内置 Node，需要 ELECTRON_RUN_AS_NODE；
 * 源码模式的普通 node 不需要该标记。
 */
export function launcherEnv(paths, env = process.env) {
  return { ...env, ...(paths?.mode === 'source' ? {} : { ELECTRON_RUN_AS_NODE: '1' }) }
}

/**
 * Spawn the launcher detached so it survives this host being closed. A spawn
 * failure used to vanish; it now lands in the launcher log with a manual
 * command the user can run.
 */
export function createLauncherSpawner({
  spawnFn = spawn, nodeBinary = 'node', cwd = LAUNCHER_CWD, env = process.env, log = () => {},
} = {}) {
  return (target) => {
    const child = spawnFn(nodeBinary, [LAUNCHER_CLI, target, '--force'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      cwd,
      env,
    })
    child.on?.('error', (error) => {
      log(`[switch] 无法启动切换器（${nodeBinary}）：${error?.message ?? error}。可手动运行 dsh-switch ${target}`)
    })
    child.unref()
    return child.pid
  }
}

/** Count the work a switch would cut. null means "cannot confirm". */
export function readActivity(ctx) {
  try {
    const get = (key) => (typeof ctx?.get === 'function' ? ctx.get(key) : ctx?.[key])
    const registry = get('agents')
    const list = registry && typeof registry.list === 'function' ? registry.list() : null
    if (!Array.isArray(list)) return null
    const count = (value) => {
      if (!value) return 0
      const items = typeof value.list === 'function' ? value.list() : value
      return Array.isArray(items) ? items.length : 0
    }
    const inbox = get('inbox') ?? {}
    return {
      agents: list.filter((entry) => entry?.status === 'running').length,
      jobs: count(get('jobs')),
      inbox: Boolean(inbox?.nextTurn || inbox?.nextStep),
      approvals: count(inbox?.approvals),
    }
  } catch {
    return null
  }
}

function send(res, result) {
  res.statusCode = result.status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.end(result.body)
}

/** Every path the client calls; each must be registered or the host 404s it. */
export const ROUTE_PATHS = [
  '/dsh-switch/state',
  '/dsh-switch/handoff',
  '/dsh-switch/report-config',
  '/dsh-switch/interfaces',
  '/dsh-switch/report-test',
  '/dsh-switch/shortcut',
  '/dsh-switch/health',
]

/** Mount the shared handler on every route the client calls. */
export function mountRoutes(host, routes) {
  const server = host?.webServer
  if (!server || typeof server.register !== 'function' || typeof host.effect !== 'function') return false
  const handler = (req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > 8192) req.destroy()
    })
    req.on('end', () => {
      const remote = { remoteAddress: req.socket?.remoteAddress }
      Promise.resolve(routes.handle(req.method, req.url, req.headers, remote, body))
        .then((result) => send(res, result))
        .catch(() => send(res, { status: 500, body: JSON.stringify({ error: 'handler-error' }) }))
    })
    req.on('error', () => send(res, { status: 500, body: JSON.stringify({ error: 'request-error' }) }))
  }
  for (const path of ROUTE_PATHS) {
    host.effect(() => server.register({ kind: 'exact', path, handler }))
  }
  return true
}

/** Mount a route table on whichever host provides `webServer`. */
export function createMount(routes, channelRoutes = null) {
  return (host) => {
    mountRoutes(host, routes)
    if (channelRoutes) mountChannelRoutes(host, channelRoutes)
  }
}

export function apply(ctx) {
  const paths = resolvePaths()
  const logger = createLogger({ paths })
  const spawnLauncher = createLauncherSpawner({
    // Linux 的 resolvePaths 提供 jsRuntime（deb 为应用可执行文件）；Windows 回退到原解析逻辑。
    nodeBinary: paths.jsRuntime ?? resolveNodeBinary(),
    env: launcherEnv(paths),
    log: logger.log,
  })
  const routes = createHandoffRoutes({
    spawnLauncher,
    readActivity: () => readActivity(ctx),
    // Lets the panel say "already there" instead of flashing nothing.
    readCurrent: async () => {
      try {
        return await detectCurrent({ paths })
      } catch {
        return null
      }
    },
    readHealth: () => profileHealth({
      profilesDir: paths.profilesDir,
      command: `node "${path.join(REPO_ROOT, 'setup', 'cutover.mjs')}"`,
    }),
    createShortcut: () => createDesktopShortcut(shortcutSpec()),
    sendTest: async () => {
      const config = await readReportConfig(reportConfigFile(paths))
      if (!config.report.webhook) return { ok: false, error: '网络通道未开启' }
      const body = buildWebhookBody(config, {
        url: 'http://127.0.0.1:3080/?token=test',
        token: 'test',
        port: 3080,
        target: 'web',
        time: new Date().toISOString(),
        IP_addresses: TEMPLATE_SAMPLE.IP_addresses,
      })
      return await sendWebhook({ url: config.webhook.url, body })
    },
  })

  const channel = createChannelHost({ paths, logger: logger.log })
  void channel.start().catch((error) => {
    logger.log(`[channel] 启动失败：${String(error?.message ?? error)}`)
  })
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => { void channel.dispose() }, 'dsh-shell-switch: channel')
  }

  // The inject callback must return nothing: a returned value is taken as a
  // disposer, and every route registered here would be removed right after.
  const mount = createMount(routes, channel.routes)

  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], mount)
      return
    } catch {
      /* fall through */
    }
  }
  if (ctx.webServer) mount(ctx)
}
