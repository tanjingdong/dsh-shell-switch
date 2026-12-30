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

const statelessReact = () => ({
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  Fragment: 'Fragment',
})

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
    useEffect: (fn, deps) => {
      nextEffects.push({ fn, deps })
    },
  }
  return {
    react,
    begin() {
      cursor = 0
      nextEffects = []
    },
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
      for (const effect of effects) {
        if (typeof effect?.cleanup === 'function') effect.cleanup()
      }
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
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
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
const plain = (value) => JSON.parse(JSON.stringify(value))

function queuedRequest(overrides = {}) {
  return {
    id: 'r1',
    status: 'queued',
    title: '',
    description: 'Deploy host',
    fields: [{ name: 'host', type: 'text', label: 'Host', required: true }],
    output: [{ kind: 'text', text: 'ready' }],
    host: 'h',
    caller: { pid: 1, ppid: 2, user: '', exe: '', verified: false },
    authorization: 'whitelist',
    remainingMs: 5000,
    ...overrides,
  }
}

function fakeDocument({ visibilityState = 'visible', hidden = false } = {}) {
  const listeners = new Map()
  return {
    visibilityState,
    hidden,
    listeners,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type, event) {
      for (const fn of [...(listeners.get(type) || [])]) fn(event)
    },
  }
}

function copyDocument({ execResult = true } = {}) {
  const state = { appended: false, removed: false, selected: false, value: '', command: null }
  const body = {
    appendChild(node) {
      state.appended = true
      node.parentNode = body
      return node
    },
    removeChild(node) {
      state.removed = true
      node.parentNode = null
      return node
    },
  }
  const textarea = {
    parentNode: null,
    style: {},
    value: '',
    setAttribute() {},
    select() { state.selected = true },
    setSelectionRange() {},
    remove() {
      state.removed = true
      textarea.parentNode = null
    },
  }
  return {
    state,
    body,
    createElement: (tag) => {
      assert.equal(tag, 'textarea')
      return textarea
    },
    execCommand: (command) => {
      state.command = command
      state.value = textarea.value
      return execResult
    },
  }
}

function jsonResponse(status, payload, etag) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: etag === undefined ? undefined : {
      get: (name) => (String(name).toLowerCase() === 'etag' ? etag : null),
    },
    json: async () => payload,
  }
}

test('channelAnswerPayload 将空可选字段显式置空并保留布尔与数值', () => {
  const module = moduleOf(loadBundle({ navigator: { language: 'en-US' } }), statelessReact())
  const payload = module.__channelTest.channelAnswerPayload([
    { name: 'host', type: 'text', required: true },
    { name: 'port', type: 'number', default: 22 },
    { name: 'note', type: 'text', default: 'old' },
    { name: 'agree', type: 'boolean' },
    { name: 'mode', type: 'select', options: [{ value: 'a' }] },
    { name: 'password', type: 'secret', required: true },
  ], {
    host: 'db.local', port: '', note: '', agree: false, mode: '', password: '',
  })
  assert.deepEqual(plain(payload), {
    host: 'db.local', port: null, note: null, agree: false, mode: null, password: null,
  })

  const prefilled = module.__channelTest.channelAnswerPayload([
    { name: 'host', type: 'text', required: true },
    { name: 'port', type: 'number', default: 22 },
    { name: 'note', type: 'text', default: 'old' },
    { name: 'agree', type: 'boolean' },
    { name: 'mode', type: 'select', options: [{ value: 'a' }] },
    { name: 'password', type: 'secret', required: true },
  ], {
    host: 'db.local', port: '22', note: 'hello', agree: true, mode: 'a', password: 'pw',
  })
  assert.deepEqual(plain(prefilled), {
    host: 'db.local', port: 22, note: 'hello', agree: true, mode: 'a', password: 'pw',
  })

  const empty = module.__channelTest.channelAnswerPayload([
    { name: 'a', type: 'text' },
    { name: 'b', type: 'number' },
    { name: 'c', type: 'boolean' },
  ], { a: undefined, b: null, c: undefined })
  assert.deepEqual(plain(empty), { a: null, b: null, c: false })

  const requiredEmpty = module.__channelTest.channelAnswerPayload(
    [{ name: 'host', type: 'text', required: true }], { host: '' },
  )
  assert.deepEqual(plain(requiredEmpty), { host: null })
})

