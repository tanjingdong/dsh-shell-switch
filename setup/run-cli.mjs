import { spawn } from 'node:child_process'

/**
 * Run the DSH CLI, capturing stdout so callers can inspect a dump.
 * 程序、固定前缀参数与 env 由 setup/dsh-command.mjs 统一给出，
 * 源码模式（node + tsx）与应用/deb 模式（Electron as Node）共用此执行器。
 * cwd 可选：源码模式需在 DSH 仓库根目录运行，才能解析 tsx/esm。
 */
export function runCli(file, args, { spawnFn = spawn, env = process.env, cwd } = {}) {
  return new Promise((resolve) => {
    let stdout = ''
    const child = spawnFn(file, args, {
      env,
      cwd,
      stdio: ['ignore', 'pipe', 'inherit'],
      windowsHide: true,
    })
    child.stdout.on('data', (chunk) => { stdout += chunk.toString() })
    child.on('error', () => resolve({ code: 1, stdout }))
    child.on('exit', (code) => resolve({ code: code ?? 1, stdout }))
  })
}
