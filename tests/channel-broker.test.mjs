import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBroker } from '../src/channel/broker.mjs'

const config = {
  whitelist: { enabled: true, entries: [{ id: 'e1', name: 'tool', exe: '/bin/tool', argsContains: '', enabled: true }] },
  maxPending: 1, defaultTimeoutMs: 120000, maxTimeoutMs: 600000, autoOpen: true,
  audit: { enabled: true, maxEntries: 200, retentionDays: 7 },
}
const identity = { verified: true, pid: 7, ppid: 1, user: 'u', exe: '/bin/tool', commandLine: '/bin/tool', startedAt: null }
const request = {
  title: '连接主机', description: '', timeoutMs: 1000, submitLabel: '提交', cancelLabel: '取消',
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

test('白名单拒绝、未验证身份和待处理上限给出明确结果', () => {
  const audit = fakeAudit()
  const broker = createBroker({ getConfig: () => config, audit, newId: () => 'r1' })
  const deniedConnection = fakeConnection()
  const denied = broker.accept({ identity: { ...identity, verified: false }, request, connection: deniedConnection })
  assert.equal(denied.status, 'denied')
  assert.deepEqual(deniedConnection.sent[0], { type: 'result', status: 'denied' })
  assert.equal(audit.entries[0].blocked, true)
  const first = fakeConnection()
  assert.equal(broker.accept({ identity, request, connection: first }).ok, true)
  const second = fakeConnection()
  assert.equal(broker.accept({ identity, request, connection: second }).status, 'too-many-requests')
  assert.deepEqual(second.sent[0], { type: 'result', status: 'too-many-requests' })
})

test('请求省略按钮标签时状态也不注入默认标签', () => {
  const broker = createBroker({ getConfig: () => config, newId: () => 'r1' })
  const connection = fakeConnection()
  const accepted = broker.accept({
    identity,
    request: { title: '连接主机', description: '', timeoutMs: 1000, fields: [], output: [] },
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
