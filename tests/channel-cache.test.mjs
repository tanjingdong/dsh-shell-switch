import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildCacheKey, createChannelCache } from '../src/channel/cache.mjs'

const identity = {
  verified: true, pid: 7, ppid: 1, user: 'alice', exe: '/usr/bin/deploy',
  argv: ['/usr/bin/deploy', '--prod'], commandLine: '/usr/bin/deploy --prod',
  cwd: '/srv', startedAt: '2026-01-01T00:00:00.000Z',
}

const fields = [
  {
    name: 'host', type: 'text', label: '主机', description: '显示说明', placeholder: 'db.example',
    default: 'db.local', required: true, maxLength: 64, pattern: '^[a-z.]+$',
  },
  { name: 'port', type: 'number', label: '端口', required: false, min: 1, max: 65535 },
  {
    name: 'mode', type: 'select', label: '模式', required: false,
    options: [{ value: 'b', label: 'B' }, { value: 'a', label: 'A' }],
  },
]

const displayFields = [
  { name: 'host', type: 'text', required: true, label: '主机' },
]

const source = { user: 'alice', exe: '/usr/bin/deploy', commandLine: '/usr/bin/deploy --prod' }

function createClock() {
  let current = 0
  let nextId = 1
  const timers = new Map()
  const handles = []
  const setTimeoutFn = (fn, ms) => {
    const handle = { id: nextId++, unrefed: false, unref() { this.unrefed = true } }
    timers.set(handle.id, { at: current + ms, fn })
    handles.push(handle)
    return handle
  }
  const clearTimeoutFn = (handle) => { if (handle) timers.delete(handle.id) }
  const advance = (ms, { runTimers = true } = {}) => {
    current += ms
    if (!runTimers) return
    for (const [id, timer] of [...timers]) {
      if (timer.at <= current) {
        timers.delete(id)
        timer.fn()
      }
    }
  }
  return { now: () => current, setTimeoutFn, clearTimeoutFn, advance, timers, handles }
}

function createCache(clock, ids = ['c1', 'c2', 'c3']) {
  let index = 0
  return createChannelCache({
    now: clock.now,
    newId: () => ids[index++] ?? `c${index}`,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  })
}

function storeOne(cache, overrides = {}) {
  return cache.store({
    key: 'k1',
    source,
    description: '连接生产主机',
    displayFields,
    values: { host: 'db.local' },
    ttlMinutes: 15,
    maxUses: 2,
    ...overrides,
  })
}

test('缓存键来源 A 排除进程瞬时字段并区分 argv', () => {
  const key = buildCacheKey({ identity, description: '连接生产主机', fields })
  assert.equal(typeof key, 'string')
  assert.equal(key.length, 64)

  const instantaneous = {
    ...identity, pid: 99, ppid: 3, startedAt: '2030-01-01T00:00:00.000Z', cwd: '/other',
  }
  assert.equal(buildCacheKey({ identity: instantaneous, description: '连接生产主机', fields }), key)
  assert.notEqual(
    buildCacheKey({ identity: { ...identity, argv: ['/usr/bin/deploy', '--dev'] }, description: '连接生产主机', fields }),
    key,
  )
  assert.notEqual(
    buildCacheKey({ identity: { ...identity, exe: '/usr/bin/other' }, description: '连接生产主机', fields }),
    key,
  )
  assert.notEqual(
    buildCacheKey({ identity: { ...identity, user: 'bob' }, description: '连接生产主机', fields }),
    key,
  )
  assert.equal(buildCacheKey({ identity: { ...identity, verified: false }, description: '连接生产主机', fields }), null)
  assert.equal(buildCacheKey({ identity, description: undefined, fields }), null)
})

test('缓存键说明按原文比较且字段只包含规范结构', () => {
  const key = buildCacheKey({ identity, description: '连接生产主机', fields })
  assert.notEqual(
    buildCacheKey({ identity, description: '连接生产主机 ', fields }),
    key,
  )
  assert.notEqual(
    buildCacheKey({ identity, description: '连接生产主机\r\n', fields }),
    buildCacheKey({ identity, description: '连接生产主机\n', fields }),
  )

  const presentationChanged = fields.map((field) => ({ ...field, label: `${field.label}-changed`, placeholder: 'x', description: 'changed', default: 'changed' }))
  assert.equal(buildCacheKey({ identity, description: '连接生产主机', fields: presentationChanged }), key)

  const reordered = [...fields].reverse()
  assert.equal(buildCacheKey({ identity, description: '连接生产主机', fields: reordered }), key)

  const optionReordered = fields.map((field) => (field.name === 'mode'
    ? { ...field, options: [...field.options].reverse().map((option) => ({ ...option, label: 'changed' })) }
    : field))
  assert.equal(buildCacheKey({ identity, description: '连接生产主机', fields: optionReordered }), key)

  const structureChanged = fields.map((field) => (field.name === 'port' ? { ...field, max: 1000 } : field))
  assert.notEqual(buildCacheKey({ identity, description: '连接生产主机', fields: structureChanged }), key)

  const optionValueChanged = fields.map((field) => (field.name === 'mode'
    ? { ...field, options: [{ value: 'c', label: 'C' }] }
    : field))
  assert.notEqual(buildCacheKey({ identity, description: '连接生产主机', fields: optionValueChanged }), key)
})