test('提交时清空的默认可选字段以显式 null 发送', async () => {
  const calls = []
  const harness = createReactHarness()
  const module = moduleOf(loadBundle({
    navigator: { language: 'en-US' },
    fetch: async (url, init = {}) => {
      calls.push({ url, init })
      return jsonResponse(200, { ok: true })
    },
  }), harness.react)
  const request = queuedRequest({
    fields: [
      { name: 'note', type: 'text', label: 'Note', default: 'old' },
      { name: 'agree', type: 'boolean', label: 'Agree' },
    ],
    output: [],
  })
  harness.begin()
  let tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  const noteInput = findNode(tree, (node) => node.type === 'input' && node.props.name === 'note')
  assert.ok(noteInput)
  assert.equal(noteInput.props.value, 'old')
  noteInput.props.onChange({ target: { value: '' } })
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  const form = findNode(tree, (node) => node.type === 'form')
  assert.ok(form)
  form.props.onSubmit({ preventDefault() {} })
  await flush()
  const answer = calls.find((call) => call.url === '/dsh-tools/channel/answer')
  assert.ok(answer)
  const body = JSON.parse(answer.init.body)
  assert.equal(body.values.note, null)
  assert.equal(body.values.agree, false)
  harness.unmount()
})

test('channelCopyText 优先使用 Clipboard API，失败时回退到 textarea', async () => {
  const written = []
  let module = moduleOf(loadBundle({
    navigator: { language: 'en-US', clipboard: { writeText: async (text) => { written.push(text) } } },
    document: copyDocument(),
  }), statelessReact())
  assert.equal(await module.__channelTest.channelCopyText('tok'), true)
  assert.deepEqual(written, ['tok'])

  const rejectedDoc = copyDocument({ execResult: true })
  module = moduleOf(loadBundle({
    navigator: {
      language: 'en-US',
      clipboard: { writeText: async () => { throw new Error('denied') } },
    },
    document: rejectedDoc,
  }), statelessReact())
  assert.equal(await module.__channelTest.channelCopyText('tok2'), true)
  assert.equal(rejectedDoc.state.appended, true)
  assert.equal(rejectedDoc.state.selected, true)
  assert.equal(rejectedDoc.state.removed, true)
  assert.equal(rejectedDoc.state.command, 'copy')
  assert.equal(rejectedDoc.state.value, 'tok2')

  const failedDoc = copyDocument({ execResult: false })
  module = moduleOf(loadBundle({
    navigator: { language: 'en-US' }, document: failedDoc,
  }), statelessReact())
  assert.equal(await module.__channelTest.channelCopyText('x'), false)
  assert.equal(failedDoc.state.removed, true)

  module = moduleOf(loadBundle({}), statelessReact())
  assert.equal(await module.__channelTest.channelCopyText('x'), false)
})

