import { test } from 'node:test'
import assert from 'node:assert/strict'
import { install } from '../setup/install.mjs'

const paths = { exe: 'e.exe', asar: 'a.asar', cliJs: 'cli.js', desktopProfile: 'p\\desktop', webProfile: 'p\\web' }
const exists = () => true
const sourcePaths = {
  mode: 'source',
  jsRuntime: 'node',
  sourceRoot: '/src',
  sourceCliEntry: '/src/apps/cli/src/bin.ts',
  cliJs: '/src/apps/cli/src/bin.ts',
}

test('install verifies through the web profile and requires the plugin in the dump', async () => {
  const calls = []
  const run = async (file, args) => {
    calls.push(args.join(' '))
    return { code: 0, stdout: 'plugins: dsh-shell-switch' }
  }
  await install({ paths, exists, detect: async () => null, run })
  assert.match(calls[0], /plugin --profile desktop add link:/)
  assert.match(calls[1], /--profile web --dump-config/)
})

test('源码模式用 node + tsx 调用源码入口，并在 DSH 仓库根目录运行', async () => {
  const calls = []
  const run = async (file, args, options) => {
    calls.push({ file, args, env: options?.env, cwd: options?.cwd })
    return { code: 0, stdout: 'plugins: dsh-shell-switch' }
  }
  await install({ paths: sourcePaths, exists, detect: async () => null, run })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].file, 'node')
  assert.deepEqual(calls[0].args.slice(0, 3), ['--import', 'tsx/esm', '-e'])
  assert.match(calls[0].args[3], /manageDesktopProfile/)
  assert.deepEqual(calls[0].args.slice(4, 8), ['--', 'plugin', '--profile', 'desktop'])
  assert.deepEqual(calls[1].args.slice(4), ['--', '--profile', 'web', '--dump-config'])
  assert.ok(calls.every(({ args }) => !args.includes('--expose-internals')))
  assert.equal(calls[0].env.ELECTRON_RUN_AS_NODE, undefined)
  assert.ok(calls.every(({ cwd }) => cwd === '/src'))
})

test('应用/deb 模式用 exe 调用打包 CLI 并设置 ELECTRON_RUN_AS_NODE', async () => {
  const calls = []
  const run = async (file, args, options) => {
    calls.push({ file, args, env: options?.env, cwd: options?.cwd })
    return { code: 0, stdout: 'plugins: dsh-shell-switch' }
  }
  await install({ paths: { ...paths, mode: 'deb' }, exists, detect: async () => null, run })
  assert.equal(calls[0].file, 'e.exe')
  assert.deepEqual(calls[0].args.slice(0, 3), ['--expose-internals', 'cli.js', 'plugin'])
  assert.equal(calls[0].env.ELECTRON_RUN_AS_NODE, '1')
  assert.equal(calls[0].cwd, undefined)
})

test('install fails when the plugin is missing from the dump', async () => {
  const run = async (file, args) => (
    args.includes('--dump-config')
      ? { code: 0, stdout: 'plugins: something-else' }
      : { code: 0, stdout: '' }
  )
  await assert.rejects(
    install({ paths, exists, detect: async () => null, run }),
    /没有出现在/,
  )
})

test('install fails when the verification command itself fails', async () => {
  const run = async (file, args) => (args.includes('--dump-config') ? { code: 2, stdout: '' } : { code: 0, stdout: '' })
  await assert.rejects(install({ paths, exists, detect: async () => null, run }), /dump-config 失败/)
})

test('install refuses to touch a profile while a shell is running', async () => {
  let ran = false
  await assert.rejects(
    install({ paths, exists, detect: async () => 'web', run: async () => { ran = true; return { code: 0, stdout: '' } } }),
    /先关闭/,
  )
  assert.equal(ran, false)
})
