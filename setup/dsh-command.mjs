/**
 * 组装调用 DSH CLI 的命令，供安装/卸载脚本复用：
 * - 源码模式：用 Node 加 tsx 直接执行 TypeScript 入口；
 * - 应用/deb 模式：用 Electron 可执行文件并以 Node 身份执行打包后的 cli.js。
 *
 * 返回值中的 `command` 是程序，`prefix` 是命令前的固定参数，`env` 是环境变量，
 * `cwd` 是工作目录，直接交给 runCli 即可。`paths` 来自 resolvePaths。
 * 源码模式的 `tsx/esm` 需要从 DSH 仓库根目录解析，因此必须在该目录下运行；
 * 应用/deb 模式无此依赖，cwd 为 undefined（交给 spawn 默认行为）。
 * 源码模式不能直接执行 bin.ts：其入口默认不允许管理 desktop profile，
 * 因此用 -e 引导脚本以 `manageDesktopProfile: true` 调用导出的 runCli，
 * 并把 `node -e` 的 argv 改写成 bin.ts 期望的 `[node, 'dsh', ...]` 形状。
 * 前缀末尾的 `--` 用来结束 Node 选项解析，避免转发的 `--profile` 等参数
 * 被 Node 当成自身选项而报 `bad option`。
 */
const BOOTSTRAP = "import('./apps/cli/src/bin.ts').then((m) => { process.argv = [process.execPath, 'dsh', ...process.argv.slice(1)]; return m.runCli({ manageDesktopProfile: true }) })"

export function dshCommand(paths) {
  if (paths.mode === 'source') {
    return {
      command: paths.jsRuntime,
      prefix: ['--import', 'tsx/esm', '-e', BOOTSTRAP, '--'],
      env: { ...process.env },
      cwd: paths.sourceRoot,
    }
  }
  return {
    command: paths.exe,
    prefix: ['--expose-internals', paths.cliJs],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    cwd: undefined,
  }
}
