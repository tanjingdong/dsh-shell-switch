import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { runCli } from '../setup/run-cli.mjs'

// 假的子进程：记录 spawn 参数，异步触发 exit，模拟命令成功。
function fakeChild() {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  return child
}

test('runCli 原样使用传入的 env，不再强制注入 ELECTRON_RUN_AS_NODE', async () => {
  const seen = {}
  const child = fakeChild()
  const spawnFn = (file, args, options) => {
    Object.assign(seen, { file, args, options })
    setImmediate(() => child.emit('exit', 0))
    return child
  }
  const env = { PATH: '/usr/bin', DSH_SWITCH_SOURCE: '/src/dsh' }
  const result = await runCli('node', ['--import', 'tsx/esm', 'bin.ts'], { spawnFn, env })
  assert.equal(result.code, 0)
  assert.equal(seen.file, 'node')
  assert.deepEqual(seen.args, ['--import', 'tsx/esm', 'bin.ts'])
  assert.deepEqual(seen.options.env, env)
  assert.equal(seen.options.env.ELECTRON_RUN_AS_NODE, undefined)
})

test('runCli 把传入的 cwd 交给 spawn，省略时保持默认', async () => {
  const seen = []
  const child = fakeChild()
  const spawnFn = (file, args, options) => {
    seen.push(options)
    setImmediate(() => child.emit('exit', 0))
    return child
  }
  await runCli('node', ['--import', 'tsx/esm', 'bin.ts'], { spawnFn, env: {}, cwd: '/src/dsh' })
  assert.equal(seen[0].cwd, '/src/dsh')
  await runCli('node', ['--import', 'tsx/esm', 'bin.ts'], { spawnFn, env: {} })
  assert.equal(seen[1].cwd, undefined)
})

test('runCli 捕获 stdout 并返回退出码', async () => {
  const child = fakeChild()
  const spawnFn = () => {
    setImmediate(() => {
      child.stdout.emit('data', Buffer.from('plugins: dsh-shell-switch'))
      child.emit('exit', 2)
    })
    return child
  }
  const result = await runCli('e.exe', ['cli.js', '--dump-config'], { spawnFn, env: {} })
  assert.deepEqual(result, { code: 2, stdout: 'plugins: dsh-shell-switch' })
})
