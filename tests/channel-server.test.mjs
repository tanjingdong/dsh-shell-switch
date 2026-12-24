import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { createBroker } from '../src/channel/broker.mjs'
import { createChannelCache, buildCacheKey } from '../src/channel/cache.mjs'
import { createChannelServer } from '../src/channel/server.mjs'
import { readChannelEndpoint } from '../src/channel/endpoint.mjs'

const config = {
  whitelist: { enabled: false, entries: [] }, maxPending: 4, defaultTimeoutMs: 120000,
  maxTimeoutMs: 600000, autoOpen: true, audit: { enabled: true, maxEntries: 200, retentionDays: 7 },
}
const identity = { verified: true, pid: 10, ppid: 1, user: 'u', exe: '/bin/tool', commandLine: '/bin/tool' }
const request = { type: 'request', version: 1, title: '连接主机', description: '连接主机', fields: [{ name: 'password', type: 'secret', label: '密码', required: true }], output: [] }

function connect(port) {
  const socket = net.connect(port, '127.0.0.1')
  const lines = []
  const waiters = []
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('error', () => {})
  socket.on('data', (chunk) => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      const message = JSON.parse(line)
      const waiter = waiters.shift()
      if (waiter) waiter(message)
      else lines.push(message)
    }
  })
  return {
    socket,
    send(message) { socket.write(JSON.stringify(message) + '\n') },
    next() {
      if (lines.length > 0) return Promise.resolve(lines.shift())
      return new Promise((resolve) => waiters.push(resolve))
    },
    close() { socket.destroy() },
  }
}

async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = predicate()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('timed out')
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function waitForClose(socket, timeoutMs = 1000) {
  return new Promise((resolve, reject) => {
    if (socket.destroyed) { resolve(); return }
    const onClose = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      socket.off('close', onClose)
      reject(new Error('socket did not close in time'))
    }, timeoutMs)
    socket.once('close', onClose)
  })
}

