import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

function loadBundle(globals = {}) {
  const code = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let entry = null
  const window = { __ModuleLoader__: { load: (value) => { entry = value } } }
  vm.runInNewContext(code, { window, ...globals })
  assert.ok(entry, 'bundle must register itself')
  return entry
}

function moduleOf(bundle, react) {
  return bundle.factory((name) => {
    assert.equal(name, 'react')
    return react
  })
}

function createReactHarness() {
  const states = []
  const effects = []
  let cursor = 0
  let nextEffects = []
  const sameDeps = (left, right) => {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((value, index) => Object.is(value, right[index]))
  }
  const react = {
    Fragment: 'Fragment',
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => {
      const index = cursor++
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
      const setState = (next) => {
        states[index] = typeof next === 'function' ? next(states[index]) : next
      }
      return [states[index], setState]
    },
    useEffect: (fn, deps) => { nextEffects.push({ fn, deps }) },
  }
  return {
    react,
    begin() { cursor = 0; nextEffects = [] },
    commit() {
      const length = Math.max(effects.length, nextEffects.length)
      for (let i = 0; i < length; i++) {
        const previous = effects[i]
        const next = nextEffects[i]
        if (!next) {
          if (typeof previous?.cleanup === 'function') previous.cleanup()
          continue
        }
        if (!previous || !sameDeps(previous.deps, next.deps)) {
          if (typeof previous?.cleanup === 'function') previous.cleanup()
          effects[i] = { deps: next.deps, cleanup: next.fn() }
        }
      }
      effects.length = nextEffects.length
    },
    unmount() {
      for (const effect of effects) if (typeof effect?.cleanup === 'function') effect.cleanup()
      effects.length = 0
    },
  }
}

function findNode(node, predicate) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findNode(item, predicate)
      if (found) return found
    }
    return null
  }
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const found = findNode(child, predicate)
    if (found) return found
  }
  return null
}

function texts(node, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (Array.isArray(node)) {
    for (const item of node) texts(item, out)
    return out
  }
  if (typeof node === 'object') {
    if (node.type === 'style') return out
    for (const child of node.children ?? []) texts(child, out)
  }
  return out
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  }
}

const sampleConfig = {
  whitelist: { enabled: true, entries: [] },
  defaultTimeoutMs: 120000,
  maxTimeoutMs: 600000,
  maxPending: 8,
  autoOpen: true,
  audit: { enabled: true, maxEntries: 200, retentionDays: 7 },
}

const cacheEntry = {
  id: 'c1',
  source: { user: 'u', exe: '/bin/tool', commandLine: '/bin/tool --prod' },
  description: '连接生产主机',
  fields: [{ name: 'host', type: 'text', required: true, label: '主机' }],
  createdAt: '2026-12-25T00:00:00.000Z',
  expiresAt: '2026-12-25T00:15:00.000Z',
  ttlMinutes: 15,
  maxUses: 50,
  remainingUses: 49,
  lastUsedAt: null,
  values: { host: 'TOP-SECRET' },
}

async function mountCacheSettings(fetchImpl) {
  const harness = createReactHarness()
  const module = moduleOf(loadBundle({ navigator: { language: 'en-US' }, fetch: fetchImpl }), harness.react)
  const render = () => {
    harness.begin()
    const tree = module.__channelTest.ChannelSettings({})
    harness.commit()
    return tree
  }
  let tree = render()
  for (let i = 0; i < 3; i++) {
    await flush()
    tree = render()
  }
  return { harness, module, render, tree }
}

test('设置页读取缓存列表、不显示值并删除条目', async () => {
  let entries = [cacheEntry]
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init })
    if (url === '/dsh-tools/channel/cache') return jsonResponse(200, { entries })
    if (url === '/dsh-tools/channel/cache/delete') {
      const body = JSON.parse(init.body || '{}')
      entries = entries.filter((entry) => entry.id !== body.id)
      return jsonResponse(200, { ok: true })
    }
    if (url === '/dsh-tools/channel/config') return jsonResponse(200, { config: sampleConfig })
    if (url === '/dsh-tools/channel/recent') return jsonResponse(200, { recent: [] })
    if (url === '/dsh-tools/channel/temporary-authorizations') return jsonResponse(200, { entries: [] })
    throw new Error(`unexpected url ${url}`)
  }
  const { tree, render, harness } = await mountCacheSettings(fetchImpl)
  let words = texts(tree)
  for (const expected of [
    'Cached answers',
    '连接生产主机',
    '/bin/tool --prod',
    '49/50 uses left',
    'Refresh',
  ]) {
    assert.ok(words.some((value) => value.includes(expected)), `missing cache settings label ${expected}: ${JSON.stringify(words)}`)
  }
  assert.equal(words.some((value) => value.includes('TOP-SECRET')), false)
  const deleteButton = findNode(tree, (node) => node.type === 'button' && texts(node).includes('Delete'))
  assert.ok(deleteButton)
  deleteButton.props.onClick()
  await flush()
  await flush()
  const afterDelete = render()
  assert.ok(calls.some((call) => call.url === '/dsh-tools/channel/cache/delete'
    && JSON.parse(call.init.body).id === 'c1'))
  const afterWords = texts(afterDelete)
  assert.ok(afterWords.some((value) => value.includes('No cached answers')))
  assert.ok(!afterWords.some((value) => value.includes('连接生产主机')))
  harness.unmount()
})

