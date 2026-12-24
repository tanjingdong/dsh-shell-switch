import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_CHANNEL_CONFIG, normalizeChannelConfig, validateChannelConfig, matchesWhitelist,
  readChannelConfig, writeChannelConfig,
} from '../src/channel/config.mjs'
import {
  createChannelToken, writeChannelEndpoint, readChannelEndpoint, removeChannelEndpoint,
} from '../src/channel/endpoint.mjs'

test('默认配置开启白名单且没有白名单项', () => {
  const config = normalizeChannelConfig({})
  assert.equal(config.whitelist.enabled, true)
  assert.deepEqual(config.whitelist.entries, [])
  assert.equal(config.defaultTimeoutMs, DEFAULT_CHANNEL_CONFIG.defaultTimeoutMs)
  assert.equal(config.autoOpen, true)
})

test('白名单匹配使用已验证身份与可执行文件/参数', () => {
  const config = normalizeChannelConfig({
    whitelist: {
      enabled: true,
      entries: [{ id: '1', name: '部署脚本', exe: '/usr/bin/python3', argsContains: '/srv/deploy.py', enabled: true }],
    },
  })
  const caller = { verified: true, exe: '/usr/bin/python3', commandLine: 'python3 /srv/deploy.py --prod' }
  assert.equal(matchesWhitelist(config, caller, 'linux'), true)
  assert.equal(matchesWhitelist(config, { ...caller, verified: false }, 'linux'), false)
  assert.equal(matchesWhitelist(config, { ...caller, commandLine: 'python3 /srv/other.py' }, 'linux'), false)
  assert.equal(matchesWhitelist(config, { ...caller, exe: '/usr/bin/python4' }, 'linux'), false)
  const closed = normalizeChannelConfig({ whitelist: { enabled: false } })
  assert.equal(matchesWhitelist(closed, { verified: false }, 'linux'), true)
})

test('白名单配置缺失或畸形时默认拒绝', () => {
  const caller = { verified: true, exe: '/bin/tool', commandLine: '/bin/tool' }
  assert.equal(matchesWhitelist({}, caller, 'linux'), false)
  assert.equal(matchesWhitelist(undefined, caller, 'linux'), false)
  assert.equal(matchesWhitelist({ whitelist: null }, caller, 'linux'), false)
  assert.equal(matchesWhitelist({ whitelist: { enabled: true } }, caller, 'linux'), false)
  assert.equal(matchesWhitelist({ whitelist: { entries: [] } }, caller, 'linux'), false)
  assert.equal(matchesWhitelist({ whitelist: { enabled: 'yes', entries: [] } }, caller, 'linux'), false)
})

test('只有显式关闭白名单才允许未验证调用方', () => {
  assert.equal(matchesWhitelist({ whitelist: { enabled: false } }, { verified: false }, 'linux'), true)
  assert.equal(matchesWhitelist({ whitelist: { enabled: false, entries: 'not-an-array' } }, { verified: false }, 'linux'), true)
})

test('配置校验拒绝无路径或无名称的白名单项', () => {
  const config = normalizeChannelConfig({
    whitelist: { enabled: true, entries: [{ id: '', name: '', exe: 'relative/python', enabled: true }] },
  })
  const problems = validateChannelConfig(config)
  assert.ok(problems.some((message) => message.includes('id')))
  assert.ok(problems.some((message) => message.includes('名称')))
  assert.ok(problems.some((message) => message.includes('绝对路径')))
})

test('配置可以读写且保留白名单项', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-config-'))
  try {
    const file = path.join(home, 'channel-config.json')
    assert.deepEqual(await readChannelConfig(file), normalizeChannelConfig({}))
    const next = normalizeChannelConfig({
      defaultTimeoutMs: 30000,
      whitelist: { enabled: true, entries: [{ id: 'e1', name: '脚本', exe: path.join(home, 'tool'), enabled: true }] },
    })
    assert.deepEqual(validateChannelConfig(next), [])
    await writeChannelConfig(file, next)
    assert.deepEqual(await readChannelConfig(file), next)
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('端点文件写入后可以读取和删除，令牌每次随机', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-endpoint-'))
  try {
    const paths = { launcherDir: path.join(home, 'launcher') }
    const first = createChannelToken()
    const second = createChannelToken()
    assert.notEqual(first, second)
    await writeChannelEndpoint(paths, { port: 43111, token: first })
    const endpoint = await readChannelEndpoint(paths)
    assert.equal(endpoint.port, 43111)
    assert.equal(endpoint.token, first)
    assert.equal(endpoint.host, '127.0.0.1')
    await removeChannelEndpoint(paths)
    await assert.rejects(() => readChannelEndpoint(paths))
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})