test('channelPollState 保存 ETag、发送 If-None-Match 并在 304 返回 null', async () => {
  const requests = []
  const responses = [
    jsonResponse(200, { ready: true, requests: [{ id: 'r1' }], config: { autoOpen: true } }, '"e1"'),
    jsonResponse(304, null, '"e1"'),
    jsonResponse(200, { ready: true, requests: [], config: { autoOpen: false } }, '"e2"'),
    jsonResponse(304, null, '"e2"'),
  ]
  const module = moduleOf(loadBundle({
    navigator: { language: 'en-US' },
    fetch: async (url, init = {}) => {
      requests.push({ url, method: init.method, headers: init.headers })
      return responses.shift()
    },
  }), statelessReact())
  const poll = module.__channelTest.channelPollState

  const first = await poll()
  assert.equal(first.requests[0].id, 'r1')
  assert.equal(requests[0].url, '/dsh-tools/channel/state')
  assert.equal(requests[0].headers?.['If-None-Match'], undefined)

  assert.equal(await poll(), null)
  assert.equal(requests[1].headers['If-None-Match'], '"e1"')

  const third = await poll()
  assert.equal(third.config.autoOpen, false)
  assert.equal(requests[2].headers['If-None-Match'], '"e1"')

  assert.equal(await poll(), null)
  assert.equal(requests[3].headers['If-None-Match'], '"e2"')

  const plainModule = moduleOf(loadBundle({
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ requests: [] }) }),
  }), statelessReact())
  assert.deepEqual(plain(await plainModule.__channelTest.channelPollState()), { requests: [] })

  const forbiddenModule = moduleOf(loadBundle({
    navigator: { language: 'en-US' },
    fetch: async () => jsonResponse(403, { error: 'forbidden' }),
  }), statelessReact())
  await assert.rejects(
    () => forbiddenModule.__channelTest.channelPollState(),
    (error) => error.status === 403 && error.message === 'Request failed (HTTP 403)',
  )
})

test('channelRefreshRemaining 按 expiresAt 与当前时间更新 remainingMs', () => {
  const module = moduleOf(loadBundle({}), statelessReact())
  const expiredAt = new Date(3_000).toISOString()
  const futureAt = new Date(10_000).toISOString()
  const refreshed = module.__channelTest.channelRefreshRemaining([
    { id: 'r1', status: 'queued', expiresAt: futureAt, remainingMs: 123 },
    { id: 'r2', status: 'queued', remainingMs: 5 },
    { id: 'r3', status: 'submitted', expiresAt: expiredAt, remainingMs: 50 },
  ], 4_000)
  assert.equal(refreshed.length, 3)
  assert.equal(refreshed[0].remainingMs, 6000)
  assert.equal(refreshed[0].expiresAt, futureAt)
  assert.equal(refreshed[1].remainingMs, 5)
  assert.equal(refreshed[2].remainingMs, 0)
})

test('初始焦点覆盖文本字段、布尔首字段与仅输出主按钮', () => {
  const module = moduleOf(loadBundle({ navigator: { language: 'en-US' } }), statelessReact())
  const render = (request) => module.__channelTest.ChannelCard({ request, onDismiss: () => {} })

  const textTree = render(queuedRequest({
    fields: [{ name: 'host', type: 'text', label: 'Host', required: true }],
  }))
  const textInput = findNode(textTree, (node) => node.type === 'input' && node.props.type !== 'checkbox')
  assert.ok(textInput)
  assert.equal(textInput.props.autoFocus, true)

  const boolTree = render(queuedRequest({
    fields: [{ name: 'agree', type: 'boolean', label: 'Agree' }],
  }))
  const checkbox = findNode(boolTree, (node) => node.type === 'input' && node.props.type === 'checkbox')
  assert.ok(checkbox)
  assert.equal(checkbox.props.autoFocus, true)

  const outputTree = render(queuedRequest({ fields: [] }))
  const primary = findNode(
    outputTree, (node) => node.type === 'button' && String(node.props.className).includes('dsh-channel-button-primary'),
  )
  assert.ok(primary)
  assert.equal(primary.props.autoFocus, true)
})

