import fs from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { desktopExec, psQuote } from './autostart.mjs'

// Linux 菜单项文件名：应用菜单与桌面目录共用同一份内容。
export const MENU_FILE = 'dsh-shell-switch.desktop'

// 默认命令执行器：同步运行外部命令，非零退出码视为失败，优先带出启动错误信息。
// windowsHide 与自启模块一致，避免 Windows 下闪出控制台窗口。
function defaultRun(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true })
  if ((result.status ?? 1) !== 0) throw new Error(result.error?.message || result.stderr || `${command} 退出码 ${result.status}`)
  return result
}

/**
 * 计算 Linux 两份 .desktop 的落点：应用菜单固定位于 ~/.local/share/applications，
 * 桌面目录优先取 XDG_DESKTOP_DIR，其次问 xdg-user-dir，最后回退 ~/Desktop。
 */
export function linuxMenuPaths({ home, env, run = defaultRun }) {
  let desktopDir = env.XDG_DESKTOP_DIR
  if (!desktopDir) {
    try { desktopDir = run('xdg-user-dir', ['DESKTOP']).stdout.trim() } catch { desktopDir = '' }
  }
  // xdg-user-dir 在未配置桌面目录时会直接返回 $HOME；那不是桌面，
  // 按约定回退到 ~/Desktop，避免把菜单项写进用户主目录。
  if (!desktopDir || path.posix.resolve(desktopDir) === path.posix.resolve(home)) {
    desktopDir = path.posix.join(home, 'Desktop')
  }
  return {
    applications: path.posix.join(home, '.local', 'share', 'applications', MENU_FILE),
    desktop: path.posix.join(desktopDir, MENU_FILE),
  }
}

// 桌面项 Exec 转义直接复用自启模块，避免两处规则各写一套。
export const execValue = desktopExec

// 菜单入口：Terminal=true 打开终端，Exec 不带参数，双击后进入 8 项菜单。
export function desktopEntry(scriptPath) {
  return ['[Desktop Entry]', 'Type=Application', 'Name=DeepSeek Harness', 'Comment=DSH 外壳切换器', `Exec=${execValue(scriptPath)}`, 'Icon=deepseek-harness', 'Terminal=true', 'Categories=Development;', ''].join('\n')
}

/**
 * 查询用户真实桌面目录：PowerShell 会跟随 OneDrive 等重定向；查询失败或
 * 返回空时回退 `<home>\Desktop`。`run` 可注入，便于测试。
 */
export function windowsDesktopDir({ home, run = defaultRun }) {
  try {
    // 桌面路径常含中文；Windows PowerShell 5.1 重定向 stdout 使用 OEM 代码页，
    // 不先切到 UTF-8 会读成乱码，导致快捷方式落到错误目录。与 src/shortcut.mjs 一致。
    const result = run('powershell.exe', ['-NoProfile', '-Command', "[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); [Environment]::GetFolderPath('Desktop')"])
    const found = String(result?.stdout ?? '').trim()
    if (found) return found
  } catch {
    // PowerShell 不可用：按默认位置处理。
  }
  return path.win32.join(home, 'Desktop')
}

// Windows 桌面快捷方式落点：默认用户主目录下的 Desktop（Unicode 文件名）。
export function windowsShortcutPath({ home, desktopDir = path.win32.join(home, 'Desktop') }) {
  return path.win32.join(desktopDir, 'DSH 外壳切换.lnk')
}

/**
 * 创建菜单入口：Linux 写应用菜单与桌面两份 .desktop（0755）；
 * Windows 用 PowerShell WScript.Shell 在桌面建指向启动器的快捷方式。
 * `run` 与 `fsImpl` 均可注入，便于测试替换命令执行与文件系统实现。
 */
export async function createMenuEntries({ platform, home, env, scriptPath, run = defaultRun, fsImpl = fs }) {
  if (platform === 'linux') {
    const files = linuxMenuPaths({ home, env, run })
    const content = desktopEntry(scriptPath)
    await fsImpl.mkdir(path.posix.dirname(files.applications), { recursive: true })
    await fsImpl.writeFile(files.applications, content, 'utf8')
    await fsImpl.chmod(files.applications, 0o755)
    await fsImpl.mkdir(path.posix.dirname(files.desktop), { recursive: true })
    await fsImpl.writeFile(files.desktop, content, 'utf8')
    await fsImpl.chmod(files.desktop, 0o755)
    return files
  }
  const desktopDir = windowsDesktopDir({ home, run })
  const file = windowsShortcutPath({ home, desktopDir })
  const script = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut(${psQuote(file)});$s.TargetPath=${psQuote(scriptPath)};$s.WindowStyle=1;$s.Save();if (!(Test-Path -LiteralPath ${psQuote(file)})) { throw '未能创建快捷方式' }`
  run('powershell.exe', ['-NoProfile', '-Command', script])
  return { shortcut: file }
}

/**
 * 删除菜单入口：与创建对称。Linux 两份 .desktop 都删除且忽略不存在；
 * Windows 只在快捷方式仍指向本插件的启动器时才删除，同名但指向别处的
 * 快捷方式属于用户，卸载必须保留（返回 kept 标记）。
 */
export async function removeMenuEntries({ platform, home, env, scriptPath, run = defaultRun, fsImpl = fs }) {
  if (platform === 'linux') {
    const files = linuxMenuPaths({ home, env, run })
    await fsImpl.rm(files.applications, { force: true })
    await fsImpl.rm(files.desktop, { force: true })
    return files
  }
  if (!scriptPath) throw new Error('缺少启动器路径，无法判断快捷方式归属，已保留桌面快捷方式')
  const desktopDir = windowsDesktopDir({ home, run })
  const file = windowsShortcutPath({ home, desktopDir })
  // PowerShell 中 `}; else` 是语法错误：让 if/else 留在同一个片段里。
  const script = [
    `$f=${psQuote(file)}`,
    `if (Test-Path -LiteralPath $f) { $s=(New-Object -ComObject WScript.Shell).CreateShortcut($f)`,
    `if ($s.TargetPath -ieq ${psQuote(scriptPath)}) { Remove-Item -LiteralPath $f -Force -ErrorAction Stop; 'removed' } else { 'kept' }`,
    `} else { 'missing' }`,
  ].join('; ')
  const result = run('powershell.exe', ['-NoProfile', '-Command', script])
  const status = String(result?.stdout ?? '').trim().split(/\r?\n/).pop()
  return { shortcut: file, removed: status === 'removed', kept: status === 'kept' }
}
