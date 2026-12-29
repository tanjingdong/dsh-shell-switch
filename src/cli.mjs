import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline/promises'
import { LauncherError } from './errors.mjs'
import { createLogger } from './log.mjs'
import { assertInstalled, resolvePaths } from './paths.mjs'
import { reservePort } from './ports.mjs'
import { readState, writeState } from './state.mjs'
import { registerAutoStart, unregisterAutoStart } from './autostart.mjs'
import { renderLauncherScript, writeLauncherScript } from './launcher-script.mjs'
import { fetchBusy, currentHostPort, detectCurrent, startClient, status, stopEverything, switchTo } from './launcher.mjs'
import { reportSwitch, sendWebhook } from './report.mjs'
import { readReportConfig, loadStartReportConfig, reportConfigFile } from './report-config.mjs'
import { copyToClipboard, openBrowser, showUrlDialog, startWeb, tokenFromUrl } from './web.mjs'
import { copyToClipboardLinux, openBrowserLinux, showDialogLinux } from './notify-linux.mjs'

const COMMANDS = ['menu', 'client', 'web', 'status', 'stop', 'restart', 'autostart', 'launcher']

/** 解析 argv：命令、可选动作，以及 --force/--now/--json 标记。 */
export function parseArgs(argv = []) {
  let force = false
  let now = false
  let json = false
  const positional = []
  for (const arg of argv) {
    if (arg === '--force') force = true
    else if (arg === '--now') now = true
    else if (arg === '--json') json = true
    else positional.push(arg)
  }
  const [command = 'menu', action = null] = positional
  if (!COMMANDS.includes(command)) {
    throw new LauncherError('bad-args', `未知命令：${command}。可用：${COMMANDS.join(' / ')}`)
  }
  if (command === 'autostart' && !['on', 'off'].includes(action)) {
    throw new LauncherError('bad-args', '用法：autostart on|off')
  }
  if (command === 'launcher' && action !== 'generate') {
    throw new LauncherError('bad-args', '用法：launcher generate')
  }
  return { command, action, force, now, json }
}

/** Machine-readable status, for the setup scripts and anything else scripted. */
export function statusJson(info = {}) {
  return {
    current: info.current ?? null,
    port: info.port ?? null,
    url: info.url ?? null,
  }
}

/** What to warn before stopping the desktop client, if anything. */
export function stopNotice(current, now = false) {
  if (current !== 'client') return null
  if (now) return '正在立即结束桌面客户端：未保存的内容会丢失'
  return '正在关闭桌面客户端：未保存的内容可能丢失；要立即结束请加 --now'
}

/** Say so instead of finishing silently when the target is already running. */
export function noopNotice(current) {
  if (!current) return null
  return `当前已经是${current === 'client' ? '桌面客户端' : '浏览器 Web'}，无需切换`
}

/** Printed before a stop that may take a moment, so the window is not blank. */
export function stopStartLine(current) {
  if (!current) return null
  return `正在停止${current === 'client' ? '桌面客户端' : '浏览器 Web'}…`
}

/** What `stop` ended, in words a user can check against the task list. */
export function stopResultLine({ current, killed = [] } = {}) {
  const label = current === 'client' ? '桌面客户端' : current === 'web' ? '浏览器 Web' : null
  const pids = killed.join('、')
  if (!current) {
    return killed.length > 0 ? `已结束残留的 relay 进程（pid ${pids}）` : '没有外壳在运行'
  }
  if (killed.length === 0) return `${label}的进程已经不在了，无需停止`
  return `已停止${label}（结束 ${killed.length} 个进程：${pids}）`
}

/**
 * One status line, including the pid and token url when the state recorded them.
 * 只在确实检测到外壳时显示 PID/端口/地址，避免停止后把旧进程号或过期
 * token 地址当成当前状态。
 */
export function statusLine(info = {}) {
  const current = info.current ?? '没有外壳在运行'
  const pid = info.current && info.pid ? `（PID ${info.pid}）` : ''
  const port = info.current && info.port ? `（端口 ${info.port}）` : ''
  const url = info.current && info.url ? `\n地址：${info.url}` : ''
  return `当前：${current}${pid}${port}${url}`
}

/**
 * The web shell always starts on 3080 when it can. Reusing the desktop host's
 * random port would change the browser origin, which drops the web app's
 * storage and re-shows its first-run notice.
 */
export function preferredPortFor(target, state) {
  if (target === 'web') return 3080
  return state?.port ?? 3080
}

/**
 * 按平台给出通知通道的默认实现：Linux 用系统工具，Windows 沿用 web.mjs。
 * deps 注入始终优先，既有测试接缝不变。
 */
