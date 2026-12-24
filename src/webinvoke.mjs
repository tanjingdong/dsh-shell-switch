import { LauncherError } from './errors.mjs'

/**
 * 生成 web 主机的启动调用描述。
 * deb/app 模式复用 Windows 的 exe + cli.js 形式，并开启 ELECTRON_RUN_AS_NODE；
 * 源码模式用 node + tsx 直接运行 bin.ts，工作目录固定为源码根。
 */
export function buildWebInvocation({ paths, port, addresses = [], host = '127.0.0.1' }) {
  const args = ['web', '--host', host, '--port', String(port), '--no-open',
    ...addresses.flatMap((address) => ['--trusted-host', `${address}:${port}`])]
  if (paths.mode === 'source') {
    return {
      command: paths.jsRuntime,
      args: ['--import', 'tsx/esm', paths.sourceCliEntry, ...args],
      cwd: paths.sourceRoot,
      env: { ...process.env },
    }
  }
  return {
    command: paths.exe,
    args: ['--expose-internals', paths.cliJs, ...args],
    cwd: undefined,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  }
}

/**
 * 生成桌面客户端（GUI）的启动调用描述。
 * 源码模式没有可直接启动的 GUI 入口，明确拒绝并交由上层给出中文提示。
 * Linux 上没有 DISPLAY 就没有图形会话，启动只会失败；提前给出中文原因，
 * 菜单捕获后继续循环，而不是让 Electron 在后台无声退出。
 */
export function buildGuiInvocation({ paths }) {
  const platform = paths.platform ?? process.platform
  if (paths.mode === 'source') {
    throw new LauncherError('gui-unsupported', '源码模式请用 pnpm run start:desktop 启动桌面客户端')
  }
  if (platform === 'linux' && !String(process.env.DISPLAY ?? '').trim()) {
    throw new LauncherError('gui-unavailable', '当前环境没有图形会话（DISPLAY），无法启动桌面客户端')
  }
  if (!paths.exe) {
    throw new LauncherError('gui-unavailable', '未找到桌面客户端可执行文件，无法启动桌面客户端；请检查 DSH_APP 或重跑安装器')
  }
  // 由 web 主机拉起的启动器会继承 ELECTRON_RUN_AS_NODE；若原样传给 GUI，
  // Electron 会以 node 模式运行并立即退出，窗口不会出现，必须剥离。
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  return { command: paths.exe, args: [], cwd: undefined, env }
}
