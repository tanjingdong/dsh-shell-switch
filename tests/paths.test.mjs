import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertInstalled, resolvePaths } from '../src/paths.mjs'

const env = { USERPROFILE: 'C:\\Users\\x', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }

test('resolvePaths derives every path from USERPROFILE', () => {
  const p = resolvePaths(env, { platform: 'win32' })
  assert.equal(p.home, 'C:\\Users\\x\\.dsh')
  assert.equal(p.stateFile, 'C:\\Users\\x\\.dsh\\launcher\\state.json')
  assert.equal(p.desktopProfile, 'C:\\Users\\x\\.dsh\\profiles\\desktop')
  assert.equal(p.webProfile, 'C:\\Users\\x\\.dsh\\profiles\\web')
  assert.match(p.exe, /DeepSeek Harness\.exe$/)
  assert.match(p.asar, /resources\\app\.asar$/)
  assert.match(p.cliJs, /app\.asar\\dsh\\node_modules\\.*cli\.js$/)
})

test('DSH_HOME relocates the whole home', () => {
  const p = resolvePaths({ ...env, DSH_HOME: 'D:\\dshhome' }, { platform: 'win32' })
  assert.equal(p.stateFile, 'D:\\dshhome\\launcher\\state.json')
})

test('assertInstalled accepts the executable plus the archive, not a path inside it', () => {
  const p = resolvePaths(env, { platform: 'win32' })
  const present = new Set([p.exe, p.asar])
  assert.doesNotThrow(() => assertInstalled(p, (target) => present.has(target)))
  assert.throws(() => assertInstalled(p, (target) => target === p.exe), (e) => e.code === 'dsh-not-found')
})

test('Linux deb 模式：/opt 优先，jsRuntime 是应用可执行文件', () => {
  const linuxEnv = { HOME: '/home/u' }
  const present = new Set(['/opt/deepseek-harness/deepseek-harness'])
  const p = resolvePaths(linuxEnv, { platform: 'linux', exists: (t) => present.has(t) })
  assert.equal(p.mode, 'deb')
  assert.equal(p.home, '/home/u/.dsh')
  assert.equal(p.exe, '/opt/deepseek-harness/deepseek-harness')
  assert.equal(p.asar, '/opt/deepseek-harness/resources/app.asar')
  assert.equal(p.jsRuntime, '/opt/deepseek-harness/deepseek-harness')
  assert.equal(p.launcherScript, '/home/u/.dsh/launcher/dsh-start.sh')
})

test('Linux source 模式：deb 不存在时使用 DSH_SWITCH_SOURCE', () => {
  const linuxEnv = { HOME: '/home/u', DSH_SWITCH_SOURCE: '/src/dsh', DSH_SWITCH_NODE: '/src/dsh/dev_tools/.tools/node/bin/node' }
  const present = new Set(['/src/dsh/apps/cli/src/bin.ts', '/src/dsh/dev_tools/.tools/node/bin/node'])
  const p = resolvePaths(linuxEnv, { platform: 'linux', exists: (t) => present.has(t) })
  assert.equal(p.mode, 'source')
  assert.equal(p.sourceRoot, '/src/dsh')
  assert.equal(p.sourceCliEntry, '/src/dsh/apps/cli/src/bin.ts')
  assert.equal(p.jsRuntime, '/src/dsh/dev_tools/.tools/node/bin/node')
  assert.doesNotThrow(() => assertInstalled(p, (t) => present.has(t)))
})

test('Linux 源码缺失时 assertInstalled 报 dsh-not-found', () => {
  const p = resolvePaths({ HOME: '/home/u' }, { platform: 'linux', exists: () => false })
  assert.equal(p.mode, 'deb')
  assert.throws(() => assertInstalled(p, () => false), (e) => e.code === 'dsh-not-found')
})