test('本地通道接受 hello/request，答案经 broker 返回且端点文件可读', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  let n = 0
  const broker = createBroker({ getConfig: () => config, newId: () => `r${++n}` })
  const server = createChannelServer({
    paths, broker, getConfig: () => config, identityResolver: async () => identity, token: 'test-token',
  })
  let c
  try {
    const started = await server.start()
    assert.equal(started.host, '127.0.0.1')
    assert.equal((await readChannelEndpoint(paths)).token, 'test-token')
    c = connect(started.port)
    c.send({ type: 'hello', version: 1, token: 'test-token' })
    c.send(request)
    const accepted = await c.next()
    assert.equal(accepted.type, 'accepted')
    assert.equal(accepted.requestId, 'r1')
    assert.equal(broker.state().requests[0].status, 'queued')
    assert.equal(broker.answer('r1', { password: 'pw' }).ok, true)
    assert.deepEqual(await c.next(), { type: 'result', status: 'submitted', values: { password: 'pw' } })
  } finally {
    c?.close()
    await server.dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('错误令牌被拒绝，非法请求返回 bad-request', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const broker = createBroker({ getConfig: () => config })
  const server = createChannelServer({
    paths, broker, getConfig: () => config, identityResolver: async () => identity, token: 'test-token',
  })
  try {
    const started = await server.start()
    const denied = connect(started.port)
    denied.send({ type: 'hello', version: 1, token: 'wrong' })
    assert.equal((await denied.next()).status, 'denied')
    denied.close()
    const bad = connect(started.port)
    bad.send({ type: 'hello', version: 1, token: 'test-token' })
    bad.send({ type: 'request', version: 1, title: '' })
    assert.equal((await bad.next()).status, 'bad-request')
    bad.close()
  } finally {
    await server.dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('输出与进度被转发到状态，调用方断开后请求取消', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  let n = 0
  const broker = createBroker({ getConfig: () => config, newId: () => `r${++n}`, doneRetentionMs: 20 })
  const server = createChannelServer({
    paths, broker, getConfig: () => config, identityResolver: async () => identity, token: 'test-token',
  })
  let c
  try {
    const started = await server.start()
    c = connect(started.port)
    c.send({ type: 'hello', version: 1, token: 'test-token' })
    c.send({ ...request, timeoutMs: 10000 })
    const accepted = await c.next()
    c.send({ type: 'output', block: { kind: 'text', text: '准备中' } })
    c.send({ type: 'progress', label: '部署', percent: 10 })
    const entry = await waitFor(() => {
      const current = broker.state().requests.find((item) => item.id === accepted.requestId)
      return current?.output?.length && current.progress ? current : null
    })
    assert.equal(entry.output[0].text, '准备中')
    assert.equal(entry.progress.percent, 10)
    c.close()
    const cancelled = await waitFor(() => {
      const current = broker.state().requests.find((item) => item.id === accepted.requestId)
      return current?.status === 'cancelled' ? current : null
    })
    assert.equal(cancelled.status, 'cancelled')
  } finally {
    c?.close()
    await server.dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('身份解析期间调用方断开时不入队请求且不泄漏待处理名额', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const limitedConfig = { ...config, maxPending: 1 }
  let releaseIdentity
  const identityGate = new Promise((resolve) => { releaseIdentity = resolve })
  let markEntered
  const entered = new Promise((resolve) => { markEntered = resolve })
  let resolverCalls = 0
  let n = 0
  const broker = createBroker({ getConfig: () => limitedConfig, newId: () => `r${++n}`, doneRetentionMs: 20 })
  const server = createChannelServer({
    paths, broker, getConfig: () => limitedConfig, token: 'test-token',
    identityResolver: () => {
      resolverCalls++
      markEntered()
      return identityGate
    },
  })
  let first
  let second
  try {
    const started = await server.start()
    first = connect(started.port)
    first.send({ type: 'hello', version: 1, token: 'test-token' })
    first.send({ ...request, timeoutMs: 10000 })
    await entered
    assert.equal(resolverCalls, 1)
    first.close()
    await delay(50)
    releaseIdentity(identity)
    await delay(50)
    assert.deepEqual(broker.state().requests, [])
    second = connect(started.port)
    second.send({ type: 'hello', version: 1, token: 'test-token' })
    second.send({ ...request, timeoutMs: 10000 })
    const accepted = await second.next()
    assert.equal(accepted.type, 'accepted')
    assert.equal(accepted.requestId, 'r1')
    assert.equal(broker.state().requests.length, 1)
  } finally {
    first?.close()
    second?.close()
    await server.dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('超过 1 MiB 的合法图片输出不会被行上限误杀', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  let n = 0
  const broker = createBroker({ getConfig: () => config, newId: () => `r${++n}` })
  const server = createChannelServer({
    paths, broker, getConfig: () => config, identityResolver: async () => identity, token: 'test-token',
  })
  let c
  try {
    const started = await server.start()
    const dataUrl = `data:image/png;base64,${'A'.repeat(1_200_000)}`
    assert.ok(dataUrl.length > 1024 * 1024)
    c = connect(started.port)
    c.send({ type: 'hello', version: 1, token: 'test-token' })
    c.send({ ...request, output: [{ kind: 'image', dataUrl, alt: '大图' }] })
    c.send({ type: 'output', block: { kind: 'image', dataUrl } })
    c.send({ type: 'output', block: { kind: 'text', text: '仍在连接' } })
    const entry = await waitFor(() => {
      const current = broker.state().requests[0]
      return current?.output?.length >= 3 ? current : null
    })
    assert.equal(entry.status, 'queued')
    assert.equal(entry.output[0].kind, 'image')
    assert.equal(entry.output[0].dataUrl, dataUrl)
    assert.equal(entry.output[1].kind, 'image')
    assert.equal(entry.output[1].dataUrl, dataUrl)
    assert.equal(entry.output[2].text, '仍在连接')
  } finally {
    c?.close()
    await server.dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('握手超时会销毁未提交请求的连接', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const broker = createBroker({ getConfig: () => config })
  const server = createChannelServer({
    paths, broker, getConfig: () => config, identityResolver: async () => identity,
    token: 'test-token', handshakeTimeoutMs: 50,
  })
  let socket
  try {
    const started = await server.start()
    socket = net.connect(started.port, '127.0.0.1')
    socket.on('error', () => {})
    await new Promise((resolve) => socket.once('connect', resolve))
    await waitForClose(socket, 1000)
    assert.equal(broker.state().requests.length, 0)
  } finally {
    socket?.destroy()
    await server.dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('请求被接受后由 broker 接管超时，握手定时器不再断开连接', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  let n = 0
  const broker = createBroker({ getConfig: () => config, newId: () => `r${++n}` })
  const server = createChannelServer({
    paths, broker, getConfig: () => config, identityResolver: async () => identity,
    token: 'test-token', handshakeTimeoutMs: 40,
  })
  let c
  try {
    const started = await server.start()
    c = connect(started.port)
    c.send({ type: 'hello', version: 1, token: 'test-token' })
    c.send({ ...request, timeoutMs: 10000 })
    const accepted = await c.next()
    assert.equal(accepted.type, 'accepted')
    await delay(100)
    c.send({ type: 'output', block: { kind: 'text', text: '仍在连接' } })
    const entry = await waitFor(() => {
      const current = broker.state().requests.find((item) => item.id === accepted.requestId)
      return current?.output?.length ? current : null
    })
    assert.equal(entry.status, 'queued')
    assert.equal(entry.output[0].text, '仍在连接')
  } finally {
    c?.close()
    await server.dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('缓存命中直接发送 cached 结果并按结果关闭连接', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const cache = createChannelCache()
  const key = buildCacheKey({ identity, description: request.description, fields: request.fields })
  cache.store({
    key,
    source: { user: identity.user, exe: identity.exe, commandLine: identity.commandLine },
    description: request.description,
    displayFields: [{ name: 'password', type: 'secret', required: true, label: '密码' }],
    values: { password: 'cached-pw' },
    ttlMinutes: 15,
    maxUses: 2,
  })
  let n = 0
  const broker = createBroker({ getConfig: () => config, cache, newId: () => `r${++n}` })
  const server = createChannelServer({
    paths, broker, getConfig: () => config, identityResolver: async () => identity, token: 'test-token',
  })
  let client
  try {
    const started = await server.start()
    client = connect(started.port)
    client.send({ type: 'hello', version: 1, token: 'test-token' })
    client.send(request)
    assert.deepEqual(await client.next(), {
      type: 'result', status: 'cached', values: { password: 'cached-pw' },
    })
    await waitForClose(client.socket)
    assert.equal(broker.state().requests.length, 0)
    assert.equal(cache.list()[0].remainingUses, 1)
  } finally {
    client?.close()
    await server.dispose()
    cache.dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('缓存命中后进入 done 阶段且不再转发输出与进度', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const calls = { accept: 0, output: 0, progress: 0, connectionClosed: 0 }
  let markAccepted
  const accepted = new Promise((resolve) => { markAccepted = resolve })
  const broker = {
    accept() {
      calls.accept += 1
      markAccepted()
      return { ok: true, cached: true }
    },
    output() { calls.output += 1; return false },
    progress() { calls.progress += 1; return false },
    connectionClosed() { calls.connectionClosed += 1 },
  }
  const server = createChannelServer({
    paths, broker, getConfig: () => config, identityResolver: async () => identity, token: 'test-token',
  })
  let client
  try {
    const started = await server.start()
    client = connect(started.port)
    client.send({ type: 'hello', version: 1, token: 'test-token' })
    client.send(request)
    await accepted
    client.send({ type: 'output', block: { kind: 'text', text: '迟到输出' } })
    client.send({ type: 'progress', label: '迟到进度', percent: 50 })
    await delay(50)
    assert.equal(calls.accept, 1)
    assert.equal(calls.output, 0)
    assert.equal(calls.progress, 0)
    client.close()
    await waitForClose(client.socket)
    await delay(20)
    assert.equal(calls.connectionClosed, 0)
  } finally {
    client?.close()
    await server.dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('超过 maxConnections 的连接被销毁，释放后可以重连', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  let n = 0
  const broker = createBroker({ getConfig: () => config, newId: () => `r${++n}` })
  const server = createChannelServer({
    paths, broker, getConfig: () => config, identityResolver: async () => identity,
    token: 'test-token', maxConnections: 1,
  })
  let first
  let second
  let third
  try {
    const started = await server.start()
    first = connect(started.port)
    first.send({ type: 'hello', version: 1, token: 'test-token' })
    first.send({ ...request, timeoutMs: 10000 })
    const accepted = await first.next()
    assert.equal(accepted.type, 'accepted')

    second = net.connect(started.port, '127.0.0.1')
    second.on('error', () => {})
    await waitForClose(second, 1000)

    first.close()
    await waitForClose(first.socket, 1000)
    await delay(30)

    third = connect(started.port)
    third.send({ type: 'hello', version: 1, token: 'test-token' })
    third.send({ ...request, timeoutMs: 10000 })
    const acceptedThird = await third.next()
    assert.equal(acceptedThird.type, 'accepted')
  } finally {
    first?.close()
    second?.destroy()
    third?.close()
    await server.dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('dispose 关闭尚未握手的连接并清理定时器', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-server-'))
  const paths = { launcherDir: path.join(home, 'launcher') }
  const broker = createBroker({ getConfig: () => config })
  const server = createChannelServer({
    paths, broker, getConfig: () => config, identityResolver: async () => identity,
    token: 'test-token', handshakeTimeoutMs: 10000,
  })
  let socket
  try {
    const started = await server.start()
    socket = net.connect(started.port, '127.0.0.1')
    socket.on('error', () => {})
    await new Promise((resolve) => socket.once('connect', resolve))
    await server.dispose()
    await waitForClose(socket, 1000)
  } finally {
    socket?.destroy()
    await server.dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})