test('Escape 由文档级监听处理取消与关闭且不会重复触发', async () => {
  const document = fakeDocument()
  const calls = []
  const harness = createReactHarness()
  const module = moduleOf(loadBundle({
    navigator: { language: 'en-US' },
    document,
    fetch: async (url, init = {}) => {
      calls.push({ url, method: init.method, body: init.body })
      return jsonResponse(200, { ok: true })
    },
  }), harness.react)
  const request = queuedRequest()
  harness.begin()
  const tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()

  const backdrop = findNode(tree, (node) => node.props?.className === 'dsh-channel-backdrop')
  assert.ok(backdrop)
  assert.equal(backdrop.props.onKeyDown, undefined)
  assert.equal(document.listeners.get('keydown')?.size, 1)

  document.dispatch('keydown', { key: 'Escape', stopPropagation() {} })
  await flush()
  assert.equal(calls.filter((call) => call.url === '/dsh-tools/channel/cancel').length, 1)

  harness.unmount()
  assert.equal(document.listeners.get('keydown')?.size || 0, 0)

  const finishedDoc = fakeDocument()
  let dismissed = 0
  const finishedHarness = createReactHarness()
  const finishedModule = moduleOf(loadBundle({
    navigator: { language: 'en-US' },
    document: finishedDoc,
    fetch: async () => jsonResponse(200, {}),
  }), finishedHarness.react)
  finishedHarness.begin()
  finishedModule.__channelTest.ChannelCard({
    request: { ...queuedRequest(), status: 'cancelled' },
    onDismiss: () => { dismissed++ },
  })
  finishedHarness.commit()
  finishedDoc.dispatch('keydown', { key: 'Escape', stopPropagation() {} })
  assert.equal(dismissed, 1)
  finishedHarness.unmount()
})

test('表单和字段错误展示本地化通用错误且带 alert 语义', async () => {
  const harness = createReactHarness()
  const module = moduleOf(loadBundle({
    navigator: { language: 'en-US' },
    fetch: async () => jsonResponse(400, { ok: false, error: '密码 必填' }),
  }), harness.react)
  const request = queuedRequest({ fields: [], output: [{ kind: 'text', text: 'ready' }] })
  harness.begin()
  let tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  const primary = findNode(
    tree, (node) => node.type === 'button' && String(node.props.className).includes('dsh-channel-button-primary'),
  )
  assert.ok(primary)
  primary.props.onClick()
  await flush()
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  const formAlert = findNode(tree, (node) => node.props?.role === 'alert')
  assert.ok(formAlert, 'form error should have role alert')
  const formErrorText = texts(formAlert).join(' ')
  assert.ok(formErrorText.includes('Request failed (HTTP 400)'), formErrorText)
  assert.ok(!/[\u4e00-\u9fff]/.test(formErrorText), formErrorText)
  harness.unmount()

  const fieldHarness = createReactHarness()
  const fieldModule = moduleOf(loadBundle({ navigator: { language: 'en-US' } }), fieldHarness.react)
  const fieldRequest = queuedRequest({
    fields: [{ name: 'host', type: 'text', label: 'Host', required: true }],
    output: [],
  })
  fieldHarness.begin()
  let fieldTree = fieldModule.__channelTest.ChannelCard({ request: fieldRequest, onDismiss: () => {} })
  fieldHarness.commit()
  const form = findNode(fieldTree, (node) => node.type === 'form')
  assert.ok(form)
  form.props.onSubmit({ preventDefault() {} })
  fieldHarness.begin()
  fieldTree = fieldModule.__channelTest.ChannelCard({ request: fieldRequest, onDismiss: () => {} })
  fieldHarness.commit()
  const fieldAlert = findNode(fieldTree, (node) => node.props?.role === 'alert')
  assert.ok(fieldAlert, 'field error should have role alert')
  assert.ok(texts(fieldAlert).join(' ').includes('Required'))
  fieldHarness.unmount()
})

