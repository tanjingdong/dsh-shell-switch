import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createChannelRoutes, mountChannelRoutes, CHANNEL_ROUTE_PATHS } from '../src/channel/routes.mjs'

const config = { whitelist: { enabled: true, entries: [] }, defaultTimeoutMs: 120000, maxTimeoutMs: 600000, autoOpen: true }
const owner = { principal: { kind: 'owner' } }
const broker = {
  state: () => ({ requests: [{ id: 'r1', status: 'queued', title: 't' }] }),
  answer: (id, values) => (id === 'r1' && values.password === 'pw' ? { ok: true } : { ok: false, error: 'bad-answer' }),
  cancel: (id) => (id === 'r1' ? { ok: true } : { ok: false, error: 'no-such-request' }),
}

function create() {
  const saved = []
  const routes = createChannelRoutes({
    getBroker: () => broker,
    getConfig: () => config,
    saveConfig: async (raw) => { saved.push(raw); return { ok: true, config: { ...config, autoOpen: raw.autoOpen !== false } } },
    getRecent: async () => [{ id: 'r1', outcome: 'submitted' }],
  })
  return { routes, saved }
}

const jsonBody = (result) => JSON.parse(result.body)

test('非 owner 的请求一律拒绝', async () => {
  const { routes } = create()
  for (const peer of [null, undefined, {}, { principal: { kind: 'viewer' } }]) {
    const result = await routes.handle('GET', '/dsh-tools/channel/state', {}, peer, '')
    assert.equal(result.status, 403)
  }
})

test('state 返回请求与界面配置', async () => {
  const { routes } = create()
  const result = await routes.handle('GET', '/dsh-tools/channel/state', {}, owner, '')
  assert.equal(result.status, 200)
  const body = JSON.parse(result.body)
  assert.equal(body.requests[0].id, 'r1')
  assert.equal(body.config.autoOpen, true)
  assert.equal(body.config.defaultTimeoutMs, 120000)
})

test('state 返回 ETag，忽略 remainingMs 变化并支持条件 GET 与鉴权', async () => {
  let requests = [{
    id: 'r1', status: 'queued', title: 't', remainingMs: 5000,
    expiresAt: '2026-01-01T00:00:05.000Z', output: [],
  }]
  const routes = createChannelRoutes({
    getBroker: () => ({ state: () => ({ requests }) }),
    getConfig: () => config,
    saveConfig: async () => ({ ok: true, config }),
    getRecent: async () => [],
  })
  const first = await routes.handle('GET', '/dsh-tools/channel/state', {}, owner, '')
  assert.equal(first.status, 200)
  assert.equal(typeof first.etag, 'string')
  assert.ok(first.etag.length > 0)
  assert.equal(jsonBody(first).requests[0].remainingMs, 5000)

  requests = [{ ...requests[0], remainingMs: 10 }]
  const cached = await routes.handle('GET', '/dsh-tools/channel/state', { 'if-none-match': first.etag }, owner, '')
  assert.equal(cached.status, 304)
  assert.equal(cached.body, '')
  assert.equal(cached.etag, first.etag)

  const cachedUpper = await routes.handle(
    'GET', '/dsh-tools/channel/state', { 'If-None-Match': [first.etag] }, owner, '',
  )
  assert.equal(cachedUpper.status, 304)

  const other = await routes.handle('GET', '/dsh-tools/channel/state', { 'if-none-match': '"other"' }, owner, '')
  assert.equal(other.status, 200)

  const forbidden = await routes.handle(
    'GET', '/dsh-tools/channel/state', { 'if-none-match': first.etag }, { principal: { kind: 'viewer' } }, '',
  )
  assert.equal(forbidden.status, 403)

  requests = [{ ...requests[0], title: 'changed' }]
  const changed = await routes.handle('GET', '/dsh-tools/channel/state', { 'if-none-match': first.etag }, owner, '')
  assert.equal(changed.status, 200)
  assert.notEqual(changed.etag, first.etag)
  assert.equal(jsonBody(changed).requests[0].title, 'changed')
})

