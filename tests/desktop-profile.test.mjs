import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureDesktopProfile } from '../src/desktop-profile.mjs'

// 模块路径由宿主的 path.join 生成，Windows 下为反斜杠；
// 且代码中的路径经 JSON.stringify 转义后反斜杠成对出现，故统一把成对反斜杠归一为斜杠。
const norm = (s) => s.replaceAll('\\\\', '/')

const debPaths = {
  mode: 'deb', exe: '/opt/app', desktopProfile: '/h/profiles/desktop',
  asar: '/opt/resources/app.asar',
}

test('已初始化时不执行任何命令', () => {
  const calls = []
  const result = ensureDesktopProfile({ paths: debPaths, exists: () => true, run: (...a) => calls.push(a) })
  assert.deepEqual(result, { created: false })
  assert.equal(calls.length, 0)
})

test('deb 模式调用应用自带 initProfile，bundle 含 desktop-host', () => {
  const calls = []
  ensureDesktopProfile({
    paths: debPaths, exists: () => false,
    run: (command, args, options) => { calls.push({ command, args, options }); return { code: 0, stdout: '', stderr: '' } },
  })
  const call = calls[0]
  assert.equal(call.command, '/opt/app')
  assert.equal(call.options.env.ELECTRON_RUN_AS_NODE, '1')
  const code = call.args[1]
  assert.match(code, /initProfile/)
  assert.match(code, /@deepseek-ai\/dsh-desktop-host/)
})

test('初始化失败抛出可读错误并附带重试建议', () => {
  assert.throws(() => ensureDesktopProfile({
    paths: debPaths, exists: () => false,
    run: () => ({ code: 1, stdout: '', stderr: 'boom' }),
  }), /desktop profile 初始化失败.*boom.*请先启动一次桌面版，然后重跑安装器/)
})

test('spawn 出错时透出 error.message', () => {
  assert.throws(() => ensureDesktopProfile({
    paths: debPaths, exists: () => false,
    run: () => ({ code: 1, error: new Error('spawn ENOENT'), stdout: '', stderr: '' }),
  }), /desktop profile 初始化失败.*ENOENT/)
})

test('app 模式同样经 exe 与 asar 内的模块初始化', () => {
  const calls = []
  const result = ensureDesktopProfile({
    paths: { ...debPaths, mode: 'app' }, exists: () => false,
    run: (command, args, options) => {
      calls.push({ command, args, options })
      return { code: 0, stdout: '', stderr: '' }
    },
  })
  assert.deepEqual(result, { created: true })
  const call = calls[0]
  assert.equal(call.command, '/opt/app')
  assert.equal(call.options.env.ELECTRON_RUN_AS_NODE, '1')
  const code = norm(call.args[1])
  assert.match(code, /\/opt\/resources\/app\.asar\/dsh\/node_modules\/@deepseek-ai\/dsh-app-boot/)
  assert.match(code, /\/opt\/resources\/app\.asar\/dsh\/node_modules\/@deepseek-ai\/dsh-official-bundles/)
})

test('source 模式用 jsRuntime + tsx 在源码目录初始化', () => {
  const calls = []
  const sourcePaths = {
    mode: 'source', jsRuntime: '/usr/bin/node',
    sourceRoot: '/repo/dsh', desktopProfile: '/h/profiles/desktop',
  }
  const result = ensureDesktopProfile({
    paths: sourcePaths, exists: () => false,
    run: (command, args, options) => {
      calls.push({ command, args, options })
      return { code: 0, stdout: '', stderr: '' }
    },
  })
  assert.deepEqual(result, { created: true })
  const call = calls[0]
  assert.equal(call.command, '/usr/bin/node')
  assert.deepEqual(call.args.slice(0, 3), ['--import', 'tsx/esm', '-e'])
  assert.equal(call.options.cwd, '/repo/dsh')
  const code = norm(call.args[3])
  assert.match(code, /createRequire/)
  assert.match(code, /\/repo\/dsh\/apps\/cli\/package\.json/)
  assert.match(code, /@deepseek-ai\/dsh-app-boot/)
  assert.match(code, /@deepseek-ai\/dsh-official-bundles/)
  assert.doesNotMatch(code, /\/repo\/dsh\/node_modules/)
})