test('复制令牌显示本地化成功与失败反馈', async () => {
  const run = async ({ navigator, document }) => {
    const harness = createReactHarness()
    const module = moduleOf(loadBundle({ navigator, document }), harness.react)
    const request = queuedRequest({
      fields: [],
      output: [{ kind: 'token', value: 'tok', hideByDefault: false }],
    })
    harness.begin()
    let tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
    harness.commit()
    const copyLabel = navigator.language.startsWith('zh') ? '复制' : 'Copy'
    const copy = findNode(
      tree, (node) => node.type === 'button' && texts(node).join('').includes(copyLabel),
    )
    assert.ok(copy, `copy button missing: ${JSON.stringify(texts(tree))}`)
    copy.props.onClick()
    await flush()
    harness.begin()
    tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
    harness.commit()
    harness.unmount()
    return texts(tree)
  }

  const successWords = await run({
    navigator: { language: 'en-US', clipboard: { writeText: async () => {} } },
    document: copyDocument(),
  })
  assert.ok(successWords.some((word) => word.includes('Copied')), JSON.stringify(successWords))
  assert.ok(!successWords.some((word) => /[\u4e00-\u9fff]/.test(word)), JSON.stringify(successWords))

  const failedWords = await run({
    navigator: { language: 'en-US', clipboard: { writeText: async () => { throw new Error('no') } } },
    document: copyDocument({ execResult: false }),
  })
  assert.ok(failedWords.some((word) => word.includes('Copy failed')), JSON.stringify(failedWords))
  assert.ok(!failedWords.some((word) => /[\u4e00-\u9fff]/.test(word)), JSON.stringify(failedWords))

  const zhFailedWords = await run({
    navigator: { language: 'zh-CN' },
    document: copyDocument({ execResult: false }),
  })
  assert.ok(zhFailedWords.some((word) => word.includes('复制失败')), JSON.stringify(zhFailedWords))
})

test('页面隐藏时轮询跳过网络请求并安排下一次轮询', async () => {
  const document = fakeDocument({ visibilityState: 'hidden', hidden: true })
  let fetched = 0
  const scheduled = []
  const cleared = []
  const harness = createReactHarness()
  const module = moduleOf(loadBundle({
    navigator: { language: 'en-US' },
    document,
    fetch: async () => {
      fetched++
      return jsonResponse(200, { requests: [], config: { autoOpen: true, defaultTimeoutMs: 120000, maxTimeoutMs: 600000 } })
    },
    setTimeout: (fn, ms) => {
      scheduled.push({ fn, ms })
      return scheduled.length
    },
    clearTimeout: (id) => { cleared.push(id) },
  }), harness.react)
  harness.begin()
  module.__channelTest.ChannelOverlay()
  harness.commit()
  await flush()
  assert.equal(fetched, 0)
  assert.equal(scheduled.length, 1)
  assert.equal(scheduled[0].ms, 900)
  harness.unmount()
  assert.deepEqual(cleared, [1])
})

test('channelCacheOption 校验范围并构造缓存答案体', () => {
  const module = moduleOf(loadBundle({ navigator: { language: 'en-US' } }), statelessReact())
  const { channelCacheOption, channelAnswerBody } = module.__channelTest
  assert.deepEqual(plain(channelCacheOption(false, '0', '0')), { error: '', cache: null })
  assert.deepEqual(plain(channelCacheOption(true, '15', '50')), { error: '', cache: { ttlMinutes: 15, maxUses: 50 } })
  assert.match(channelCacheOption(true, '0', '50').error, /1/)
  assert.match(channelCacheOption(true, '1441', '50').error, /1440/)
  assert.match(channelCacheOption(true, '15', '201').error, /200/)
  assert.match(channelCacheOption(true, '1.5', '50').error, /integer/)
  const fields = [{ name: 'host', type: 'text', required: true }]
  assert.deepEqual(
    plain(channelAnswerBody('r1', fields, { host: 'db' }, { ttlMinutes: 15, maxUses: 50 })),
    { id: 'r1', values: { host: 'db' }, cache: { ttlMinutes: 15, maxUses: 50 } },
  )
  assert.deepEqual(
    plain(channelAnswerBody('r1', fields, { host: 'db' }, null, {
      allowOnce: true, authorize: { ttlMinutes: 15, maxUses: 50 },
    })),
    { id: 'r1', values: { host: 'db' }, allowOnce: true, authorize: { ttlMinutes: 15, maxUses: 50 } },
  )
  assert.equal('cache' in channelAnswerBody('r1', [], {}, null), false)
})

