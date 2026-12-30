import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createChannelAuthorizations } from '../src/channel/authorizations.mjs'

const identity = {
  verified: true, pid: 7, ppid: 1, user: 'u', exe: '/bin/tool',
  commandLine: '/bin/tool --prod', argv: ['/bin/tool', '--prod'],
}

function setup() {
  let time = 0
  let nextId = 0
  const timers = []
  const store = createChannelAuthorizations({
    platform: 'linux',
    now: () => time,
    newId: () => `a${++nextId}`,
    setTimeoutFn: (fn, ms) => {
      const handle = { fn, ms, cleared: false, unref() {} }
      timers.push(handle)
      return handle
    },
    clearTimeoutFn: (handle) => { if (handle) handle.cleared = true },
  })
  return { store, timers, advance: (ms) => { time += ms } }
}

test('创建不消耗次数，后续每次命中消耗一次', () => {
  const { store } = setup()
  const granted = store.grant({ identity, ttlMinutes: 15, maxUses: 2 })
  assert.equal(granted.remainingUses, 2)
  assert.equal(granted.lastUsedAt, null)
  assert.equal('values' in granted, false)
  assert.equal(store.match(identity), true)
  assert.deepEqual(store.consume(identity), { hit: true })
  assert.equal(store.list()[0].remainingUses, 1)
  assert.equal(store.list()[0].lastUsedAt, '1970-01-01T00:00:00.000Z')
  assert.deepEqual(store.consume(identity), { hit: true })
  assert.equal(store.match(identity), false)
  assert.equal(store.list().length, 0)
})

test('到期后自动失效并清理定时器', () => {
  const { store, timers, advance } = setup()
  assert.ok(store.grant({ identity, ttlMinutes: 15, maxUses: 2 }))
  advance(15 * 60 * 1000)
  assert.equal(store.match(identity), false)
  assert.equal(store.list().length, 0)
  assert.equal(timers[0].cleared, true)
})

test('未验证来源不能创建或匹配临时授权', () => {
  const { store } = setup()
  assert.equal(store.grant({ identity: { ...identity, verified: false }, ttlMinutes: 15, maxUses: 2 }), null)
  assert.equal(store.match({ ...identity, verified: false }), false)
  assert.deepEqual(store.consume({ ...identity, verified: false }), { hit: false })
})

test('删除、dispose 清空记录且列表只返回元数据', () => {
  const { store, timers } = setup()
  const first = store.grant({ identity, ttlMinutes: 15, maxUses: 2 })
  const second = store.grant({ identity: { ...identity, user: 'v' }, ttlMinutes: 5, maxUses: 3 })
  assert.equal(store.list().length, 2)
  assert.equal(store.remove(first.id), true)
  assert.equal(store.remove(first.id), false)
  assert.equal(store.list().length, 1)
  store.dispose()
  assert.equal(store.list().length, 0)
  assert.equal(store.match(identity), false)
  assert.equal(timers.every((timer) => timer.cleared), true)
  assert.equal(JSON.stringify(second).includes('value'), false)
})
