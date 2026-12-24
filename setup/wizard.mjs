import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline/promises'
import { assertInstalled, resolvePaths } from '../src/paths.mjs'
import { detectCurrent, stopEverything } from '../src/launcher.mjs'
import { readState } from '../src/state.mjs'
import { ensureDesktopProfile as ensureDesktopProfileImpl } from '../src/desktop-profile.mjs'
import { renderLauncherScript, writeLauncherScript } from '../src/launcher-script.mjs'
import { createMenuEntries as createMenuEntriesImpl, removeMenuEntries as removeMenuEntriesImpl } from '../src/menu-entry.mjs'
import { unregisterAutoStart as unregisterAutoStartImpl } from '../src/autostart.mjs'
import { applyCutover, revertCutover } from './cutover.mjs'
import { install } from './install.mjs'
import { uninstall } from './uninstall.mjs'

// 插件根目录：既是启动器脚本的 PLUGIN_DIR，也是 CLI 入口所在位置。
const PLUGIN_DIR = path.resolve(import.meta.dirname, '..')

const LABEL = { client: '桌面客户端', web: '浏览器 Web' }

/** 之前联接遗留的备份目录，按名称倒序（最新在前）。 */
function findBackups(profilesDir) {
  try {
    return fs.readdirSync(profilesDir)
      .filter((name) => /^web\.bak-/.test(name))
      .sort()
      .reverse()
      .map((name) => path.join(profilesDir, name))
  } catch {
    return []
  }
}

/**
 * 引导式安装/卸载，Windows 与 Linux 走同一条流程：
 * 所有步骤都复用启动器与插件自身的模块，没有第二套实现。
 * 各步骤均可注入，便于测试替换副作用；默认实现按当前平台工作。
 */
