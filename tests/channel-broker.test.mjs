import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBroker } from '../src/channel/broker.mjs'
import { createChannelCache, buildCacheKey } from '../src/channel/cache.mjs'
import { createChannelAuthorizations } from '../src/channel/authorizations.mjs'

const config = {
  whitelist: { enabled: true, entries: [{ id: 'e1', name: 'tool', exe: '/bin/tool', argsContains: '', enabled: true }] },
  maxPending: 1, defaultTimeoutMs: 120000, maxTimeoutMs: 600000, autoOpen: true,
  audit: { enabled: true, maxEntries: 200, retentionDays: 7 },
}
const identity = { verified: true, pid: 7, ppid: 1, user: 'u', exe: '/bin/tool', commandLine: '/bin/tool', startedAt: null }
const request = {
  title: '连接主机', description: '连接主机', timeoutMs: 1000, submitLabel: '提交', cancelLabel: '取消',
  fields: [{ name: 'password', type: 'secret', label: '密码', description: '', placeholder: '', required: true }],
  output: [],
}

function fakeConnection() {
  return {
    sent: [], closed: false,
    send(message) { this.sent.push(message) },
    close() { this.closed = true },
  }
}

function fakeAudit() {
  const entries = []
  return { entries, record: async (entry) => { entries.push(entry) } }
}

test('accept 入队并接受答案，结果只发给调用方，状态与审计不含密码值', async () => {
  const audit = fakeAudit()
  const broker = createBroker({ getConfig: () => config, audit, newId: () => 'r1', doneRetentionMs: 20 })
  const connection = fakeConnection()
  const accepted = broker.accept({ identity, request, connection })
  assert.equal(accepted.ok, true)
  assert.equal(connection.sent[0].type, 'accepted')
  assert.equal(broker.state().requests[0].status, 'queued')
  assert.equal(broker.answer('r1', { password: 'hunter2' }).ok, true)
  assert.deepEqual(connection.sent[1], { type: 'result', status: 'submitted', values: { password: 'hunter2' } })
  assert.equal(JSON.stringify(broker.state()).includes('hunter2'), false)
  assert.equal(JSON.stringify(audit.entries).includes('hunter2'), false)
  assert.equal(audit.entries[0].outcome, 'submitted')
  assert.equal(broker.answer('r1', { password: 'again' }).ok, false)
})

test('白名单外请求进入队列，允许本次后可提交，待处理上限仍生效', () => {
  const audit = fakeAudit()
  const outside = { ...identity, exe: '/bin/other', commandLine: '/bin/other' }
  const broker = createBroker({
    getConfig: () => config, audit, newId: (() => { let n = 0; return () => `r${++n}` })(),
    doneRetentionMs: 20,
  })
  const firstConnection = fakeConnection()
  const accepted = broker.accept({ identity: outside, request, connection: firstConnection })
  assert.equal(accepted.ok, true)
  assert.equal(firstConnection.sent[0].type, 'accepted')
  assert.equal(broker.state().requests[0].authorization, 'none')
  const missing = broker.answer('r1', { password: 'pw' })
  assert.equal(missing.ok, false)
  assert.match(missing.error, /允许本次|临时授权/)
  assert.equal(broker.state().requests[0].status, 'queued')
  assert.equal(broker.answer('r1', { password: 'pw' }, undefined, { allowOnce: true }).ok, true)
  assert.equal(audit.entries.at(-1).outcome, 'submitted')
  const second = broker.accept({ identity: outside, request, connection: fakeConnection() })
  assert.equal(second.ok, true)
  const third = broker.accept({ identity: outside, request, connection: fakeConnection() })
  assert.equal(third.status, 'too-many-requests')
})

