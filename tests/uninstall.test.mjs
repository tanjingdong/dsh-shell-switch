import { test } from 'node:test'
import assert from 'node:assert/strict'
import { uninstall } from '../setup/uninstall.mjs'

const paths = { exe: 'e.exe', asar: 'a.asar', cliJs: 'cli.js', desktopProfile: 'p\\desktop', webProfile: 'p\\web' }
const exists = () => true
const sourcePaths = {
  mode: 'source',
  jsRuntime: 'node',
  sourceRoot: '/src',
  sourceCliEntry: '/src/apps/cli/src/bin.ts',
  cliJs: '/src/apps/cli/src/bin.ts',
}

test('uninstall removes the plugin from the desktop profile', async () => {
  const calls = []
  const run = async (file, args) => { calls.push(args.join(' ')); return { code: 0, stdout: '' } }
  await uninstall({ paths, exists, detect: async () => null, run })
  assert.equal(calls.length, 1)
  assert.match(calls[0], /plugin --profile desktop remove dsh-shell-switch/)
})

test('uninstall refuses to touch a profile while a shell is running', async () => {
  let ran = false
  await assert.rejects(
    uninstall({ paths, exists, detect: async () => 'client', run: async () => { ran = true; return { code: 0, stdout: '' } } }),
    /先关闭/,
  )
  assert.equal(ran, false)
})

test('uninstall reports the exit code when the CLI refuses', async () => {
  const run = async () => ({ code: 3, stdout: '' })
  await assert.rejects(uninstall({ paths, exists, detect: async () => null, run }), /退出码 3/)
})

test('uninstall leaves the junction alone, because it is shared', async () => {
  const run = async () => ({ code: 0, stdout: '' })
  const keep = await uninstall({ paths, exists, detect: async () => null, run })
  assert.equal(keep, true)
})

test('源码模式用 node + tsx 卸载源码入口，并在 DSH 仓库根目录运行', async () => {
  const calls = []
  const run = async (file, args, options) => {
    calls.push({ file, args, env: options?.env, cwd: options?.cwd })
    return { code: 0, stdout: '' }
  }
  await uninstall({ paths: sourcePaths, exists, detect: async () => null, run })
  assert.equal(calls[0].file, 'node')
  assert.deepEqual(calls[0].args.slice(0, 3), ['--import', 'tsx/esm', '-e'])
  assert.match(calls[0].args[3], /manageDesktopProfile/)
  assert.equal(calls[0].args[4], '--')
  assert.deepEqual(calls[0].args.slice(5), ['plugin', '--profile', 'desktop', 'remove', 'dsh-shell-switch'])
  assert.equal(calls[0].env.ELECTRON_RUN_AS_NODE, undefined)
  assert.equal(calls[0].cwd, '/src')
})

test('应用/deb 模式用 exe 卸载打包 CLI 并设置 ELECTRON_RUN_AS_NODE', async () => {
  const calls = []
  const run = async (file, args, options) => {
    calls.push({ file, args, env: options?.env, cwd: options?.cwd })
    return { code: 0, stdout: '' }
  }
  await uninstall({ paths: { ...paths, mode: 'deb' }, exists, detect: async () => null, run })
  assert.equal(calls[0].file, 'e.exe')
  assert.deepEqual(calls[0].args, ['--expose-internals', 'cli.js', 'plugin', '--profile', 'desktop', 'remove', 'dsh-shell-switch'])
  assert.equal(calls[0].env.ELECTRON_RUN_AS_NODE, '1')
  assert.equal(calls[0].cwd, undefined)
})