test('缓存授权只对已验证且有字段的请求显示', () => {
  const harness = createReactHarness()
  const module = moduleOf(loadBundle({ navigator: { language: 'en-US' } }), harness.react)
  const verified = queuedRequest({
    description: 'Deploy host',
    fields: [{ name: 'host', type: 'text', label: 'Host', required: true }],
    output: [],
    caller: { pid: 1, ppid: 2, user: 'u', exe: '/bin/tool', verified: true },
  })
  harness.begin()
  let tree = module.__channelTest.ChannelCard({ request: verified, onDismiss: () => {} })
  harness.commit()
  const initialWords = texts(tree)
  assert.ok(initialWords.some((value) => value.includes('Reuse this input (including sensitive fields)')))
  assert.ok(!initialWords.some((value) => value.includes('Reuse window')))
  const checkbox = findNode(tree, (node) => node.type === 'input' && node.props.type === 'checkbox')
  assert.ok(checkbox)
  checkbox.props.onChange({ target: { checked: true } })
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request: verified, onDismiss: () => {} })
  harness.commit()
  const words = texts(tree)
  for (const expected of [
    'Reuse this input (including sensitive fields)',
    'Reuse window (minutes, 1–1440)',
    'Max reuses (1–200)',
  ]) {
    assert.ok(words.some((value) => value.includes(expected)), `missing cache label ${expected}: ${JSON.stringify(words)}`)
  }
  assert.ok(findNode(tree, (node) => node.type === 'input' && node.props.type === 'number' && node.props.value === '15'))
  assert.ok(findNode(tree, (node) => node.type === 'input' && node.props.type === 'number' && node.props.value === '50'))
  assert.ok(!words.some((value) => /[\u4e00-\u9fff]/.test(value)), JSON.stringify(words))
  harness.unmount()

  const stateless = moduleOf(loadBundle({ navigator: { language: 'en-US' } }), statelessReact())
  const unverified = { ...verified, caller: { ...verified.caller, verified: false } }
  const unverifiedTree = stateless.__channelTest.ChannelCard({ request: unverified, onDismiss: () => {} })
  const unverifiedWords = texts(unverifiedTree)
  assert.ok(!unverifiedWords.some((value) => value.includes('Reuse this input')))
  assert.ok(!findNode(unverifiedTree, (node) => node.type === 'input' && node.props.type === 'checkbox'))

  const noFields = { ...verified, fields: [] }
  const noFieldTree = stateless.__channelTest.ChannelCard({ request: noFields, onDismiss: () => {} })
  const noFieldWords = texts(noFieldTree)
  assert.ok(!noFieldWords.some((value) => value.includes('Reuse this input')))
  assert.ok(!findNode(noFieldTree, (node) => node.type === 'input' && node.props.type === 'checkbox'))
})

test('勾选缓存并提交时 /answer 携带 cache 选项', async () => {
  const calls = []
  const harness = createReactHarness()
  const module = moduleOf(loadBundle({
    navigator: { language: 'en-US' },
    fetch: async (url, init = {}) => {
      calls.push({ url, init })
      return jsonResponse(200, { ok: true })
    },
  }), harness.react)
  const request = queuedRequest({
    description: 'Deploy host',
    output: [],
    fields: [{ name: 'host', type: 'text', label: 'Host', required: true }],
    caller: { pid: 1, ppid: 2, user: 'u', exe: '/bin/tool', verified: true },
  })
  harness.begin()
  let tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  findNode(tree, (node) => node.type === 'input' && node.props.name === 'host').props.onChange({ target: { value: 'db' } })
  findNode(tree, (node) => node.type === 'input' && node.props.type === 'checkbox').props.onChange({ target: { checked: true } })
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  findNode(tree, (node) => node.type === 'form').props.onSubmit({ preventDefault() {} })
  await flush()
  const answer = calls.find((call) => call.url === '/dsh-tools/channel/answer')
  assert.ok(answer)
  const body = JSON.parse(answer.init.body)
  assert.deepEqual(body, { id: 'r1', values: { host: 'db' }, cache: { ttlMinutes: 15, maxUses: 50 } })
  harness.unmount()
})