test('Windows 来源按路径/用户规范化并使用 commandLine', () => {
  const windows = {
    verified: true, user: 'Alice', exe: 'C:/Tools/Deploy.EXE',
    argv: ['ignored-by-windows'], commandLine: 'deploy.exe --prod',
  }
  const key = buildCacheKey({ identity: windows, description: '连接生产主机', fields, platform: 'win32' })
  assert.equal(
    buildCacheKey({
      identity: { ...windows, user: 'alice', exe: 'c:\\tools\\deploy.exe' },
      description: '连接生产主机', fields, platform: 'win32',
    }),
    key,
  )
  assert.notEqual(
    buildCacheKey({
      identity: { ...windows, commandLine: 'deploy.exe --dev' },
      description: '连接生产主机', fields, platform: 'win32',
    }),
    key,
  )
  assert.equal(
    typeof buildCacheKey({
      identity: { verified: true, user: 'alice', exe: '/usr/bin/deploy', commandLine: '/usr/bin/deploy --prod' },
      description: '连接生产主机', fields, platform: 'linux',
    }),
    'string',
  )
})

test('缓存条目返回无值元数据和浅拷贝，次数用尽立即删除', () => {
  const clock = createClock()
  const cache = createCache(clock)
  const meta = storeOne(cache)
  assert.equal(meta.id, 'c1')
  assert.equal(meta.description, '连接生产主机')
  assert.equal(meta.remainingUses, 2)
  assert.equal(meta.maxUses, 2)
  assert.equal(meta.ttlMinutes, 15)
  assert.equal('key' in meta, false)
  assert.equal('values' in meta, false)
  assert.equal(JSON.stringify(meta).includes('db.local'), false)
  assert.equal(clock.handles[0].unrefed, true)

  const values = { host: 'original' }
  const second = storeOne(cache, { key: 'k2', values, maxUses: 1 })
  assert.equal(second.remainingUses, 1)
  values.host = 'mutated'
  assert.deepEqual(cache.consume('k2'), { hit: true, values: { host: 'original' } })
  assert.equal(cache.list().some((entry) => entry.id === second.id), false)
  assert.equal(clock.timers.size, 1)

  clock.advance(1000)
  assert.deepEqual(cache.consume('k1'), { hit: true, values: { host: 'db.local' } })
  assert.equal(cache.list()[0].remainingUses, 1)
  assert.equal(cache.list()[0].lastUsedAt, '1970-01-01T00:00:01.000Z')
  assert.deepEqual(cache.consume('k1'), { hit: true, values: { host: 'db.local' } })
  assert.equal(cache.list().length, 0)
  assert.deepEqual(cache.consume('k1'), { hit: false })
})

test('TTL 到期和惰性清理都会删除条目并清除定时器', () => {
  const clock = createClock()
  const cache = createCache(clock)
  storeOne(cache, { key: 'expire-by-timer', ttlMinutes: 1 })
  assert.equal(clock.timers.size, 1)
  clock.advance(60_000)
  assert.equal(cache.list().length, 0)
  assert.equal(clock.timers.size, 0)
  assert.deepEqual(cache.consume('expire-by-timer'), { hit: false })

  storeOne(cache, { key: 'expire-lazy', ttlMinutes: 1 })
  clock.advance(60_000, { runTimers: false })
  assert.equal(cache.list().length, 0)
  assert.equal(clock.timers.size, 0)

  storeOne(cache, { key: 'expire-by-remove', ttlMinutes: 1 })
  clock.advance(60_000, { runTimers: false })
  assert.equal(cache.remove('c3'), false)
  assert.equal(clock.timers.size, 0)
})

test('覆盖同键条目会清理旧定时器和旧值', () => {
  const clock = createClock()
  const cache = createCache(clock)
  storeOne(cache, { key: 'k1', values: { host: 'old' }, ttlMinutes: 1, maxUses: 2 })
  clock.advance(10_000)
  const replacement = storeOne(cache, { key: 'k1', values: { host: 'new' }, ttlMinutes: 10, maxUses: 1 })
  assert.equal(cache.list().length, 1)
  assert.equal(cache.list()[0].id, replacement.id)
  assert.equal(clock.timers.size, 1)
  clock.advance(50_000)
  assert.deepEqual(cache.consume('k1'), { hit: true, values: { host: 'new' } })
  assert.equal(cache.list().length, 0)
  assert.equal(clock.timers.size, 0)
})

test('remove 与 dispose 清理条目、定时器和值引用', () => {
  const clock = createClock()
  const cache = createCache(clock, ['c1', 'c2', 'c3'])
  const first = storeOne(cache, { key: 'k1' })
  storeOne(cache, { key: 'k2' })
  assert.equal(cache.remove('missing'), false)
  assert.equal(cache.remove(first.id), true)
  assert.equal(cache.remove(first.id), false)
  assert.equal(cache.list().length, 1)
  assert.equal(clock.timers.size, 1)
  cache.dispose()
  assert.equal(cache.list().length, 0)
  assert.equal(clock.timers.size, 0)
})