function defaultNotifiers(paths) {
  if (paths?.platform === 'linux') {
    return {
      open: ({ url }) => openBrowserLinux({ url }),
      copy: ({ url }) => copyToClipboardLinux({ url }),
      dialog: ({ url }) => showDialogLinux({ url }),
    }
  }
  return {
    open: ({ url }) => openBrowser(url),
    copy: ({ url }) => copyToClipboard({
      url, logFile: path.join(paths.logDir, 'url-clipboard.log'),
    }),
    dialog: ({ url }) => showUrlDialog({
      url, logFile: path.join(paths.logDir, 'url-dialog.log'),
    }),
  }
}

/**
 * Report a finished switch through the channels the user enabled.
 * A report failure is logged and never changes the switch result.
 */
export async function runReport({ paths, info, deps = {} } = {}) {
  const log = deps.log ?? (() => {})
  const read = deps.read ?? ((file) => readReportConfig(file))
  const report = deps.report ?? ((args) => reportSwitch(args))
  const notifiers = defaultNotifiers(paths)
  try {
    const config = deps.config ?? await read(reportConfigFile(paths))
    return await report({
      config,
      info,
      open: deps.open ?? notifiers.open,
      copy: deps.copy ?? notifiers.copy,
      dialog: deps.dialog ?? notifiers.dialog,
      send: deps.send ?? ((args) => sendWebhook(args)),
      log,
    })
  } catch (error) {
    log(`[report] 上报失败：${error?.message ?? error}`)
    return null
  }
}

/** The no-argument menu. */
export function renderMenu() {
  return [
    'DSH 外壳工具',
    '',
    '  1) 启动 GUI',
    '  2) 启动 WEB 服务',
    '  3) 查看当前运行状态',
    '  4) 停止当前服务',
    '  5) 重启当前服务',
    '  6) 注册开机自启（WEB）',
    '  7) 卸载开机自启（WEB）',
    '  8) 退出',
    '',
    '选择 [1-8]：',
  ].join('\n')
}

const CHOICES = {
  1: 'client', 2: 'web', 3: 'status', 4: 'stop', 5: 'restart', 6: 'autostart-on', 7: 'autostart-off', 8: 'exit',
}

async function promptChoice() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    for (;;) {
      const answer = (await rl.question(renderMenu())).trim()
      if (CHOICES[answer]) return CHOICES[answer]
    }
  } finally {
    rl.close()
  }
}

async function askYesNo(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = (await rl.question(`${question} `)).trim().toLowerCase()
    return answer === 'y' || answer === 'yes'
  } finally {
    rl.close()
  }
}

/**
 * Switch, and when the host is busy let an interactive caller confirm and
 * force. A command line caller never gets that prompt; it must pass --force.
 */
export async function switchWithConsent(target, deps, {
  interactive = false, confirm = null, switchToImpl = switchTo,
} = {}) {
  try {
    return await switchToImpl(target, deps)
  } catch (error) {
    const retriable = error?.code === 'busy' || error?.code === 'busy-unconfirmed'
    if (!interactive || !confirm || !retriable) throw error
    const proceed = await confirm(`${error.message}\n仍然切换？这可能切断正在运行的回合。[y/N]`)
    if (!proceed) throw error
    return await switchToImpl(target, { ...deps, force: true })
  }
}

/**
 * 读取最新状态：ctx.readState 可注入，默认用 state.mjs 的实现。
 * 菜单一次会话里会连续执行多个动作，快照会过期，每次使用前都要重读。
 */
async function latestState(ctx) {
  const read = ctx.readState ?? readState
  return read(ctx.paths?.stateFile)
}

/**
 * 首次启动的中文提示：列出即将自动发布的网卡，或说明只监听回环。
 * 发布列表随后可在 Web 配置页收窄。
 */
export function firstRunNotice(config) {
  if (config?.network?.loopbackOnly) {
    return '首次启动：已选择仅回环，仅监听 127.0.0.1。'
  }
  const addresses = config?.network?.addresses ?? []
  if (addresses.length === 0) {
    return '首次启动：未发现可发布的非回环网卡，仅监听 127.0.0.1。'
  }
  return `首次启动：将发布到网卡 ${addresses.join('、')}；可在 Web 配置页收窄。`
    + '注意：该服务具备终端与文件能力，请只在可信网络发布。'
}