test('未授权请求必须允许本次或临时授权才能提交', async () => {
  const calls = []
  const harness = createReactHarness()
  const module = moduleOf(loadBundle({
    navigator: { language: 'en-US' },
    fetch: async (url, init = {}) => {
      calls.push({ url, init })
      return jsonResponse(200, { ok: true })
    },
  }), harness.react)
  const request = queuedRequest({
    authorization: 'none', output: [],
    fields: [{ name: 'host', type: 'text', label: 'Host', required: true }],
    caller: { pid: 1, ppid: 2, user: 'u', exe: '/bin/tool', verified: true },
  })
  harness.begin()
  let tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  assert.ok(
    texts(tree).some((word) => word.includes('Allow this request or grant a temporary authorization')),
    `verified card must offer both choices: ${JSON.stringify(texts(tree))}`,
  )
  let submit = findNode(tree, (node) => node.type === 'button' && node.props.type === 'submit')
  assert.equal(submit.props.disabled, true)
  assert.ok(findNode(tree, (node) => node.type === 'input' && node.props.name === 'channel-allow-once'))
  assert.ok(findNode(tree, (node) => node.type === 'input' && node.props.name === 'channel-temp-authorize'))
  assert.ok(findNode(tree, (node) => node.type === 'input' && node.props.name === 'channel-cache'))
  findNode(tree, (node) => node.type === 'input' && node.props.name === 'channel-allow-once')
    .props.onChange({ target: { checked: true } })
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  findNode(tree, (node) => node.type === 'input' && node.props.name === 'host')
    .props.onChange({ target: { value: 'db' } })
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  submit = findNode(tree, (node) => node.type === 'button' && node.props.type === 'submit')
  assert.equal(submit.props.disabled, false)
  findNode(tree, (node) => node.type === 'form').props.onSubmit({ preventDefault() {} })
  await flush()
  const answer = calls.find((call) => call.url === '/dsh-tools/channel/answer')
  assert.deepEqual(JSON.parse(answer.init.body), { id: 'r1', values: { host: 'db' }, allowOnce: true })
  harness.unmount()
})

test('临时授权和缓存共用一组参数并分别发送', async () => {
  const calls = []
  const harness = createReactHarness()
  const module = moduleOf(loadBundle({
    navigator: { language: 'en-US' },
    fetch: async (url, init = {}) => {
      calls.push({ url, init })
      return jsonResponse(200, { ok: true })
    },
  }), harness.react)
  const request = queuedRequest({
    authorization: 'none', output: [],
    fields: [{ name: 'host', type: 'text', label: 'Host', required: true }],
    caller: { pid: 1, ppid: 2, user: 'u', exe: '/bin/tool', verified: true },
  })
  harness.begin()
  let tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  findNode(tree, (node) => node.props.name === 'channel-temp-authorize')
    .props.onChange({ target: { checked: true } })
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  findNode(tree, (node) => node.props.name === 'channel-cache')
    .props.onChange({ target: { checked: true } })
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  const words = texts(tree)
  assert.equal(words.filter((word) => word.includes('Reuse window')).length, 1)
  findNode(tree, (node) => node.type === 'input' && node.props.name === 'host')
    .props.onChange({ target: { value: 'db' } })
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  findNode(tree, (node) => node.type === 'form').props.onSubmit({ preventDefault() {} })
  await flush()
  const body = JSON.parse(calls.find((call) => call.url === '/dsh-tools/channel/answer').init.body)
  assert.deepEqual(body, {
    id: 'r1', values: { host: 'db' },
    authorize: { ttlMinutes: 15, maxUses: 50 },
    cache: { ttlMinutes: 15, maxUses: 50 },
  })
  harness.unmount()
})

