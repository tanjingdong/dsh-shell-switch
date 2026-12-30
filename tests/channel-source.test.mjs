import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSourceKey, canonicalSource, publicSource } from '../src/channel/source.mjs'

const identity = {
  verified: true, pid: 7, ppid: 1, user: 'u', exe: '/bin/tool',
  commandLine: '/bin/tool --prod', argv: ['/bin/tool', '--prod'],
  cwd: '/tmp/a', startedAt: '2026-12-30T00:00:00.000Z',
}

test('来源键对瞬时字段不敏感，对完整启动来源敏感', () => {
  const key = buildSourceKey({ identity, platform: 'linux' })
  assert.match(key, /^[a-f0-9]{64}$/)
  const transient = { ...identity, pid: 99, ppid: 42, cwd: '/tmp/b', startedAt: 'other' }
  assert.equal(buildSourceKey({ identity: transient, platform: 'linux' }), key)
  assert.notEqual(buildSourceKey({ identity: { ...identity, argv: ['/bin/tool', '--dev'] }, platform: 'linux' }), key)
  assert.notEqual(buildSourceKey({ identity: { ...identity, exe: '/bin/other' }, platform: 'linux' }), key)
  assert.notEqual(buildSourceKey({ identity: { ...identity, user: 'bob' }, platform: 'linux' }), key)
  assert.equal(buildSourceKey({ identity: { ...identity, verified: false }, platform: 'linux' }), null)
})

test('Windows 按 commandLine 归一化用户与路径', () => {
  const first = buildSourceKey({ platform: 'win32', identity: {
    verified: true, user: 'Alice', exe: 'C:/Tools/Tool.exe', commandLine: 'C:\\Tools\\Tool.exe --prod',
  } })
  const second = buildSourceKey({ platform: 'win32', identity: {
    verified: true, user: 'alice', exe: 'c:\\tools\\tool.exe', commandLine: 'C:\\Tools\\Tool.exe --prod',
  } })
  assert.equal(first, second)
  assert.notEqual(buildSourceKey({ platform: 'win32', identity: {
    verified: true, user: 'alice', exe: 'c:\\tools\\tool.exe', commandLine: 'C:\\Tools\\Tool.exe --dev',
  } }), first)
})

test('canonicalSource 与 publicSource 分离内部键和展示字段', () => {
  assert.deepEqual(canonicalSource(identity, 'linux'), {
    user: 'u', exe: '/bin/tool', args: { kind: 'argv', value: ['/bin/tool', '--prod'] },
  })
  assert.deepEqual(publicSource(identity), {
    user: 'u', exe: '/bin/tool', commandLine: '/bin/tool --prod',
  })
})