/** 启动目标外壳：原 run() 的启动分支原样抽出；成功返回 0。 */
export async function startTarget(target, ctx, {
  loadConfig = loadStartReportConfig,
  readConfig = readReportConfig,
  switchShell = switchWithConsent,
  startWebImpl = startWeb,
  report = runReport,
} = {}) {
  const { paths, write, force, interactive } = ctx
  const state = await latestState(ctx)
  const preferredPort = preferredPortFor(target, state)
  const busyPort = await currentHostPort({ paths, state })
  // 首次自动发布只属于 WEB 启动：GUI 启动没有 relay，也不该抢先写出一份
  // 此刻的网卡快照，否则之后的 WEB 首次启动会被误判为非首次而跳过发布。
  const { config: runtimeConfig, firstRun } = target === 'web'
    ? await loadConfig(reportConfigFile(paths))
    : { config: await readConfig(reportConfigFile(paths)), firstRun: false }
  if (target === 'web' && firstRun) write(firstRunNotice(runtimeConfig))
  const publishAddresses = runtimeConfig.network.loopbackOnly
    ? []
    : runtimeConfig.network.addresses
  let startedUrl = ''

  const switched = await switchShell(target, {
    paths, force, log: write,
    port: preferredPort,
    relayPid: state?.relayPid,
    pickPort: () => reservePort(preferredPort),
    prepare: async () => write('预检通过'),
    busyProbe: async () => (busyPort ? fetchBusy({ port: busyPort }) : null),
    startWeb: async ({ port }) => {
      const result = await startWebImpl({
        paths, port, addresses: publishAddresses, log: write,
        onSpawn: (pid) => writeState(paths.stateFile, {
          mode: 'web', pid, port, startedAt: new Date().toISOString(),
        }),
      })
      startedUrl = result.url
      await writeState(paths.stateFile, {
        mode: 'web', pid: result.pid, port: result.port, url: result.url,
        relayPid: result.relayPid, startedAt: new Date().toISOString(),
      })
      return result
    },
    startClient: async () => {
      const ready = await startClient({ paths })
      await writeState(paths.stateFile, {
        mode: 'client', pid: ready.pid, port: ready.port,
        shellPid: ready.shellPid, startedAt: new Date().toISOString(),
      })
      return ready
    },
  }, { interactive: interactive === true, confirm: askYesNo })

  if (switched?.switched) {
    const IP_addresses = target === 'web'
      ? (publishAddresses.length > 0 ? publishAddresses.join(',') : '127.0.0.1')
      : ''
    await report({
      paths,
      info: {
        target,
        port: switched.port ?? preferredPort,
        url: startedUrl,
        token: tokenFromUrl(startedUrl),
        time: new Date().toISOString(),
        IP_addresses,
      },
      deps: { log: write, config: runtimeConfig },
    })
  } else {
    const notice = noopNotice(switched?.current)
    if (notice) write(notice)
  }
  return 0
}

/** 停止当前外壳：原 run() 的 stop 分支原样抽出；成功返回 0，失败返回 1。 */
export async function stopCurrent(ctx, {
  detect = detectCurrent, stop = stopEverything, writeStateImpl = writeState,
} = {}) {
  const { paths, write, now } = ctx
  const state = await latestState(ctx)
  const current = await detect({ paths })
  const notice = stopNotice(current, now)
  if (notice) write(notice)
  const startLine = stopStartLine(current)
  if (startLine) write(startLine)
  const result = await stop({
    paths, state, current, timeoutMs: now ? 0 : 10000,
  })
  if (!result.current && result.killed.length === 0) {
    write(stopResultLine(result))
    return 0
  }
  // 外壳已停止：token 地址、端口与进程号随即失效，必须清掉，避免后续
  // status 或后续切换误用旧 pid/relay；mode/stoppedAt 保留用于说明最后
  // 停掉的是什么。
  await writeStateImpl(paths.stateFile, {
    ...state,
    mode: result.current,
    pid: null,
    shellPid: null,
    relayPid: null,
    port: null,
    url: null,
    stoppedAt: new Date().toISOString(),
  })
  write(stopResultLine(result))
  return result.killed.length > 0 || !result.current ? 0 : 1
}

/** 输出当前状态；--json 时输出机器可读的一行。 */
export async function runStatus(ctx) {
  const info = await status({ paths: ctx.paths, state: await latestState(ctx) })
  ctx.write(ctx.json ? JSON.stringify(statusJson(info)) : statusLine(info))
  return 0
}

/**
 * 注册或卸载开机自启。`home` 必须是操作系统用户主目录（不是 DSH home），
 * 因为 XDG autostart 固定在 ~/.config/autostart。
 */
