import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildGuiInvocation, buildWebInvocation } from '../src/webinvoke.mjs'

const debPaths = {
  mode: 'deb', platform: 'linux', exe: '/opt/deepseek-harness/deepseek-harness',
  cliJs: '/opt/deepseek-harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js',
}
const sourcePaths = {
  mode: 'source', jsRuntime: '/usr/bin/node',
  sourceCliEntry: '/src/dsh/apps/cli/src/bin.ts', sourceRoot: '/src/dsh',
}

// 临时设置 DISPLAY：Linux GUI 预检依赖它，测试结束必须恢复原值。
function setDisplay(value) {
  const previous = process.env.DISPLAY
  if (value === undefined) delete process.env.DISPLAY
  else process.env.DISPLAY = value
  return () => {
    if (previous === undefined) delete process.env.DISPLAY
    else process.env.DISPLAY = previous
  }
}

test('deb 模式复用 Windows 的 exe+asar 形式并设置 ELECTRON_RUN_AS_NODE', () => {
  const call = buildWebInvocation({ paths: debPaths, port: 3080, addresses: ['192.168.0.2'] })
  assert.equal(call.command, debPaths.exe)
  assert.deepEqual(call.args.slice(0, 4), ['--expose-internals', debPaths.cliJs, 'web', '--host'])
  assert.ok(call.args.includes('--trusted-host'))
  assert.equal(call.env.ELECTRON_RUN_AS_NODE, '1')
})

test('source 模式用 node + tsx 运行 bin.ts', () => {
  const call = buildWebInvocation({ paths: sourcePaths, port: 3081 })
  assert.equal(call.command, '/usr/bin/node')
  assert.deepEqual(call.args.slice(0, 4), ['--import', 'tsx/esm', sourcePaths.sourceCliEntry, 'web'])
  assert.equal(call.cwd, '/src/dsh')
})

test('GUI：deb 直接启动，source 明确拒绝', () => {
  const restore = setDisplay(':0')
  try {
    assert.equal(buildGuiInvocation({ paths: debPaths }).args.length, 0)
  } finally {
    restore()
  }
  assert.throws(() => buildGuiInvocation({ paths: sourcePaths }), (e) => e.code === 'gui-unsupported')
})

test('GUI：Linux 没有 DISPLAY 时给出中文 gui-unavailable', () => {
  const restore = setDisplay(undefined)
  try {
    assert.throws(
      () => buildGuiInvocation({ paths: debPaths }),
      (error) => error.code === 'gui-unavailable' && /没有图形会话（DISPLAY）/.test(error.message),
    )
  } finally {
    restore()
  }
})

test('GUI：Linux 缺少可执行文件时给出中文错误', () => {
  const restore = setDisplay(':0')
  try {
    assert.throws(
      () => buildGuiInvocation({ paths: { ...debPaths, exe: undefined } }),
      (error) => error.code === 'gui-unavailable' && /未找到桌面客户端可执行文件/.test(error.message),
    )
  } finally {
    restore()
  }
})

test('GUI 调用不泄漏启动器继承的 ELECTRON_RUN_AS_NODE', () => {
  const previous = process.env.ELECTRON_RUN_AS_NODE
  process.env.ELECTRON_RUN_AS_NODE = '1'
  const restoreDisplay = setDisplay(':0')
  try {
    const call = buildGuiInvocation({ paths: debPaths })
    // 传下去会让 Electron 以 node 模式运行：无窗口、立即退出。
    assert.equal(call.env.ELECTRON_RUN_AS_NODE, undefined)
    assert.equal('ELECTRON_RUN_AS_NODE' in call.env, false)
  } finally {
    restoreDisplay()
    if (previous === undefined) delete process.env.ELECTRON_RUN_AS_NODE
    else process.env.ELECTRON_RUN_AS_NODE = previous
  }
})
