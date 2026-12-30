import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createChannelHost } from '../src/channel/host.mjs'
import { createMount, ROUTE_PATHS } from '../index.mjs'
import { channelConfigFile } from '../src/channel/paths.mjs'
import { normalizeChannelConfig, readChannelConfig, writeChannelConfig } from '../src/channel/config.mjs'
import { CHANNEL_ROUTE_PATHS } from '../src/channel/routes.mjs'

function serverFactory() {
  const calls = []
  const factory = () => ({
    start: async () => { calls.push('start'); return { host: '127.0.0.1', port: 1 } },
    dispose: async () => { calls.push('dispose') },
  })
  factory.calls = calls
  return factory
}

test('host 启动读取配置、路由读写配置并向 server 委托生命周期', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-host-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const factory = serverFactory()
  const host = createChannelHost({ paths, serverFactory: factory, logger: () => {} })
  try {
    await writeChannelConfig(channelConfigFile(paths), normalizeChannelConfig({
      autoOpen: false,
      whitelist: { enabled: false, entries: [] },
    }))
    await host.start()
    assert.equal(host.getConfig().autoOpen, false)
    assert.deepEqual(factory.calls, ['start'])
    const owner = { principal: { kind: 'owner' } }
    const state = await host.routes.handle('GET', '/dsh-tools/channel/state', {}, owner, '')
    assert.equal(state.status, 200)
    assert.equal(JSON.parse(state.body).config.autoOpen, false)
    const saved = await host.routes.handle('POST', '/dsh-tools/channel/config', {}, owner, JSON.stringify({
      autoOpen: true, whitelist: { enabled: false, entries: [] },
    }))
    assert.equal(saved.status, 200)
    assert.equal(host.getConfig().autoOpen, true)
    assert.equal((await readChannelConfig(channelConfigFile(paths))).autoOpen, true)
    await host.dispose()
    assert.deepEqual(factory.calls, ['start', 'dispose'])
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('createMount 同时挂载原有路由与通道路由', () => {
  const registered = []
  const host = {
    webServer: { register: (options) => { registered.push(options.path); return () => {} } },
    effect: (fn) => { fn(); return () => {} },
  }
  const mount = createMount(
    { handle: () => ({ status: 200, body: '{}' }) },
    { handle: async () => ({ status: 200, body: '{}' }) },
  )
  assert.equal(mount(host), undefined)
  assert.ok(registered.includes('/dsh-tools/state'))
  assert.ok(registered.includes('/dsh-tools/channel/state'))
})

test('host 拒绝非法配置 POST 且不改变内存或磁盘配置', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-host-invalid-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const factory = serverFactory()
  const host = createChannelHost({ paths, serverFactory: factory, logger: () => {} })
  try {
    const initial = normalizeChannelConfig({
      autoOpen: false,
      maxPending: 4,
      whitelist: {
        enabled: true,
        entries: [{ id: 'entry-1', name: '终端', exe: path.join(home, 'terminal.exe') }],
      },
    })
    await writeChannelConfig(channelConfigFile(paths), initial)
    await host.start()
    const before = host.getConfig()
    assert.deepEqual(before, initial)
    const saved = await host.routes.handle('POST', '/dsh-tools/channel/config', {}, { principal: { kind: 'owner' } }, JSON.stringify({
      autoOpen: true,
      maxPending: 0,
      defaultTimeoutMs: 60000,
      maxTimeoutMs: 30000,
      whitelist: { enabled: false, entries: [] },
    }))
    assert.equal(saved.status, 400)
    assert.ok(JSON.parse(saved.body).errors.length > 0)
    assert.deepEqual(host.getConfig(), before)
    assert.equal(host.getConfig().autoOpen, false)
    assert.equal(host.getConfig().whitelist.enabled, true)
    assert.equal(host.getConfig().maxPending, 4)
    assert.deepEqual(await readChannelConfig(channelConfigFile(paths)), before)
    await host.dispose()
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('host 保存配置时补齐默认值并写入磁盘', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-host-normalize-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const factory = serverFactory()
  const host = createChannelHost({ paths, serverFactory: factory, logger: () => {} })
  try {
    await host.start()
    const owner = { principal: { kind: 'owner' } }
    const saved = await host.routes.handle('POST', '/dsh-tools/channel/config', {}, owner, JSON.stringify({
      autoOpen: false,
      whitelist: { enabled: true, entries: [] },
    }))
    assert.equal(saved.status, 200)
    const savedConfig = JSON.parse(saved.body).config
    assert.equal(savedConfig.autoOpen, false)
    assert.equal(savedConfig.defaultTimeoutMs, 120000)
    assert.equal(savedConfig.maxTimeoutMs, 600000)
    assert.equal(savedConfig.maxPending, 8)
    assert.deepEqual(savedConfig.audit, { enabled: true, maxEntries: 200, retentionDays: 7 })
    assert.deepEqual(host.getConfig(), savedConfig)
    assert.deepEqual(await readChannelConfig(channelConfigFile(paths)), savedConfig)
    await host.dispose()
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('host 不向 server 传 logger 或主机覆盖，并透传 identityResolver', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-host-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const options = []
  const factory = (received) => {
    options.push(received)
    return { start: async () => ({ host: '127.0.0.1', port: 1 }), dispose: async () => {} }
  }
  const identityResolver = async () => ({ verified: true })
  const host = createChannelHost({
    paths, serverFactory: factory, identityResolver, logger: () => {},
  })
  try {
    assert.equal(options.length, 1)
    const received = options[0]
    assert.deepEqual(Object.keys(received).sort(), ['broker', 'getConfig', 'identityResolver', 'paths'])
    assert.equal(received.paths, paths)
    assert.equal(received.identityResolver, identityResolver)
    assert.equal(typeof received.getConfig, 'function')
    assert.equal(received.getConfig(), host.getConfig())
    assert.equal(typeof received.broker.accept, 'function')
    assert.equal('logger' in received, false)
    assert.equal('host' in received, false)
    assert.equal('port' in received, false)
    await host.dispose()
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('host 配置读取失败时回退默认配置并记录通用错误', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-host-badconfig-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  await fs.mkdir(paths.launcherDir, { recursive: true })
  await fs.writeFile(channelConfigFile(paths), '{not-json')
  const lines = []
  const factory = serverFactory()
  const host = createChannelHost({
    paths, serverFactory: factory, logger: (line) => lines.push(line),
  })
  try {
    await host.start()
    assert.equal(host.getConfig().autoOpen, true)
    assert.equal(host.getConfig().whitelist.enabled, true)
    assert.equal(host.getConfig().defaultTimeoutMs, 120000)
    assert.equal(lines.length, 1)
    assert.match(lines[0], /^\[channel\] 读取配置失败/)
    assert.deepEqual(factory.calls, ['start'])
    await host.dispose()
    assert.deepEqual(factory.calls, ['start', 'dispose'])
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('host 重复 start 只启动一次 server', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-host-start-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const factory = serverFactory()
  const host = createChannelHost({ paths, serverFactory: factory, logger: () => {} })
  try {
    await host.start()
    await host.start()
    assert.deepEqual(factory.calls, ['start'])
    await host.dispose()
    assert.deepEqual(factory.calls, ['start', 'dispose'])
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

function invoke(handlers, { method = 'GET', path, peer, body = null, remoteAddress = '203.0.113.10' }) {
  return new Promise((resolve) => {
    const req = new EventEmitter()
    req.method = method
    req.url = path
    req.headers = {}
    req.socket = { remoteAddress }
    const res = {
      statusCode: 0,
      writableEnded: false,
      destroyed: false,
      setHeader: () => {},
      end: (responseBody) => {
        res.writableEnded = true
        resolve({ status: res.statusCode, body: responseBody })
      },
    }
    handlers.get(path)(req, res, peer)
    if (body !== null) req.emit('data', body)
    req.emit('end')
  })
}

test('createMount 挂载全部通道路由，并通过挂载 handler 校验配置保存', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-host-mount-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const factory = serverFactory()
  const host = createChannelHost({ paths, serverFactory: factory, logger: () => {} })
  try {
    await host.start()
    const registered = []
    const handlers = new Map()
    const capture = {
      webServer: {
        register: (options) => {
          registered.push(options.path)
          handlers.set(options.path, options.handler)
          return () => {}
        },
      },
      effect: (fn) => { fn(); return () => {} },
    }
    const mount = createMount({ handle: () => ({ status: 200, body: '{}' }) }, host.routes)
    assert.equal(mount(capture), undefined)
    for (const path of [...ROUTE_PATHS, ...CHANNEL_ROUTE_PATHS]) {
      assert.ok(registered.includes(path), `missing route ${path}: ${JSON.stringify(registered)}`)
    }
    assert.equal(handlers.size, ROUTE_PATHS.length + CHANNEL_ROUTE_PATHS.length)
    const owner = { principal: { kind: 'owner' } }
    const viewer = { principal: { kind: 'viewer' } }
    const denied = await invoke(handlers, { path: '/dsh-tools/channel/state', peer: viewer })
    assert.equal(denied.status, 403)
    const remoteOwner = await invoke(handlers, { path: '/dsh-tools/channel/state', peer: owner })
    assert.equal(remoteOwner.status, 200)
    const rejected = await invoke(handlers, {
      method: 'POST',
      path: '/dsh-tools/channel/config',
      peer: owner,
      body: JSON.stringify({ maxPending: 0 }),
    })
    assert.equal(rejected.status, 400)
    assert.equal(host.getConfig().maxPending, 8)
    const configFile = channelConfigFile(paths)
    const configExists = await fs.access(configFile).then(() => true, () => false)
    assert.equal(configExists, false)
    const saved = await invoke(handlers, {
      method: 'POST',
      path: '/dsh-tools/channel/config',
      peer: owner,
      body: JSON.stringify({ autoOpen: false, whitelist: { enabled: false, entries: [] } }),
    })
    assert.equal(saved.status, 200)
    assert.equal(host.getConfig().autoOpen, false)
    assert.equal((await readChannelConfig(configFile)).autoOpen, false)
    const recent = await invoke(handlers, { path: '/dsh-tools/channel/recent', peer: owner })
    assert.equal(recent.status, 200)
    assert.deepEqual(JSON.parse(recent.body).recent, [])
    await host.dispose()
    assert.deepEqual(factory.calls, ['start', 'dispose'])
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('host 将缓存列表和删除路由接到缓存实例', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-host-cache-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const factory = serverFactory()
  const host = createChannelHost({ paths, serverFactory: factory, logger: () => {} })
  try {
    await host.start()
    const owner = { principal: { kind: 'owner' } }
    const saved = await host.routes.handle('POST', '/dsh-tools/channel/config', {}, owner, JSON.stringify({
      whitelist: { enabled: false, entries: [] },
    }))
    assert.equal(saved.status, 200)

    const identity = { verified: true, pid: 1, ppid: 1, user: 'u', exe: '/bin/tool', commandLine: '/bin/tool' }
    const request = {
      type: 'request', version: 1, title: '连接主机', description: '连接生产主机', timeoutMs: 10000,
      fields: [{ name: 'host', type: 'text', label: '主机', required: true }], output: [],
    }
    const connection = { sent: [], send(message) { this.sent.push(message) }, close() {} }
    const accepted = host.broker.accept({ identity, request, connection })
    assert.equal(accepted.ok, true)
    assert.equal(host.broker.answer(accepted.id, { host: 'db.local' }, { ttlMinutes: 15, maxUses: 50 }).ok, true)

    const listed = await host.routes.handle('GET', '/dsh-tools/channel/cache', {}, owner, '')
    assert.equal(listed.status, 200)
    const entries = JSON.parse(listed.body).entries
    assert.equal(entries.length, 1)
    assert.equal(entries[0].description, '连接生产主机')
    assert.equal(JSON.stringify(entries).includes('db.local'), false)

    const removed = await host.routes.handle(
      'POST', '/dsh-tools/channel/cache/delete', {}, owner, JSON.stringify({ id: entries[0].id }),
    )
    assert.equal(removed.status, 200)
    const missing = await host.routes.handle(
      'POST', '/dsh-tools/channel/cache/delete', {}, owner, JSON.stringify({ id: entries[0].id }),
    )
    assert.equal(missing.status, 404)
    await host.dispose()
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('空白名单请求进入队列；临时授权只在 Host 内存且 dispose 清空', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-host-auth-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const host = createChannelHost({ paths, serverFactory: serverFactory(), logger: () => {} })
  try {
    await host.start()
    const saved = await host.routes.handle('POST', '/dsh-tools/channel/config', {}, { principal: { kind: 'owner' } }, JSON.stringify({
      whitelist: { enabled: true, entries: [] },
    }))
    assert.equal(saved.status, 200)
    const identity = { verified: true, pid: 1, ppid: 1, user: 'u', exe: '/bin/tool', commandLine: '/bin/tool' }
    const request = {
      type: 'request', version: 1, title: '空名单', description: '测试临时授权', timeoutMs: 10000, fields: [], output: [],
    }
    const connection = { sent: [], send(message) { this.sent.push(message) }, close() {} }
    const accepted = host.broker.accept({ identity, request, connection })
    assert.equal(accepted.ok, true)
    assert.equal(host.broker.state().requests[0].authorization, 'none')
    assert.equal(host.broker.answer(accepted.id, {}, undefined, {
      authorize: { ttlMinutes: 15, maxUses: 2 },
    }).ok, true)
    const listed = await host.routes.handle('GET', '/dsh-tools/channel/temporary-authorizations', {}, { principal: { kind: 'owner' } }, '')
    assert.equal(listed.status, 200)
    assert.equal(JSON.parse(listed.body).entries.length, 1)
    await host.dispose()
    const after = await host.routes.handle('GET', '/dsh-tools/channel/temporary-authorizations', {}, { principal: { kind: 'owner' } }, '')
    assert.deepEqual(JSON.parse(after.body), { entries: [] })
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})