test('只勾缓存时未授权请求仍需允许本次', async () => {
  const calls = []
  const harness = createReactHarness()
  const module = moduleOf(loadBundle({
    navigator: { language: 'en-US' },
    fetch: async (url, init = {}) => { calls.push({ url, init }); return jsonResponse(200, { ok: true }) },
  }), harness.react)
  const request = queuedRequest({
    authorization: 'none', output: [],
    fields: [{ name: 'host', type: 'text', label: 'Host', required: true }],
    caller: { pid: 1, ppid: 2, user: 'u', exe: '/bin/tool', verified: true },
  })
  harness.begin()
  let tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  findNode(tree, (node) => node.props.name === 'channel-cache')
    .props.onChange({ target: { checked: true } })
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  assert.equal(findNode(tree, (node) => node.type === 'button' && node.props.type === 'submit').props.disabled, true)
  findNode(tree, (node) => node.props.name === 'channel-allow-once')
    .props.onChange({ target: { checked: true } })
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  findNode(tree, (node) => node.type === 'input' && node.props.name === 'host')
    .props.onChange({ target: { value: 'db' } })
  harness.begin()
  tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  harness.commit()
  findNode(tree, (node) => node.type === 'form').props.onSubmit({ preventDefault() {} })
  await flush()
  const body = JSON.parse(calls.find((call) => call.url === '/dsh-tools/channel/answer').init.body)
  assert.equal(body.allowOnce, true)
  assert.deepEqual(body.cache, { ttlMinutes: 15, maxUses: 50 })
  assert.equal('authorize' in body, false)
  harness.unmount()
})

test('未验证的未授权请求不显示临时授权和缓存选项', () => {
  const module = moduleOf(loadBundle({ navigator: { language: 'en-US' } }), statelessReact())
  const request = queuedRequest({
    authorization: 'none', output: [],
    caller: { pid: 1, ppid: 2, user: '', exe: '', verified: false },
  })
  const tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
  assert.ok(findNode(tree, (node) => node.props.name === 'channel-allow-once'))
  assert.equal(findNode(tree, (node) => node.props.name === 'channel-temp-authorize'), null)
  assert.equal(findNode(tree, (node) => node.props.name === 'channel-cache'), null)
})

test('未验证的未授权卡片只提示允许本次且不出现临时授权文案', () => {
  const cases = [
    {
      language: 'zh',
      expected: '此调用方不在白名单中且未验证，只能选择“允许本次”。',
      forbidden: '临时授权',
    },
    {
      language: 'en',
      expected: "This caller is not whitelisted and is unverified; only 'Allow this request once' is available.",
      forbidden: 'temporary authorization',
    },
  ]
  for (const { language, expected, forbidden } of cases) {
    const module = moduleOf(
      loadBundle(language === 'en' ? { navigator: { language: 'en-US' } } : {}),
      statelessReact(),
    )
    const request = queuedRequest({
      authorization: 'none', output: [],
      caller: { pid: 1, ppid: 2, user: '', exe: '', verified: false },
    })
    const tree = module.__channelTest.ChannelCard({ request, onDismiss: () => {} })
    const words = texts(tree)
    assert.ok(words.includes(expected), `missing ${language} unverified hint: ${JSON.stringify(words)}`)
    assert.ok(
      !words.some((word) => word.toLowerCase().includes(forbidden)),
      `${language} unverified card must not offer temporary authorization: ${JSON.stringify(words)}`,
    )
    assert.equal(findNode(tree, (node) => node.props.name === 'channel-temp-authorize'), null)
  }
})