test('answer/cancel 通过 broker 执行，config/recent 读写', async () => {
  const { routes, saved } = create()
  const ok = await routes.handle('POST', '/dsh-tools/channel/answer', {}, owner, JSON.stringify({ id: 'r1', values: { password: 'pw' } }))
  assert.equal(ok.status, 200)
  const bad = await routes.handle('POST', '/dsh-tools/channel/answer', {}, owner, JSON.stringify({ id: 'r1', values: { password: 'no' } }))
  assert.equal(bad.status, 400)
  assert.equal((await routes.handle('POST', '/dsh-tools/channel/cancel', {}, owner, JSON.stringify({ id: 'r1' }))).status, 200)
  const configResult = await routes.handle('GET', '/dsh-tools/channel/config', {}, owner, '')
  assert.equal(JSON.parse(configResult.body).config.autoOpen, true)
  const savedResult = await routes.handle('POST', '/dsh-tools/channel/config', {}, owner, JSON.stringify({ autoOpen: false }))
  assert.equal(savedResult.status, 200)
  assert.equal(saved.length, 1)
  assert.equal(JSON.parse(savedResult.body).config.autoOpen, false)
  const recent = await routes.handle('GET', '/dsh-tools/channel/recent', {}, owner, '')
  assert.equal(JSON.parse(recent.body).recent[0].outcome, 'submitted')
})

test('mountChannelRoutes 注册全部通道路由', () => {
  const registered = []
  const host = {
    webServer: { register: (options) => { registered.push(options.path); return () => {} } },
    effect: (fn) => { fn(); return () => {} },
  }
  assert.equal(mountChannelRoutes(host, create().routes), true)
  for (const path of CHANNEL_ROUTE_PATHS) assert.ok(registered.includes(path), `missing ${path}`)
  assert.equal(mountChannelRoutes({}, create().routes), false)
})

test('非 owner 在所有通道路由都被拒绝', async () => {
  const { routes } = create()
  for (const [method, path] of [
    ['GET', '/dsh-tools/channel/state'],
    ['GET', '/dsh-tools/channel/config'],
    ['GET', '/dsh-tools/channel/recent'],
    ['POST', '/dsh-tools/channel/config'],
    ['POST', '/dsh-tools/channel/answer'],
    ['POST', '/dsh-tools/channel/cancel'],
    ['GET', '/dsh-tools/channel/temporary-authorizations'],
    ['POST', '/dsh-tools/channel/temporary-authorizations/delete'],
  ]) {
    const result = await routes.handle(method, path, {}, { principal: { kind: 'viewer' } }, '{}')
    assert.equal(result.status, 403, `${method} ${path}`)
    assert.deepEqual(jsonBody(result), { error: 'forbidden' })
  }
})

test('state 在 broker 未就绪时返回 ready=false 且只暴露界面配置字段', async () => {
  const routes = createChannelRoutes({
    getBroker: () => null,
    getConfig: () => ({ ...config, secret: 'should-not-leak' }),
    saveConfig: async () => ({ ok: true, config }),
    getRecent: async () => [],
  })
  const result = await routes.handle('GET', '/dsh-tools/channel/state', {}, owner, '')
  assert.equal(result.status, 200)
  const body = jsonBody(result)
  assert.equal(body.ready, false)
  assert.deepEqual(body.requests, [])
  assert.deepEqual(body.config, { autoOpen: true, defaultTimeoutMs: 120000, maxTimeoutMs: 600000 })
  assert.equal(result.body.includes('should-not-leak'), false)
})