export async function runWizard({
  mode = 'install',
  paths = resolvePaths(),
  exists = fs.existsSync,
  detect,
  stop,
  ensureDesktopProfile = () => ensureDesktopProfileImpl({ paths, exists }),
  cutover = applyCutover,
  installPlugin = install,
  uninstallPlugin = uninstall,
  generateLauncher = () => {
    const content = renderLauncherScript({
      platform: paths.platform,
      pluginDir: PLUGIN_DIR,
      mode: paths.mode,
      jsRuntime: paths.jsRuntime ?? process.execPath,
      sourceRoot: paths.sourceRoot ?? '',
    })
    return writeLauncherScript({ file: paths.launcherScript, content, platform: paths.platform })
  },
  createMenuEntries = () => createMenuEntriesImpl({
    platform: paths.platform,
    home: os.homedir(),
    env: process.env,
    scriptPath: paths.launcherScript,
  }),
  removeMenuEntries = () => removeMenuEntriesImpl({
    platform: paths.platform,
    home: os.homedir(),
    env: process.env,
    scriptPath: paths.launcherScript,
  }),
  unregisterAutoStart = () => unregisterAutoStartImpl({
    platform: paths.platform,
    home: process.env.HOME ?? os.homedir(),
    env: process.env,
  }),
  listBackups,
  revert = revertCutover,
  ask = defaultAsk,
  startWeb = async () => {
    const { spawnSync } = await import('node:child_process')
    const runtime = paths.jsRuntime ?? process.execPath
    const result = spawnSync(runtime, [path.join(PLUGIN_DIR, 'src', 'cli.mjs'), 'web', '--force'], {
      stdio: 'inherit',
      env: { ...process.env, ...(paths.mode === 'source' ? {} : { ELECTRON_RUN_AS_NODE: '1' }) },
    })
    if ((result.status ?? 1) !== 0) throw new Error(`启动 WEB 失败（退出码 ${result.status}）`)
  },
  log = () => {},
} = {}) {
  assertInstalled(paths, exists)

  const probe = detect ?? (() => detectCurrent({ paths }))
  const stopShell = stop ?? (async ({ current }) => {
    const state = await readState(paths.stateFile)
    return stopEverything({ paths, state, current })
  })
  const backups = listBackups ?? (() => findBackups(paths.profilesDir))

  const steps = []
  const current = await probe()
  if (current) {
    const label = LABEL[current] ?? current
    const answer = await ask(`检测到「${label}」正在运行，${mode === 'install' ? '安装' : '卸载'}前需要先停止它。现在停止吗？(y/N) `)
    if (!/^y/i.test(String(answer ?? '').trim())) {
      log('已取消，没有做任何改动。')
      return { cancelled: true, steps }
    }
    // 停止失败必须中止：在仍在运行的外壳上安装会破坏 profile。
    await stopShell({ paths, current })
    steps.push('stop')
    log('已停止外壳。')
  }

  if (mode === 'uninstall') {
    await uninstallPlugin({ paths })
    steps.push('uninstall')
    log('插件已从 desktop profile 移除。')

    // 后续清理是尽力而为：插件已经移除，单项失败不应把卸载拖成半途而废。
    // Windows 上同名但指向别处的快捷方式属于用户，removeMenuEntries 会报告
    // kept；此时如实说明保留，不能声称已删除。
    try {
      const removedMenu = await removeMenuEntries()
      steps.push('menu-entries')
      log(removedMenu?.kept
        ? '菜单入口保留（同名快捷方式不是本插件创建的）。'
        : '已删除菜单入口。')
    } catch (error) {
      log(`未能删除菜单入口（${error?.message ?? error}）。`)
    }

    // 没有启动器路径时不做删除，也不记录这一步。
    if (paths.launcherScript) {
      try {
        fs.rmSync(paths.launcherScript, { force: true })
        steps.push('launcher')
        log('已删除启动器脚本。')
      } catch (error) {
        log(`未能删除启动器脚本（${error?.message ?? error}）。`)
      }
    }

    try {
      await unregisterAutoStart()
      steps.push('autostart')
      log('已卸载开机自启。')
    } catch (error) {
      log(`未能卸载开机自启（${error?.message ?? error}）。`)
    }

    const found = await backups()
    if (found.length === 0) {
      log('没有找到联接备份，保留现状（web 仍指向 desktop）。')
      return { cancelled: false, steps }
    }
    const name = found[0].split(/[\\/]/).pop()
    const answer = await ask(`发现联接备份「${name}」。要把 web 回滚成这个备份吗？(y/N) `)
    if (/^y/i.test(String(answer ?? '').trim())) {
      await revert({ profilesDir: paths.profilesDir, backupPath: found[0] })
      steps.push('revert')
      log(`已回滚到 ${name}。`)
    } else {
      log('保留联接。')
    }
    return { cancelled: false, steps }
  }

  // 先无窗口初始化 desktop profile，再建立联接；旧的“必须已启动过一次”检查已移除。
  const profile = await ensureDesktopProfile()
  steps.push('profile')
  log(profile?.created ? '已初始化 desktop profile。' : 'desktop profile 已存在，跳过初始化。')

  const plan = await cutover({ profilesDir: paths.profilesDir, platform: paths.platform })
  steps.push('cutover')
  log(plan.steps.length === 0
    ? 'web 已经是联接，无需改动。'
    : `已建立联接并验证；原目录备份为 ${plan.backupPath ?? '(无)'}`)

  await installPlugin({ paths })
  steps.push('install')
  log('插件已安装进 desktop profile。')

  // 启动器失败不撤销安装：可重跑安装器补齐。
  let launcherFailed = false
  try {
    await generateLauncher()
    steps.push('launcher')
    log(`已生成启动器：${paths.launcherScript ?? '(未知)'}`)
  } catch (error) {
    launcherFailed = true
    log(`未能生成启动器（${error?.message ?? error}）。安装已完成，可重新运行安装器补齐启动器。`)
  }

  // 菜单入口指向启动器：启动器没生成时跳过创建，避免留下无法使用的入口。
  // 入口失败同样不撤销已完成的安装：插件可用，可重跑安装器补齐。
  let menuResult = null
  let menuFailed = false
  let menuSkipped = false
  if (launcherFailed) {
    menuSkipped = true
    log('已跳过菜单入口：启动器未生成，入口会指向不存在的文件；重新运行安装器可一并补齐。')
  } else {
    try {
      menuResult = await createMenuEntries()
      steps.push('menu-entries')
      log('已创建菜单入口。')
    } catch (error) {
      menuFailed = true
      log(`未能创建菜单入口（${error?.message ?? error}）。安装已完成，可重新运行安装器补齐入口。`)
    }
  }

  let startedWeb = false
  const answer = await ask('现在启动 WEB 吗？(Y/n)')
  // 空回答、y、yes 都视为“是”，与常见命令行默认值一致。
  if (/^(y|yes)?$/i.test(String(answer ?? '').trim())) {
    try {
      await startWeb()
      startedWeb = true
      steps.push('start-web')
      log('已启动 WEB。')
    } catch (error) {
      // 启动失败不改变“安装已完成”的结论：入口与启动器已经就位。
      log(`未能启动 WEB（${error?.message ?? error}）。安装已完成，稍后可从启动器启动。`)
    }
  } else {
    log('已跳过启动 WEB。')
  }

  log('安装完成：')
  log(`  DSH 位置：${paths.mode === 'source' ? (paths.sourceRoot ?? '(未知)') : (paths.exe ?? '(未知)')}`)
  log(`  插件目录：${PLUGIN_DIR}`)
  log(`  启动器：${paths.launcherScript ?? '(未知)'}`)
  log(`  入口：${menuSkipped
    ? '未创建（启动器未生成），重跑安装器可一并补齐'
    : menuFailed
      ? '创建失败，可重跑安装器补齐'
      : menuEntrySummary(paths.platform, menuResult)}`)
  log(`  联接：${plan.steps.length === 0 ? '已是联接' : `已建立（备份：${plan.backupPath ?? '(无)'}）`}`)
  if (startedWeb) {
    log('  WEB 已启动（地址见上方 CLI 输出）。')
  } else if (launcherFailed) {
    log('  启动器未生成，重跑安装器补齐后再启动 WEB。')
  } else {
    log(`  运行 ${paths.launcherScript ?? '启动器'} 可启动 WEB。`)
  }
  return { cancelled: false, steps }
}

