import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { LauncherError } from './errors.mjs'

const DEFAULT_LINUX_APP = '/opt/deepseek-harness/deepseek-harness'

/**
 * 解析启动器需要的全部文件系统路径。
 * 平台与存在性判定均可注入，便于测试；默认跟随当前进程。
 */
export function resolvePaths(env = process.env, { platform = process.platform, exists = fs.existsSync } = {}) {
  if (platform === 'linux') {
    // Linux 路径固定使用 POSIX 语义，避免在其它宿主上注入平台时产生混合分隔符。
    const posix = path.posix
    const home = env.DSH_HOME ?? posix.join(env.HOME ?? os.homedir(), '.dsh')
    const launcherDir = posix.join(home, 'launcher')
    const profilesDir = posix.join(home, 'profiles')
    const sourceRoot = String(env.DSH_SWITCH_SOURCE ?? '').trim()
    const sourceCliEntry = sourceRoot ? posix.join(sourceRoot, 'apps', 'cli', 'src', 'bin.ts') : ''
    const appExe = String(env.DSH_APP ?? '').trim() || DEFAULT_LINUX_APP
    const debInstalled = exists(appExe)
    const sourceInstalled = sourceCliEntry !== '' && exists(sourceCliEntry)
    // deb 优先；否则源码可用时走源码；两者皆无时仍报 deb 缺失。
    const mode = debInstalled ? 'deb' : sourceInstalled ? 'source' : 'deb'
    const jsRuntime = mode === 'source'
      ? (String(env.DSH_SWITCH_NODE ?? '').trim() || 'node')
      : appExe
    return {
      platform, mode, user: env.USER ?? '', home, launcherDir,
      stateFile: posix.join(launcherDir, 'state.json'),
      logDir: posix.join(launcherDir, 'logs'),
      profilesDir,
      desktopProfile: posix.join(profilesDir, 'desktop'),
      webProfile: posix.join(profilesDir, 'web'),
      exe: mode === 'deb' ? appExe : undefined,
      asar: mode === 'deb' ? posix.join(posix.dirname(appExe), 'resources', 'app.asar') : undefined,
      cliJs: mode === 'deb'
        ? posix.join(posix.dirname(appExe), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
        : sourceCliEntry,
      jsRuntime, sourceRoot, sourceCliEntry,
      launcherScript: posix.join(launcherDir, 'dsh-start.sh'),
    }
  }
  // Windows：保持原有字段与行为（Windows 上 path.win32 与 path 等价）。
  const win = path.win32
  const user = env.USERPROFILE ?? ''
  const local = env.LOCALAPPDATA ?? win.join(user, 'AppData', 'Local')
  const home = env.DSH_HOME ?? win.join(user, '.dsh')
  const launcherDir = win.join(home, 'launcher')
  const profilesDir = win.join(home, 'profiles')
  const exe = win.join(local, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')
  const asar = win.join(win.dirname(exe), 'resources', 'app.asar')
  const cliJs = win.join(asar, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
  return {
    platform: 'win32', mode: 'app', user, home, launcherDir,
    stateFile: win.join(launcherDir, 'state.json'),
    logDir: win.join(launcherDir, 'logs'),
    profilesDir,
    desktopProfile: win.join(profilesDir, 'desktop'),
    webProfile: win.join(profilesDir, 'web'),
    exe, asar, cliJs, launcherScript: win.join(launcherDir, 'dsh-start.cmd'),
  }
}

/**
 * 普通 Node 无法读取 app.asar 内部，因此安装判定只看可执行文件与归档本身；
 * 源码模式只看 CLI 入口。
 */
export function assertInstalled(paths, exists = fs.existsSync) {
  if (paths.mode === 'source') {
    if (!exists(paths.sourceCliEntry)) {
      throw new LauncherError('dsh-not-found', `找不到 DSH 源码入口：${paths.sourceCliEntry}`)
    }
    return paths
  }
  if (!exists(paths.exe)) throw new LauncherError('dsh-not-found', `找不到 DeepSeek Harness：${paths.exe}`)
  if (!exists(paths.asar)) throw new LauncherError('dsh-not-found', `找不到 app.asar：${paths.asar}`)
  return paths
}