test('answer/cancel/config 拒绝非法 JSON 请求体', async () => {
  const { routes } = create()
  for (const path of ['/dsh-tools/channel/answer', '/dsh-tools/channel/cancel']) {
    for (const body of ['{', '[]', 'null']) {
      const result = await routes.handle('POST', path, {}, owner, body)
      assert.equal(result.status, 400, `${path} ${body}`)
      assert.deepEqual(jsonBody(result), { error: 'bad-json' })
    }
  }
  for (const body of ['{', '[]', 'null']) {
    const result = await routes.handle('POST', '/dsh-tools/channel/config', {}, owner, body)
    assert.equal(result.status, 400, `config ${body}`)
    assert.deepEqual(jsonBody(result), { errors: ['请求体不是合法 JSON'] })
  }
})

test('空或空白 POST 正文按非法 JSON 拒绝且不调用 saveConfig', async () => {
  const { routes, saved } = create()
  for (const body of ['', '   ', '\n\t ']) {
    const result = await routes.handle('POST', '/dsh-tools/channel/config', {}, owner, body)
    assert.equal(result.status, 400, JSON.stringify(body))
    assert.deepEqual(jsonBody(result), { errors: ['请求体不是合法 JSON'] })
  }
  assert.equal(saved.length, 0)
  for (const path of ['/dsh-tools/channel/answer', '/dsh-tools/channel/cancel']) {
    for (const body of ['', '   ', '\n\t ']) {
      const result = await routes.handle('POST', path, {}, owner, body)
      assert.equal(result.status, 400, `${path} ${JSON.stringify(body)}`)
      assert.deepEqual(jsonBody(result), { error: 'bad-json' })
    }
  }
})

test('answer/cancel 校验 id 和 values 形状', async () => {
  const { routes } = create()
  for (const body of [
    JSON.stringify({}),
    JSON.stringify({ id: 'r1' }),
    JSON.stringify({ id: 'r1', values: [] }),
    JSON.stringify({ id: 'r1', values: 'pw' }),
  ]) {
    const result = await routes.handle('POST', '/dsh-tools/channel/answer', {}, owner, body)
    assert.equal(result.status, 400, body)
    assert.equal(jsonBody(result).error, 'bad-answer')
    assert.equal(result.body.includes('pw'), false, body)
  }
  const cancel = await routes.handle('POST', '/dsh-tools/channel/cancel', {}, owner, '{}')
  assert.equal(cancel.status, 400)
  assert.deepEqual(jsonBody(cancel), { error: 'bad-cancel' })
})

test('broker 未就绪时 answer/cancel 返回 503 且不回显答案', async () => {
  const routes = createChannelRoutes({
    getBroker: () => null,
    getConfig: () => config,
    saveConfig: async () => ({ ok: true, config }),
    getRecent: async () => [],
  })
  const answer = await routes.handle('POST', '/dsh-tools/channel/answer', {}, owner, JSON.stringify({ id: 'r1', values: { password: 'pw' } }))
  assert.equal(answer.status, 503)
  assert.deepEqual(jsonBody(answer), { error: 'channel-not-ready' })
  assert.equal(answer.body.includes('pw'), false)
  const cancel = await routes.handle('POST', '/dsh-tools/channel/cancel', {}, owner, JSON.stringify({ id: 'r1' }))
  assert.equal(cancel.status, 503)
  assert.deepEqual(jsonBody(cancel), { error: 'channel-not-ready' })
})

test('broker 失败结果映射为 400 且保留或回退错误码', async () => {
  const routes = createChannelRoutes({
    getBroker: () => ({
      state: () => ({ requests: [] }),
      answer: () => ({ ok: false }),
      cancel: () => ({ ok: false, error: 'no-such-request' }),
    }),
    getConfig: () => config,
    saveConfig: async () => ({ ok: true, config }),
    getRecent: async () => [],
  })
  const answer = await routes.handle('POST', '/dsh-tools/channel/answer', {}, owner, JSON.stringify({ id: 'r1', values: { password: 'pw' } }))
  assert.equal(answer.status, 400)
  assert.deepEqual(jsonBody(answer), { ok: false, error: 'answer-failed' })
  assert.equal(answer.body.includes('pw'), false)
  const cancel = await routes.handle('POST', '/dsh-tools/channel/cancel', {}, owner, JSON.stringify({ id: 'r1' }))
  assert.equal(cancel.status, 400)
  assert.deepEqual(jsonBody(cancel), { ok: false, error: 'no-such-request' })
})