/** 摘要中的入口路径：Linux 列出应用菜单与桌面两份，Windows 列出桌面快捷方式。 */
function menuEntrySummary(platform, result) {
  if (!result) return '(未知)'
  if (platform === 'linux') {
    return `应用菜单 ${result.applications}；桌面 ${result.desktop}`
  }
  return `桌面快捷方式 ${result.shortcut}`
}

/** Ask on the console; returns '' when stdin closes, so piping stays safe. */
async function defaultAsk(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await rl.question(question)
  } catch {
    return ''
  } finally {
    rl.close()
  }
}

function waitForEnter() {
  if (!process.stdin.isTTY) return Promise.resolve()
  return defaultAsk('\n按回车键关闭此窗口')
}

if (process.argv[1]?.endsWith('wizard.mjs')) {
  const mode = process.argv.includes('--uninstall') ? 'uninstall' : 'install'
  const say = (line) => process.stdout.write(`${line}\n`)
  runWizard({ mode, ask: defaultAsk, log: say })
    .then(async (result) => {
      if (result.cancelled) return waitForEnter()
      // 安装摘要已由 runWizard 输出，这里只补卸载结论。
      if (mode === 'uninstall') {
        say('')
        say('卸载完成。插件目录还在，可以直接删除。')
      }
      return waitForEnter()
    })
    .catch(async (error) => {
      process.stderr.write(`\n未完成：${error?.message ?? error}\n`)
      await waitForEnter()
      process.exit(1)
    })
}