test('请求省略按钮标签时状态也不注入默认标签', () => {
  const broker = createBroker({ getConfig: () => config, newId: () => 'r1' })
  const connection = fakeConnection()
  const accepted = broker.accept({
    identity,
    request: { title: '连接主机', description: '连接主机', timeoutMs: 1000, fields: [], output: [] },
    connection,
  })
  assert.equal(accepted.ok, true)
  const request = broker.state().requests[0]
  assert.equal(Object.prototype.hasOwnProperty.call(request, 'submitLabel'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(request, 'cancelLabel'), false)
  broker.dispose()
})

test('取消、输出、进度与超时', async () => {
  const broker = createBroker({ getConfig: () => config, newId: (() => { let n = 0; return () => `r${++n}` })(), doneRetentionMs: 100 })
  const c1 = fakeConnection()
  const a = broker.accept({ identity, request: { ...request, timeoutMs: 10000 }, connection: c1 })
  broker.output(a.id, { kind: 'text', text: '准备中' })
  broker.progress(a.id, { label: '部署', percent: 50 })
  assert.equal(broker.state().requests[0].output[0].text, '准备中')
  assert.equal(broker.state().requests[0].progress.percent, 50)
  assert.equal(broker.cancel(a.id).ok, true)
  assert.deepEqual(c1.sent.at(-1), { type: 'result', status: 'cancelled' })
  const c2 = fakeConnection()
  const b = broker.accept({ identity, request: { ...request, timeoutMs: 20 }, connection: c2 })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.deepEqual(c2.sent.at(-1), { type: 'result', status: 'timeout' })
  assert.equal(broker.state().requests.find((entry) => entry.id === b.id)?.status, 'timeout')
})

test('调用方断开取消未完成请求，输出型请求确认后返回 submitted', async () => {
  const audit = fakeAudit()
  const broker = createBroker({ getConfig: () => config, audit, newId: (() => { let n = 0; return () => `r${++n}` })(), doneRetentionMs: 20 })
  const c1 = fakeConnection()
  const a = broker.accept({ identity, request: { ...request, timeoutMs: 10000 }, connection: c1 })
  broker.connectionClosed(a.id)
  assert.equal(broker.state().requests.find((entry) => entry.id === a.id)?.status, 'cancelled')
  const c2 = fakeConnection()
  const b = broker.accept({ identity, request: { ...request, fields: [], timeoutMs: 10000 }, connection: c2 })
  assert.equal(broker.answer(b.id, {}).ok, true)
  assert.deepEqual(c2.sent.at(-1), { type: 'result', status: 'submitted', values: {} })
})

test('缓存命中直接返回 cached，不创建 pending，不占 maxPending', () => {
  const audit = fakeAudit()
  const cache = createChannelCache()
  const broker = createBroker({ getConfig: () => config, audit, cache, newId: (() => { let n = 0; return () => `r${++n}` })() })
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
  const first = fakeConnection()
  assert.equal(broker.accept({ identity, request: { ...request, description: '其他请求' }, connection: first }).ok, true)
  const hitConnection = fakeConnection()
  assert.deepEqual(broker.accept({ identity, request, connection: hitConnection }), { ok: true, cached: true })
  assert.deepEqual(hitConnection.sent, [{ type: 'result', status: 'cached', values: { password: 'cached-pw' } }])
  assert.equal(hitConnection.closed, true)
  assert.equal(broker.state().requests.length, 1)
  assert.equal(audit.entries.length, 1)
  assert.equal(audit.entries[0].outcome, 'cached')
  assert.equal(Object.prototype.hasOwnProperty.call(audit.entries[0], 'description'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(audit.entries[0], 'values'), false)
  assert.equal(JSON.stringify(audit.entries).includes('cached-pw'), false)
  assert.equal(cache.list()[0].remainingUses, 1)
  cache.dispose()
  broker.dispose()
})

test('提交时带 cache 选项创建缓存，初始提交不消耗次数，之后相同请求命中', () => {
  const cache = createChannelCache()
  const broker = createBroker({ getConfig: () => config, cache, newId: (() => { let n = 0; return () => `r${++n}` })() })
  const first = fakeConnection()
  const accepted = broker.accept({ identity, request, connection: first })
  assert.equal(accepted.ok, true)
  assert.equal(broker.answer(accepted.id, { password: 'pw' }, { ttlMinutes: 15, maxUses: 50 }).ok, true)
  assert.equal(cache.list().length, 1)
  assert.equal(cache.list()[0].description, request.description)
  assert.equal(cache.list()[0].remainingUses, 50)
  assert.equal(JSON.stringify(cache.list()).includes('"pw"'), false)
  const second = fakeConnection()
  assert.deepEqual(broker.accept({ identity, request, connection: second }), { ok: true, cached: true })
  assert.deepEqual(second.sent, [{ type: 'result', status: 'cached', values: { password: 'pw' } }])
  assert.equal(cache.list()[0].remainingUses, 49)
  cache.dispose()
  broker.dispose()
})

test('已接受的同键 pending 请求不被后来创建的缓存追溯', () => {
  const cache = createChannelCache()
  const limitedConfig = { ...config, maxPending: 2 }
  const broker = createBroker({
    getConfig: () => limitedConfig, cache, newId: (() => { let n = 0; return () => `r${++n}` })(),
  })
  const c1 = fakeConnection()
  const c2 = fakeConnection()
  const first = broker.accept({ identity, request, connection: c1 })
  const second = broker.accept({ identity, request, connection: c2 })
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  assert.equal(broker.answer(first.id, { password: 'pw' }, { ttlMinutes: 15, maxUses: 50 }).ok, true)
  assert.equal(c2.sent.some((message) => message.type === 'result'), false)
  assert.equal(broker.state().requests.find((entry) => entry.id === second.id).status, 'queued')
  const c3 = fakeConnection()
  assert.deepEqual(broker.accept({ identity, request, connection: c3 }), { ok: true, cached: true })
  assert.deepEqual(c3.sent, [{ type: 'result', status: 'cached', values: { password: 'pw' } }])
  cache.dispose()
  broker.dispose()
})

test('非法 cache 选项拒绝答案且请求保持待处理', () => {
  const cache = createChannelCache()
  const broker = createBroker({ getConfig: () => config, cache, newId: () => 'r1' })
  const connection = fakeConnection()
  const accepted = broker.accept({ identity, request, connection })
  const bad = broker.answer(accepted.id, { password: 'pw' }, { ttlMinutes: 0, maxUses: 50 })
  assert.equal(bad.ok, false)
  assert.equal(broker.state().requests[0].status, 'queued')
  assert.equal(cache.list().length, 0)
  assert.equal(broker.answer(accepted.id, { password: 'pw' }, null).ok, false)
  assert.equal(broker.state().requests[0].status, 'queued')
  assert.equal(cache.list().length, 0)
  assert.equal(connection.sent.some((message) => message.type === 'accepted'), true)
  assert.equal(broker.answer(accepted.id, { password: 'pw' }, { ttlMinutes: 15, maxUses: 50 }).ok, true)
  assert.deepEqual(connection.sent.at(-1), { type: 'result', status: 'submitted', values: { password: 'pw' } })
  cache.dispose()
  broker.dispose()
})

test('未验证或无字段请求忽略 cache 选项', () => {
  const cache = createChannelCache()
  const noWhitelistConfig = { ...config, whitelist: { enabled: false, entries: [] } }
  const broker = createBroker({
    getConfig: () => noWhitelistConfig, cache, newId: (() => { let n = 0; return () => `r${++n}` })(),
  })
  const unverified = { ...identity, verified: false }
  const c1 = fakeConnection()
  const first = broker.accept({ identity: unverified, request, connection: c1 })
  assert.equal(broker.answer(first.id, { password: 'pw' }, { ttlMinutes: 0, maxUses: 0 }, { allowOnce: true }).ok, true)
  assert.equal(cache.list().length, 0)
  const c2 = fakeConnection()
  const second = broker.accept({ identity, request: { ...request, fields: [] }, connection: c2 })
  assert.equal(broker.answer(second.id, {}, { ttlMinutes: 0, maxUses: 0 }, { allowOnce: true }).ok, true)
  assert.equal(cache.list().length, 0)
  cache.dispose()
  broker.dispose()
})

test('未授权请求不命中也不消耗缓存', () => {
  const cache = createChannelCache()
  const key = buildCacheKey({ identity, description: request.description, fields: request.fields })
  cache.store({
    key,
    source: { user: identity.user, exe: identity.exe, commandLine: identity.commandLine },
    description: request.description,
    displayFields: [{ name: 'password', type: 'secret', required: true, label: '密码' }],
    values: { password: 'pw' },
    ttlMinutes: 15,
    maxUses: 1,
  })
  const deniedConfig = { ...config, whitelist: { enabled: true, entries: [] } }
  const broker = createBroker({ getConfig: () => deniedConfig, cache, newId: () => 'r1' })
  const connection = fakeConnection()
  const accepted = broker.accept({ identity, request, connection })
  assert.equal(accepted.ok, true)
  assert.equal(broker.state().requests[0].authorization, 'none')
  assert.equal(cache.list()[0].remainingUses, 1)
  assert.equal(connection.sent.some((message) => message.status === 'cached'), false)
  cache.dispose()
  broker.dispose()
})

test('临时授权初始不扣次数，后续请求跳过允许本次并扣次数', () => {
  const outside = { ...identity, exe: '/bin/other', commandLine: '/bin/other' }
  const authorizations = createChannelAuthorizations({
    platform: 'linux', now: () => 0,
    newId: (() => { let n = 0; return () => `a${++n}` })(),
    setTimeoutFn: () => ({ unref() {} }), clearTimeoutFn: () => {},
  })
  const broker = createBroker({
    getConfig: () => config, authorizations,
    newId: (() => { let n = 0; return () => `r${++n}` })(),
  })
  const first = fakeConnection()
  const accepted = broker.accept({ identity: outside, request, connection: first })
  assert.equal(broker.answer(accepted.id, { password: 'pw' }, undefined, {
    authorize: { ttlMinutes: 15, maxUses: 2 },
  }).ok, true)
  assert.equal(authorizations.list()[0].remainingUses, 2)
  const secondConnection = fakeConnection()
  const second = broker.accept({ identity: outside, request, connection: secondConnection })
  assert.equal(second.ok, true)
  assert.equal(broker.state().requests.find((entry) => entry.id === second.id).authorization, 'temporary')
  assert.equal(authorizations.list()[0].remainingUses, 1)
  assert.equal(broker.answer(second.id, { password: 'pw' }).ok, true)
  broker.dispose()
})

test('缓存命中要求已授权，并同时消耗授权和缓存次数', () => {
  const outside = { ...identity, exe: '/bin/other', commandLine: '/bin/other' }
  const cache = createChannelCache({ newId: (() => { let n = 0; return () => `c${++n}` })() })
  const authorizations = createChannelAuthorizations({
    platform: 'linux', now: () => 0,
    newId: (() => { let n = 0; return () => `a${++n}` })(),
    setTimeoutFn: () => ({ unref() {} }), clearTimeoutFn: () => {},
  })
  const broker = createBroker({
    getConfig: () => config, cache, authorizations,
    newId: (() => { let n = 0; return () => `r${++n}` })(),
  })
  const first = fakeConnection()
  const accepted = broker.accept({ identity: outside, request, connection: first })
  assert.equal(broker.answer(accepted.id, { password: 'pw' }, { ttlMinutes: 15, maxUses: 3 }, {
    authorize: { ttlMinutes: 15, maxUses: 2 },
  }).ok, true)
  assert.equal(cache.list()[0].remainingUses, 3)
  assert.equal(authorizations.list()[0].remainingUses, 2)
  const secondConnection = fakeConnection()
  const second = broker.accept({ identity: outside, request, connection: secondConnection })
  assert.equal(second.cached, true)
  assert.equal(cache.list()[0].remainingUses, 2)
  assert.equal(authorizations.list()[0].remainingUses, 1)
  assert.deepEqual(secondConnection.sent[0], {
    type: 'result', status: 'cached', values: { password: 'pw' },
  })
  broker.dispose()
})

test('只缓存输入不能绕过授权要求', () => {
  const outside = { ...identity, exe: '/bin/other', commandLine: '/bin/other' }
  const cache = createChannelCache()
  const authorizations = createChannelAuthorizations({
    platform: 'linux', now: () => 0,
    newId: (() => { let n = 0; return () => `a${++n}` })(),
    setTimeoutFn: () => ({ unref() {} }), clearTimeoutFn: () => {},
  })
  const broker = createBroker({
    getConfig: () => config, cache, authorizations,
    newId: (() => { let n = 0; return () => `r${++n}` })(),
  })
  const first = fakeConnection()
  const accepted = broker.accept({ identity: outside, request, connection: first })
  assert.equal(broker.answer(accepted.id, { password: 'pw' }, { ttlMinutes: 15, maxUses: 3 }, {
    allowOnce: true,
  }).ok, true)
  assert.equal(cache.list()[0].remainingUses, 3)
  const second = broker.accept({ identity: outside, request, connection: fakeConnection() })
  assert.equal(second.ok, true)
  assert.equal(broker.state().requests.find((entry) => entry.id === second.id).authorization, 'none')
  assert.equal(cache.list()[0].remainingUses, 3)
  broker.dispose()
})

test('未验证调用方不能建立临时授权，但可以允许本次', () => {
  const unverified = { ...identity, verified: false }
  const broker = createBroker({ getConfig: () => config, newId: () => 'r1' })
  const connection = fakeConnection()
  const accepted = broker.accept({ identity: unverified, request, connection })
  assert.equal(accepted.ok, true)
  assert.equal(broker.answer(accepted.id, { password: 'pw' }, undefined, {
    authorize: { ttlMinutes: 15, maxUses: 2 },
  }).ok, false)
  assert.equal(broker.state().requests[0].status, 'queued')
  assert.equal(broker.answer(accepted.id, { password: 'pw' }, undefined, { allowOnce: true }).ok, true)
  broker.dispose()
})

test('待处理队列已满时不消耗临时授权次数', () => {
  const outside = { ...identity, exe: '/bin/other', commandLine: '/bin/other' }
  const authorizations = createChannelAuthorizations({
    platform: 'linux', now: () => 0,
    newId: (() => { let n = 0; return () => `a${++n}` })(),
    setTimeoutFn: () => ({ unref() {} }), clearTimeoutFn: () => {},
  })
  authorizations.grant({ identity: outside, ttlMinutes: 15, maxUses: 2 })
  const broker = createBroker({ getConfig: () => config, authorizations, newId: () => 'r1' })
  assert.equal(broker.accept({ identity, request, connection: fakeConnection() }).ok, true)
  const blocked = broker.accept({ identity: outside, request, connection: fakeConnection() })
  assert.equal(blocked.status, 'too-many-requests')
  assert.equal(authorizations.list()[0].remainingUses, 2)
  broker.dispose()
})

test('临时授权写入失败时回滚本次缓存', () => {
  const outside = { ...identity, exe: '/bin/other', commandLine: '/bin/other' }
  const cache = createChannelCache()
  const authorizations = {
    match: () => false,
    consume: () => ({ hit: false }),
    grant: () => { throw new Error('boom') },
    remove: () => false,
    dispose: () => {},
  }
  const broker = createBroker({
    getConfig: () => config, cache, authorizations, newId: () => 'r1',
  })
  const accepted = broker.accept({ identity: outside, request, connection: fakeConnection() })
  const result = broker.answer(accepted.id, { password: 'pw' }, { ttlMinutes: 15, maxUses: 3 }, {
    authorize: { ttlMinutes: 15, maxUses: 2 },
  })
  assert.equal(result.ok, false)
  assert.equal(cache.list().length, 0)
  assert.equal(broker.state().requests[0].status, 'queued')
  broker.dispose()
})

test('未验证身份不命中缓存也不消耗次数', () => {
  const cache = createChannelCache()
  const key = buildCacheKey({ identity, description: request.description, fields: request.fields })
  cache.store({
    key,
    source: { user: identity.user, exe: identity.exe, commandLine: identity.commandLine },
    description: request.description,
    displayFields: [{ name: 'password', type: 'secret', required: true, label: '密码' }],
    values: { password: 'pw' },
    ttlMinutes: 15,
    maxUses: 1,
  })
  const noWhitelistConfig = { ...config, whitelist: { enabled: false, entries: [] } }
  const broker = createBroker({ getConfig: () => noWhitelistConfig, cache, newId: () => 'r1' })
  const connection = fakeConnection()
  const accepted = broker.accept({ identity: { ...identity, verified: false }, request, connection })
  assert.equal(accepted.ok, true)
  assert.equal(connection.sent[0].type, 'accepted')
  assert.equal(broker.state().requests.length, 1)
  assert.equal(cache.list()[0].remainingUses, 1)
  cache.dispose()
  broker.dispose()
})

test('缓存创建失败时拒绝答案并保持待处理', () => {
  const cache = {
    consume: () => ({ hit: false }),
    store: () => { throw new Error('cache-store-failed') },
    dispose: () => {},
  }
  const broker = createBroker({ getConfig: () => config, cache, newId: () => 'r1' })
  const connection = fakeConnection()
  const accepted = broker.accept({ identity, request, connection })
  assert.equal(broker.answer(accepted.id, { password: 'pw' }, { ttlMinutes: 15, maxUses: 50 }).ok, false)
  assert.equal(broker.state().requests[0].status, 'queued')
  cache.dispose()
  broker.dispose()
})