test('配置保存失败返回 errors 且不回显提交的行内秘密', async () => {
  const replies = [{ ok: false, errors: ['路径必须是绝对路径'] }, { ok: false }]
  const saved = []
  const routes = createChannelRoutes({
    getBroker: () => broker,
    getConfig: () => config,
    saveConfig: async (raw) => { saved.push(raw); return replies.shift() },
    getRecent: async () => [],
  })
  const secretBody = JSON.stringify({ autoOpen: false, password: 'pw-secret' })
  const bad = await routes.handle('POST', '/dsh-tools/channel/config', {}, owner, secretBody)
  assert.equal(bad.status, 400)
  assert.deepEqual(jsonBody(bad), { errors: ['路径必须是绝对路径'] })
  assert.equal(bad.body.includes('pw-secret'), false)
  const fallback = await routes.handle('POST', '/dsh-tools/channel/config', {}, owner, JSON.stringify({ autoOpen: false }))
  assert.equal(fallback.status, 400)
  assert.deepEqual(jsonBody(fallback), { errors: ['保存失败'] })
  assert.deepEqual(saved, [{ autoOpen: false, password: 'pw-secret' }, { autoOpen: false }])
})

test('内部异常返回 500 且不泄露异常信息', async () => {
  const routes = createChannelRoutes({
    getBroker: () => ({ state: () => { throw new Error('boom pw-secret') } }),
    getConfig: () => config,
    saveConfig: async () => ({ ok: true, config }),
    getRecent: async () => [],
  })
  const state = await routes.handle('GET', '/dsh-tools/channel/state', {}, owner, '')
  assert.equal(state.status, 500)
  assert.deepEqual(jsonBody(state), { error: 'handler-error' })
  assert.equal(state.body.includes('pw-secret'), false)
  const recentRoutes = createChannelRoutes({
    getBroker: () => broker,
    getConfig: () => config,
    saveConfig: async () => ({ ok: true, config }),
    getRecent: async () => { throw new Error('recent boom') },
  })
  const recent = await recentRoutes.handle('GET', '/dsh-tools/channel/recent', {}, owner, '')
  assert.equal(recent.status, 500)
  assert.deepEqual(jsonBody(recent), { error: 'handler-error' })
})

test('提交答案后 state/config/recent 与提交响应均不回显答案值', async () => {
  const { routes } = create()
  const submitted = await routes.handle('POST', '/dsh-tools/channel/answer', {}, owner, JSON.stringify({ id: 'r1', values: { password: 'pw' } }))
  assert.equal(submitted.status, 200)
  assert.deepEqual(jsonBody(submitted), { ok: true })
  assert.equal(submitted.body.includes('pw'), false)
  for (const [method, path] of [
    ['GET', '/dsh-tools/channel/state'],
    ['GET', '/dsh-tools/channel/config'],
    ['GET', '/dsh-tools/channel/recent'],
  ]) {
    const result = await routes.handle(method, path, {}, owner, '')
    assert.equal(result.status, 200, `${method} ${path}`)
    assert.equal(result.body.includes('pw'), false, `${method} ${path}`)
  }
})

test('路径匹配忽略查询串，未知路由或方法返回 404', async () => {
  const { routes } = create()
  assert.equal((await routes.handle('GET', '/dsh-tools/channel/state?x=1', {}, owner, '')).status, 200)
  const wrongMethod = await routes.handle('POST', '/dsh-tools/channel/state', {}, owner, '')
  assert.equal(wrongMethod.status, 404)
  assert.deepEqual(jsonBody(wrongMethod), { error: 'not-found' })
  assert.equal((await routes.handle('GET', '/dsh-tools/channel/answer', {}, owner, '')).status, 404)
  assert.equal((await routes.handle('GET', '/dsh-tools/other', {}, owner, '')).status, 404)
})

