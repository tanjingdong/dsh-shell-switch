import fs from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

/**
 * 计算开机自启文件路径：
 * Linux 为 XDG autostart 的 .desktop 文件，Windows 为启动文件夹中的快捷方式。
 *
 * 注意：Linux 分支的 `home` 必须是 **操作系统用户主目录**（Task 9 应传
 * `env.HOME ?? os.homedir()`），因为 XDG autostart 固定位于 `~/.config/autostart`，
 * 而不是 DSH 自己的 home（`~/.dsh`）。Windows 分支忽略 `home`，由 `env.APPDATA`
 * 定位启动文件夹。
 *
 * 路径语义与宿主平台解耦：Linux 固定 POSIX，Windows 固定 win32，
 * 这样在任意宿主（包括 Windows CI）上注入 platform 都能得到正确分隔符。
 */
export function autostartFile({ platform, home, env }) {
  if (platform === 'linux') {
    return path.posix.join(home, '.config', 'autostart', 'dsh-shell-switch-web.desktop')
  }
  return path.win32.join(env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'DSH Web.lnk')
}

/**
 * 生成 PowerShell 单引号字符串字面量：单引号内的 `$`、反引号、反斜杠都不会被
 * 插值或转义，唯一需要处理的是 `'` 本身——按 PowerShell 规则双写为 `''`。
 * 菜单入口模块复用此转义，保持与自启快捷方式一致。
 */
export function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

// 渲染 Linux 桌面项 Exec 字段：含空白时按规范加双引号并转义保留字符，`%` 需写成 `%%`。
// 菜单入口模块也复用此函数，保证两处桌面项规则一致。
export function desktopExec(scriptPath) {
  const escaped = String(scriptPath).replace(/%/g, '%%')
  if (!/\s/.test(escaped)) return escaped
  return `"${escaped.replace(/[\\"`$]/g, '\\$&')}"`
}

// 渲染 Linux 桌面项：以 `web` 参数执行启动器，走完整启动流程而非静默模式。
function desktopEntry(scriptPath) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=DSH Web 自启',
    `Exec=${desktopExec(scriptPath)} web`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n')
}

// 默认命令执行器：同步调用外部命令，非零退出码视为失败，优先带出启动错误信息。
function defaultRun(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true })
  if ((result.status ?? 1) !== 0) {
    const detail = result.error?.message || result.stderr || `${command} 退出码 ${result.status}`
    throw new Error(detail)
  }
}

// 生成创建快捷方式的 PowerShell 脚本：目标为启动器脚本，参数 web，窗口最小化；
// Save 后回查文件，避免 Save 静默失败被误判为成功。
function shortcutScript(file, scriptPath) {
  return `$s=(New-Object -ComObject WScript.Shell).CreateShortcut(${psQuote(file)});`
    + `$s.TargetPath=${psQuote(scriptPath)};$s.Arguments='web';$s.WindowStyle=7;$s.Save();`
    + `if (!(Test-Path -LiteralPath ${psQuote(file)})) { throw '未能创建快捷方式' }`
}

/**
 * 注册开机自启：Linux 写 .desktop 文件，Windows 通过 PowerShell 建启动文件夹快捷方式。
 * `home` 为操作系统用户主目录（见 autostartFile）；`run` 与 `fsImpl` 均可注入，
 * 便于测试替换命令执行与文件系统实现。
 */
export async function registerAutoStart({ platform, home, env, scriptPath, run = defaultRun, fsImpl = fs }) {
  const file = autostartFile({ platform, home, env })
  if (platform === 'linux') {
    await fsImpl.mkdir(path.posix.dirname(file), { recursive: true })
    await fsImpl.writeFile(file, desktopEntry(scriptPath), 'utf8')
    return file
  }
  await run('powershell.exe', ['-NoProfile', '-Command', shortcutScript(file, scriptPath)])
  return file
}

/**
 * 卸载开机自启：Linux 删除 .desktop 文件（不存在也不报错）；
 * Windows 仅在快捷方式存在时删除，重复卸载保持幂等。
 */
export async function unregisterAutoStart({ platform, home, env, run = defaultRun, fsImpl = fs }) {
  const file = autostartFile({ platform, home, env })
  if (platform === 'linux') { await fsImpl.rm(file, { force: true }); return file }
  const quoted = psQuote(file)
  await run('powershell.exe', ['-NoProfile', '-Command',
    `if (Test-Path -LiteralPath ${quoted}) { Remove-Item -LiteralPath ${quoted} -Force -ErrorAction Stop }`])
  return file
}

/**
 * 查询开机自启状态：仅检查自启文件是否存在，不执行额外命令。
 */
export async function autostartStatus({ platform, home, env, fsImpl = fs }) {
  const file = autostartFile({ platform, home, env })
  try { await fsImpl.access(file); return true } catch { return false }
}
