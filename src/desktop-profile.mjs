import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

/**
 * 默认执行器：同步运行命令并归一化结果。
 * 未拿到退出码时按失败处理，避免把信号中断误判为成功。
 */
function defaultRun(command, args, options) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  }
}

/**
 * 无窗口初始化 desktop profile：借应用自带的 initProfile 写入 web bundles。
 * deb/app 模式以 ELECTRON_RUN_AS_NODE 复用 exe；源码模式用 jsRuntime + tsx。
 * profile 已初始化（存在 package.json）时直接跳过。
 */
export function ensureDesktopProfile({ paths, exists = fs.existsSync, run = defaultRun }) {
  if (exists(path.join(paths.desktopProfile, 'package.json'))) return { created: false }
  let code
  if (paths.mode === 'source') {
    // 仓库根 node_modules 不暴露工作区包，改以 CLI 为锚点按 Node 解析规则查找。
    const anchor = path.join(paths.sourceRoot, 'apps', 'cli', 'package.json')
    code = `const { createRequire } = require('node:module')\n`
      + `const req = createRequire(${JSON.stringify(anchor)})\n`
      + `const { initProfile } = req('@deepseek-ai/dsh-app-boot')\n`
      + `const { PROFILE_TEMPLATES } = req('@deepseek-ai/dsh-official-bundles')\n`
      + `initProfile(${JSON.stringify(paths.desktopProfile)}, [...PROFILE_TEMPLATES.web.bundles, '@deepseek-ai/dsh-desktop-host'])\n`
  } else {
    const modulesRoot = path.join(paths.asar, 'dsh', 'node_modules')
    const appBoot = path.join(modulesRoot, '@deepseek-ai', 'dsh-app-boot')
    const bundles = path.join(modulesRoot, '@deepseek-ai', 'dsh-official-bundles')
    code = `const { initProfile } = require(${JSON.stringify(appBoot)})\n`
      + `const { PROFILE_TEMPLATES } = require(${JSON.stringify(bundles)})\n`
      + `initProfile(${JSON.stringify(paths.desktopProfile)}, [...PROFILE_TEMPLATES.web.bundles, '@deepseek-ai/dsh-desktop-host'])\n`
  }
  const invocation = paths.mode === 'source'
    ? { command: paths.jsRuntime, args: ['--import', 'tsx/esm', '-e', code], options: { cwd: paths.sourceRoot } }
    : { command: paths.exe, args: ['-e', code], options: { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } } }
  const result = run(invocation.command, invocation.args, invocation.options)
  if (result.code !== 0) {
    const detail = result.error?.message || result.stderr || result.stdout || '无输出'
    throw new Error(
      `desktop profile 初始化失败（退出码 ${result.code}）：${detail}。`
      + '请先启动一次桌面版，然后重跑安装器',
    )
  }
  return { created: true }
}