test('mountChannelRoutes 在宿主能力不完整时返回 false', () => {
  const routes = create().routes
  assert.equal(mountChannelRoutes(null, routes), false)
  assert.equal(mountChannelRoutes({ webServer: { register: () => {} } }, routes), false)
  assert.equal(mountChannelRoutes({ webServer: {}, effect: () => {} }, routes), false)
})

test('mountChannelRoutes 设置 ETag 且 304 响应不带正文', async () => {
  const handlers = new Map()
  const host = {
    webServer: {
      register: (options) => {
        handlers.set(options.path, options.handler)
        return () => {}
      },
    },
    effect: (fn) => { fn(); return () => {} },
  }
  assert.equal(mountChannelRoutes(host, create().routes), true)
  const invoke = (headers) => new Promise((resolve) => {
    const req = new EventEmitter()
    req.method = 'GET'
    req.url = '/dsh-tools/channel/state'
    req.headers = headers
    req.socket = { remoteAddress: '127.0.0.1' }
    const responseHeaders = {}
    let endArgs = null
    const res = {
      statusCode: 0,
      writableEnded: false,
      destroyed: false,
      setHeader: (name, value) => { responseHeaders[name] = value },
      end: (...args) => {
        res.writableEnded = true
        endArgs = args
        resolve({ status: res.statusCode, headers: responseHeaders, endArgs })
      },
    }
    handlers.get('/dsh-tools/channel/state')(req, res, owner)
    req.emit('end')
  })
  const first = await invoke({})
  assert.equal(first.status, 200)
  const etag = first.headers.etag ?? first.headers.ETag
  assert.equal(typeof etag, 'string')
  assert.equal(first.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(first.headers['cache-control'], 'no-store')
  const second = await invoke({ 'if-none-match': etag })
  assert.equal(second.status, 304)
  assert.equal(second.endArgs.length, 0)
  assert.equal(second.headers.etag ?? second.headers.ETag, etag)
  assert.equal(second.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(second.headers['cache-control'], 'no-store')
})

test('mountChannelRoutes 以 exact 注册，按 owner peer 鉴权并支持远程客户端', async () => {
  const handlers = new Map()
  const host = {
    webServer: {
      register: (options) => {
        assert.equal(options.kind, 'exact')
        assert.equal(typeof options.handler, 'function')
        handlers.set(options.path, options.handler)
        return () => {}
      },
    },
    effect: (fn) => { fn(); return () => {} },
  }
  assert.equal(mountChannelRoutes(host, create().routes), true)
  assert.equal(handlers.size, CHANNEL_ROUTE_PATHS.length)
  const invoke = ({ method = 'GET', path, peer, remoteAddress, body = null }) => new Promise((resolve) => {
    const req = new EventEmitter()
    req.method = method
    req.url = path
    req.headers = {}
    req.socket = { remoteAddress }
    const headers = {}
    const res = {
      statusCode: 0,
      writableEnded: false,
      destroyed: false,
      setHeader: (name, value) => { headers[name] = value },
      end: (responseBody) => {
        res.writableEnded = true
        resolve({ status: res.statusCode, body: responseBody, headers })
      },
    }
    handlers.get(path)(req, res, peer)
    if (body !== null) req.emit('data', body)
    req.emit('end')
  })
  const remoteOwner = await invoke({ path: '/dsh-tools/channel/state', peer: owner, remoteAddress: '203.0.113.10' })
  assert.equal(remoteOwner.status, 200)
  assert.equal(remoteOwner.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(remoteOwner.headers['cache-control'], 'no-store')
  const loopbackViewer = await invoke({ path: '/dsh-tools/channel/state', peer: { principal: { kind: 'viewer' } }, remoteAddress: '127.0.0.1' })
  assert.equal(loopbackViewer.status, 403)
  assert.deepEqual(jsonBody(loopbackViewer), { error: 'forbidden' })
  const answered = await invoke({
    method: 'POST',
    path: '/dsh-tools/channel/answer',
    peer: owner,
    remoteAddress: '203.0.113.10',
    body: JSON.stringify({ id: 'r1', values: { password: 'pw' } }),
  })
  assert.equal(answered.status, 200)
  assert.deepEqual(jsonBody(answered), { ok: true })
  assert.equal(answered.body.includes('pw'), false)
})

test('mountChannelRoutes 在分块边界拆开多字节 UTF-8 字符时不损坏请求正文', async () => {
  let captured = null
  const routes = createChannelRoutes({
    getBroker: () => ({
      state: () => ({ requests: [] }),
      answer: (id, values) => { captured = { id, values }; return { ok: true } },
      cancel: () => ({ ok: true }),
    }),
    getConfig: () => config,
    saveConfig: async () => ({ ok: true, config }),
    getRecent: async () => [],
  })
  let answerHandler = null
  const host = {
    webServer: {
      register: (options) => {
        if (options.path === '/dsh-tools/channel/answer') answerHandler = options.handler
        return () => {}
      },
    },
    effect: (fn) => { fn(); return () => {} },
  }
  assert.equal(mountChannelRoutes(host, routes), true)
  assert.ok(answerHandler)
  const payload = Buffer.from(JSON.stringify({ id: 'r1', values: { password: '密码' } }), 'utf8')
  const character = Buffer.from('密', 'utf8')
  const at = payload.indexOf(character)
  assert.ok(at > 0)
  const parts = [payload.subarray(0, at + 1), payload.subarray(at + 1)]
  const response = await new Promise((resolve) => {
    const req = new EventEmitter()
    req.method = 'POST'
    req.url = '/dsh-tools/channel/answer'
    req.headers = {}
    req.socket = { remoteAddress: '203.0.113.10' }
    const res = {
      statusCode: 0,
      writableEnded: false,
      destroyed: false,
      setHeader: () => {},
      end: (body) => {
        res.writableEnded = true
        resolve({ status: res.statusCode, body })
      },
    }
    answerHandler(req, res, owner)
    for (const part of parts) req.emit('data', part)
    req.emit('end')
  })
  assert.equal(response.status, 200)
  assert.deepEqual(JSON.parse(response.body), { ok: true })
  assert.deepEqual(captured, { id: 'r1', values: { password: '密码' } })
})

test('cache 路由 owner-only，列出并删除缓存条目且不返回 values', async () => {
  const entries = [{
    id: 'c1',
    source: { user: 'u', exe: '/bin/tool', commandLine: '/bin/tool' },
    description: '连接生产主机',
    fields: [{ name: 'host', type: 'text', required: true, label: '主机' }],
    createdAt: '2026-12-25T00:00:00.000Z',
    expiresAt: '2026-12-25T00:15:00.000Z',
    ttlMinutes: 15,
    maxUses: 50,
    remainingUses: 49,
    lastUsedAt: null,
  }]
  let removed = null
  const routes = createChannelRoutes({
    getBroker: () => broker,
    getConfig: () => config,
    saveConfig: async () => ({ ok: true, config }),
    getRecent: async () => [],
    getCacheEntries: () => entries,
    removeCacheEntry: (id) => {
      removed = id
      return id === 'c1'
    },
  })

  const listed = await routes.handle('GET', '/dsh-tools/channel/cache', {}, owner, '')
  assert.equal(listed.status, 200)
  assert.deepEqual(jsonBody(listed), { entries })
  assert.equal(JSON.stringify(jsonBody(listed)).includes('values'), false)

  const viewer = await routes.handle('GET', '/dsh-tools/channel/cache', {}, { principal: { kind: 'viewer' } }, '')
  assert.equal(viewer.status, 403)

  const badBody = await routes.handle('POST', '/dsh-tools/channel/cache/delete', {}, owner, '')
  assert.equal(badBody.status, 400)
  assert.deepEqual(jsonBody(badBody), { error: 'bad-cache-delete' })

  const badId = await routes.handle('POST', '/dsh-tools/channel/cache/delete', {}, owner, JSON.stringify({ id: 3 }))
  assert.equal(badId.status, 400)

  const deleted = await routes.handle('POST', '/dsh-tools/channel/cache/delete', {}, owner, JSON.stringify({ id: 'c1' }))
  assert.equal(deleted.status, 200)
  assert.deepEqual(jsonBody(deleted), { ok: true })
  assert.equal(removed, 'c1')

  const missing = await routes.handle('POST', '/dsh-tools/channel/cache/delete', {}, owner, JSON.stringify({ id: 'missing' }))
  assert.equal(missing.status, 404)
  assert.deepEqual(jsonBody(missing), { error: 'not-found' })
})

test('answer 路由将 cache 选项透传给 broker', async () => {
  const calls = []
  const routes = createChannelRoutes({
    getBroker: () => ({
      state: () => ({ requests: [] }),
      answer: (id, values, cache, decision) => {
        calls.push({ id, values, cache, decision })
        return { ok: true }
      },
      cancel: () => ({ ok: false }),
    }),
    getConfig: () => config,
    saveConfig: async () => ({ ok: true, config }),
    getRecent: async () => [],
  })
  const result = await routes.handle('POST', '/dsh-tools/channel/answer', {}, owner, JSON.stringify({
    id: 'r1', values: { host: 'db' }, cache: { ttlMinutes: 15, maxUses: 50 },
    allowOnce: true, authorize: { ttlMinutes: 15, maxUses: 50 },
  }))
  assert.equal(result.status, 200)
  assert.deepEqual(calls[0], {
    id: 'r1', values: { host: 'db' }, cache: { ttlMinutes: 15, maxUses: 50 },
    decision: { allowOnce: true, authorize: { ttlMinutes: 15, maxUses: 50 } },
  })
  await routes.handle('POST', '/dsh-tools/channel/answer', {}, owner, JSON.stringify({ id: 'r1', values: {} }))
  assert.equal(calls[1].cache, undefined)
})

test('临时授权列表与删除路由返回元数据并保留错误语义', async () => {
  const entries = [{
    id: 't1', source: { user: 'u', exe: '/bin/tool', commandLine: '/bin/tool --prod' },
    createdAt: '2026-12-30T00:00:00.000Z', expiresAt: '2026-12-30T00:15:00.000Z',
    ttlMinutes: 15, maxUses: 50, remainingUses: 49, lastUsedAt: null,
  }]
  let removed = null
  const routes = createChannelRoutes({
    getBroker: () => ({ state: () => ({ requests: [] }) }),
    getConfig: () => config,
    saveConfig: async () => ({ ok: true, config }),
    getRecent: async () => [],
    getTemporaryAuthorizations: async () => entries,
    removeTemporaryAuthorization: async (id) => { removed = id; return id === 't1' },
  })
  const listed = await routes.handle('GET', '/dsh-tools/channel/temporary-authorizations', {}, owner, '')
  assert.equal(listed.status, 200)
  assert.deepEqual(jsonBody(listed), { entries })
  const deleted = await routes.handle('POST', '/dsh-tools/channel/temporary-authorizations/delete', {}, owner, JSON.stringify({ id: 't1' }))
  assert.equal(deleted.status, 200)
  assert.equal(removed, 't1')
  const missing = await routes.handle('POST', '/dsh-tools/channel/temporary-authorizations/delete', {}, owner, JSON.stringify({ id: 'nope' }))
  assert.equal(missing.status, 404)
  const bad = await routes.handle('POST', '/dsh-tools/channel/temporary-authorizations/delete', {}, owner, '{}')
  assert.equal(bad.status, 400)
})