export async function runAutostart(mode, ctx) {
  const home = process.env.HOME ?? os.homedir()
  if (mode === 'on') {
    await registerAutoStart({
      platform: ctx.paths.platform, home, env: process.env, scriptPath: ctx.paths.launcherScript,
    })
  } else {
    await unregisterAutoStart({ platform: ctx.paths.platform, home, env: process.env })
  }
  ctx.write(mode === 'on' ? '已注册开机自启（WEB）' : '已卸载开机自启（WEB）')
  return 0
}

/** 生成启动器脚本并输出路径。 */
export async function runLauncherGenerate(ctx) {
  const { paths, write } = ctx
  const content = renderLauncherScript({
    platform: paths.platform,
    pluginDir: path.resolve(import.meta.dirname, '..'),
    mode: paths.mode,
    jsRuntime: paths.jsRuntime ?? process.execPath,
    sourceRoot: paths.sourceRoot ?? '',
  })
  await writeLauncherScript({ file: paths.launcherScript, content, platform: paths.platform })
  write(`已生成启动器：${paths.launcherScript}`)
  return 0
}

/** 重启：当前有外壳则先停再以同一目标启动，否则直接启动 web。 */
export async function restartCurrent(ctx, { detect = detectCurrent, stop = stopCurrent, start = startTarget } = {}) {
  const current = await detect({ paths: ctx.paths })
  if (current) {
    const code = await stop(ctx)
    if (code !== 0) return code
  }
  return start(current ?? 'web', ctx)
}

const quitWithStatus = (value) => (typeof value === 'number' ? value : 0)

/** 菜单动作分发。 */
export async function dispatch(choice, ctx) {
  if (choice === 'status') return runStatus(ctx)
  if (choice === 'stop') return quitWithStatus(await stopCurrent(ctx))
  if (choice === 'restart') return quitWithStatus(await restartCurrent(ctx))
  if (choice === 'autostart-on' || choice === 'autostart-off') {
    return runAutostart(choice === 'autostart-on' ? 'on' : 'off', ctx)
  }
  return quitWithStatus(await startTarget(choice, ctx))
}

/**
 * 菜单循环：反复提示并分发，直到 exit 或某个动作以非零码结束。
 * 每次提示前先输出当前状态；状态读取失败只提示原因，不阻断菜单。
 * 单个动作抛出的 LauncherError（如无 DISPLAY、源码模式不支持 GUI）只打印
 * 中文原因并回到菜单；菜单应该能继续处理其它动作，而不是整个退出。
 */
export async function runMenu(ctx, {
  prompt = promptChoice, route = dispatch, readStatus = status,
} = {}) {
  for (;;) {
    ctx.state = await latestState(ctx)
    try {
      const info = await readStatus({ paths: ctx.paths, state: ctx.state })
      ctx.write(statusLine(info))
    } catch (error) {
      ctx.write(`读取当前状态失败：${error?.message ?? error}`)
    }
    const choice = await prompt()
    if (choice === 'exit') return 0
    // 同一会话里前面的动作可能已改写状态，每次分发前都重读，避免用旧快照。
    ctx.state = await latestState(ctx)
    let code
    try {
      code = await route(choice, ctx)
    } catch (error) {
      if (!(error instanceof LauncherError)) throw error
      ctx.write(error.message)
      continue
    }
    if (code !== 0) return code
  }
}

/** Run one command and return the process exit code. */
export async function run(argv = process.argv.slice(2), overrides = {}) {
  const parsed = overrides.parsed ?? parseArgs(argv)
  const { command, action, force, now, json } = parsed
  const paths = overrides.paths ?? resolvePaths()
  assertInstalled(paths)
  const logger = overrides.logger ?? createLogger({ paths })
  const write = (message) => logger.log(message)
  const readStateFn = overrides.readState ?? readState
  const state = await readStateFn(paths.stateFile)
  // interactive 仅在菜单里为真：命令行调用不弹确认，必须显式 --force。
  const ctx = {
    paths, state, readState: readStateFn, json, force, now, write, interactive: command === 'menu',
  }

  if (command === 'menu') return runMenu(ctx)
  if (command === 'status') return runStatus(ctx)
  if (command === 'stop') return quitWithStatus(await stopCurrent(ctx))
  if (command === 'restart') return quitWithStatus(await restartCurrent(ctx))
  if (command === 'autostart') return runAutostart(action, ctx)
  if (command === 'launcher') return runLauncherGenerate(ctx)
  return quitWithStatus(await startTarget(command, ctx))
}

if (process.argv[1]?.endsWith('cli.mjs')) {
  const logger = createLogger({ paths: resolvePaths() })
  run(process.argv.slice(2), { logger }).then((code) => process.exit(code)).catch((error) => {
    logger.error(`\n${error?.message ?? error}`)
    logger.error(`日志：${logger.file}`)
    process.exit(1)
  })
}
