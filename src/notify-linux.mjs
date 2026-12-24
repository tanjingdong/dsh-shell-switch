import { execFileSync, spawn } from 'node:child_process'
import { LauncherError } from './errors.mjs'

/** 按优先级探测，返回第一个可用命令；全部缺失时返回 null。 */
export function detectTool(names, { whichFn = defaultWhich } = {}) {
  for (const name of names) if (whichFn(name)) return name
  return null
}

/** 默认用 shell 的 command -v 判断命令是否在 PATH 中。 */
function defaultWhich(name) {
  try {
    execFileSync('sh', ['-c', `command -v ${name}`], { stdio: 'ignore' })
    return true
  } catch { return false }
}

/** 分离运行并丢弃全部标准输入输出：通知工具不得拖住启动器。 */
function runDetached(command, args, { spawnProcess = spawn } = {}) {
  const child = spawnProcess(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
  child.unref?.()
  return { pid: child.pid }
}

/** 用系统默认浏览器打开地址。 */
export function openBrowserLinux({ url, whichFn, spawnProcess } = {}) {
  if (!detectTool(['xdg-open'], { whichFn })) throw new LauncherError('notify-unavailable', '未找到 xdg-open')
  return runDetached('xdg-open', [String(url)], { spawnProcess })
}

/** 经标准输入把地址送进 Wayland/X11 剪贴板工具。 */
export function copyToClipboardLinux({ url, whichFn, spawnProcess = spawn } = {}) {
  const tool = detectTool(['wl-copy', 'xclip', 'xsel'], { whichFn })
  if (!tool) throw new LauncherError('notify-unavailable', '未找到剪贴板工具（wl-copy/xclip/xsel）')
  const args = tool === 'wl-copy' ? [] : tool === 'xclip' ? ['-selection', 'clipboard'] : ['--clipboard', '--input']
  const child = spawnProcess(tool, args, { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })
  child.stdin?.end(String(url))
  child.unref?.()
  return { pid: child.pid }
}

/** 用 zenity/kdialog 弹一个只读提示框。 */
export function showDialogLinux({ url, whichFn, spawnProcess } = {}) {
  const tool = detectTool(['zenity', 'kdialog'], { whichFn })
  if (!tool) throw new LauncherError('notify-unavailable', '未找到弹窗工具（zenity/kdialog）')
  const args = tool === 'zenity'
    ? ['--info', '--title=DSH 外壳切换', `--text=浏览器 Web 已启动。\n\n${url}`]
    : ['--title', 'DSH 外壳切换', '--msgbox', `浏览器 Web 已启动。\n\n${url}`]
  return runDetached(tool, args, { spawnProcess })
}