test('缓存列表读取失败显示本地化错误而不是空状态', async () => {
  const fetchImpl = async (url) => {
    if (url === '/dsh-tools/channel/cache') return jsonResponse(403, { error: 'forbidden' })
    if (url === '/dsh-tools/channel/config') return jsonResponse(200, { config: sampleConfig })
    if (url === '/dsh-tools/channel/recent') return jsonResponse(200, { recent: [] })
    if (url === '/dsh-tools/channel/temporary-authorizations') return jsonResponse(200, { entries: [] })
    throw new Error(`unexpected url ${url}`)
  }
  const { tree, harness } = await mountCacheSettings(fetchImpl)
  const words = texts(tree)
  assert.ok(words.some((value) => value.includes('Failed to load cached answers (403)')), JSON.stringify(words))
  assert.ok(!words.some((value) => value.includes('No cached answers')))
  harness.unmount()
})

test('删除返回 404 显示已失效并重新读取列表', async () => {
  let entries = [cacheEntry]
  let deleteCalls = 0
  let cacheReads = 0
  const fetchImpl = async (url, init = {}) => {
    if (url === '/dsh-tools/channel/cache') {
      cacheReads += 1
      return jsonResponse(200, { entries })
    }
    if (url === '/dsh-tools/channel/cache/delete') {
      deleteCalls += 1
      entries = []
      return jsonResponse(404, { error: 'not-found' })
    }
    if (url === '/dsh-tools/channel/config') return jsonResponse(200, { config: sampleConfig })
    if (url === '/dsh-tools/channel/recent') return jsonResponse(200, { recent: [] })
    if (url === '/dsh-tools/channel/temporary-authorizations') return jsonResponse(200, { entries: [] })
    throw new Error(`unexpected url ${url}`)
  }
  const { tree, render, harness } = await mountCacheSettings(fetchImpl)
  const deleteButton = findNode(tree, (node) => node.type === 'button' && texts(node).includes('Delete'))
  assert.ok(deleteButton)
  deleteButton.props.onClick()
  await flush()
  await flush()
  const words = texts(render())
  assert.ok(words.some((value) => value.includes('This cached answer is no longer valid')), JSON.stringify(words))
  assert.ok(!words.some((value) => value.includes('No cached answers')))
  assert.equal(deleteCalls, 1)
  assert.ok(cacheReads >= 2)
  harness.unmount()
})

test('最近请求将 cached 显示为 Cache hit', async () => {
  const fetchImpl = async (url) => {
    if (url === '/dsh-tools/channel/cache') return jsonResponse(200, { entries: [] })
    if (url === '/dsh-tools/channel/config') return jsonResponse(200, { config: sampleConfig })
    if (url === '/dsh-tools/channel/recent') {
      return jsonResponse(200, {
        recent: [{
          id: 'r1', at: '2026-12-25T00:00:00.000Z', title: '连接主机', outcome: 'cached',
          caller: { user: 'u', exe: '/bin/tool', commandLine: '/bin/tool' }, fieldNames: ['host'],
        }],
      })
    }
    if (url === '/dsh-tools/channel/temporary-authorizations') return jsonResponse(200, { entries: [] })
    throw new Error(`unexpected url ${url}`)
  }
  const { tree, harness } = await mountCacheSettings(fetchImpl)
  assert.ok(texts(tree).some((value) => value.includes('Cache hit')), JSON.stringify(texts(tree)))
  harness.unmount()
})

test('设置页显示临时授权元数据并可删除', async () => {
  let entries = [{
    id: 't1', source: { user: 'u', exe: '/bin/tool', commandLine: '/bin/tool --prod' },
    createdAt: '2026-12-30T00:00:00.000Z', expiresAt: '2026-12-30T00:15:00.000Z',
    ttlMinutes: 15, maxUses: 50, remainingUses: 49, lastUsedAt: null,
  }]
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init })
    if (url === '/dsh-tools/channel/temporary-authorizations') return jsonResponse(200, { entries })
    if (url === '/dsh-tools/channel/temporary-authorizations/delete') {
      const body = JSON.parse(init.body || '{}')
      entries = entries.filter((entry) => entry.id !== body.id)
      return jsonResponse(200, { ok: true })
    }
    if (url === '/dsh-tools/channel/config') return jsonResponse(200, { config: sampleConfig })
    if (url === '/dsh-tools/channel/recent') return jsonResponse(200, { recent: [] })
    if (url === '/dsh-tools/channel/cache') return jsonResponse(200, { entries: [] })
    throw new Error(`unexpected url ${url}`)
  }
  let { tree, render, harness } = await mountCacheSettings(fetchImpl)
  let words = texts(tree)
  for (const expected of [
    'Temporary authorizations', '/bin/tool --prod', '15 min', '49/50 uses left', 'Not used yet',
  ]) {
    assert.ok(words.some((value) => value.includes(expected)), `missing ${expected}: ${JSON.stringify(words)}`)
  }
  const deleteButton = findNode(tree, (node) => node.type === 'button' && texts(node).includes('Delete'))
  assert.ok(deleteButton)
  deleteButton.props.onClick()
  for (let i = 0; i < 3; i++) {
    await flush()
    tree = render()
  }
  assert.equal(entries.length, 0)
  assert.ok(texts(tree).some((value) => value.includes('No temporary authorizations')))
  harness.unmount()
})
