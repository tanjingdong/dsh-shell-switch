import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

function loadBundle(globals = {}) {
  const code = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let entry = null
  const window = { __ModuleLoader__: { load: (value) => { entry = value } } }
  vm.runInNewContext(code, { window, ...globals })
  return entry
}
function fakeReact() {
  return {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => [initial, () => {}],
    useEffect: () => {},
  }
}
function expand(node) {
  if (node === null || node === undefined || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(expand)
  if (typeof node.type === 'function') return expand(node.type({ ...node.props }))
  return { type: node.type, props: node.props, children: (node.children ?? []).map(expand) }
}
function texts(node, out = []) {
  if (node === null || node === undefined) return out
  if (typeof node === 'string') { out.push(node); return out }
  if (Array.isArray(node)) { node.forEach((item) => texts(item, out)); return out }
  if (typeof node !== 'object') return out
  ;(node.children ?? []).forEach((child) => texts(child, out))
  return out
}

test('插件配置页包含安全交互通道设置分区', () => {
  const bundle = loadBundle({
    fetch: async (url) => ({
      ok: true,
      json: async () => {
        const href = String(url)
        if (href.includes('/channel/config')) {
          return { config: { whitelist: { enabled: true, entries: [] }, defaultTimeoutMs: 120000, autoOpen: true } }
        }
        if (href.includes('/channel/recent')) return { recent: [] }
        return { report: {}, webhook: {}, network: {} }
      },
    }),
  })
  const module = bundle.factory((name) => {
    assert.equal(name, 'react')
    return fakeReact()
  })
  const entries = []
  module.apply({
    slots: {
      register: (options, render) => { entries.push({ ...options, render }); return () => {} },
      inject: (name, mount) => { mount(); return () => {} },
    },
  })
  const row = entries.find((entry) => entry.name === 'plugins.row.config')
  const words = texts(expand(row.render({ view: 'page' })))
  for (const expected of ['安全交互通道', '白名单外的请求需要授权', '默认超时', '新请求自动弹出卡片', '最近请求', '调用方式', '保存通道设置']) {
    assert.ok(words.some((word) => word.includes(expected)), `missing ${expected}: ${JSON.stringify(words)}`)
  }
})

function statefulReact() {
  const states = []
  let cursor = 0
  return {
    reset: () => { cursor = 0 },
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => {
      const index = cursor++
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
      return [states[index], (next) => {
        states[index] = typeof next === 'function' ? next(states[index]) : next
      }]
    },
    useEffect: () => {},
    Fragment: 'Fragment',
  }
}

function mountPage(globals = {}) {
  const react = statefulReact()
  const module = loadBundle(globals).factory((name) => {
    assert.equal(name, 'react')
    return react
  })
  const entries = []
  module.apply({
    slots: {
      register: (options, render) => { entries.push({ ...options, render }); return () => {} },
      inject: (name, mount) => { mount(); return () => {} },
    },
  })
  const row = entries.find((entry) => entry.name === 'plugins.row.config')
  return {
    module,
    render: () => {
      react.reset()
      return expand(row.render({ view: 'page' }))
    },
  }
}

function sampleConfig(overrides = {}) {
  return {
    whitelist: { enabled: true, entries: [] },
    defaultTimeoutMs: 120000,
    maxTimeoutMs: 600000,
    maxPending: 8,
    autoOpen: true,
    audit: { enabled: true, maxEntries: 200, retentionDays: 7 },
    ...overrides,
  }
}

function createFetch({
  config, recent = [], calls = [], save,
  reportConfig = { report: {}, webhook: {}, network: {} },
  interfaces = [], interfacesError = '',
} = {}) {
  return async (url, init = {}) => {
    const href = String(url)
    calls.push({ url: href, method: init.method || 'GET', body: init.body })
    const reply = (payload, status = 200) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
    })
    if (href.includes('/channel/config')) {
      if (init.method === 'POST') {
        const body = JSON.parse(init.body)
        return save ? save(body, reply) : reply({ config: body })
      }
      return reply({ config })
    }
    if (href.includes('/channel/recent')) return reply({ recent })
    if (href.includes('/health')) return reply({ health: null })
    if (href.includes('/interfaces')) {
      if (interfacesError) throw new Error(interfacesError)
      return reply({ interfaces })
    }
    return reply(reportConfig)
  }
}

function findNode(node, predicate) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findNode(item, predicate)
      if (hit) return hit
    }
    return null
  }
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const hit = findNode(child, predicate)
    if (hit) return hit
  }
  return null
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

test('安全交互通道读取配置与最近请求并保存完整配置', async () => {
  const config = sampleConfig({
    whitelist: {
      enabled: true,
      entries: [{
        id: 'e1', name: '部署脚本', exe: '/usr/bin/deploy',
        argsContains: '--safe', enabled: true, note: '已有',
      }],
    },
  })
  const recent = [{
    id: 'r1', at: '2026-01-01T00:00:00.000Z', title: '发布', outcome: 'submitted',
    fieldNames: ['env'],
    caller: { user: 'alice', exe: '/usr/bin/deploy', commandLine: '/usr/bin/deploy --safe' },
  }]
  const calls = []
  const page = mountPage({ fetch: createFetch({ config, recent, calls }) })
  page.render()
  await flush()
  assert.ok(calls.some((call) => call.url === '/dsh-tools/channel/config' && call.method === 'GET'))
  assert.ok(calls.some((call) => call.url === '/dsh-tools/channel/recent' && call.method === 'GET'))
  const tree = page.render()
  const nameInput = findNode(tree, (node) => node.type === 'input' && node.props.value === '部署脚本')
  assert.ok(nameInput, 'existing whitelist entry must render')
  const words = texts(tree)
  for (const expected of ['发布', 'alice', '/usr/bin/deploy --safe', '字段：env', '白名单条目 1']) {
    assert.ok(words.some((word) => word.includes(expected)), `missing recent detail ${expected}: ${JSON.stringify(words)}`)
  }
  const save = findNode(tree, (node) => node.type === 'button' && texts(node).includes('保存通道设置'))
  assert.ok(save, 'save channel settings button must render')
  assert.equal(save.props.disabled, false)
  save.props.onClick()
  await flush()
  const saved = calls.find((call) => call.url === '/dsh-tools/channel/config' && call.method === 'POST')
  assert.ok(saved, 'save must POST channel config')
  assert.deepEqual(JSON.parse(saved.body), config)
  const afterSave = texts(page.render())
  assert.ok(afterSave.some((word) => word.includes('已保存')), `save notice missing: ${JSON.stringify(afterSave)}`)
})

test('最近请求显示被拦截记录并可一键加入白名单', async () => {
  const config = sampleConfig()
  const recent = [{
    id: 'r2', at: '2026-01-02T00:00:00.000Z', title: '部署', outcome: 'denied', blocked: true,
    fieldNames: ['env', 'token'],
    caller: { user: 'bob', exe: '/usr/bin/deploy', commandLine: '/usr/bin/deploy --prod' },
  }]
  const calls = []
  const page = mountPage({ fetch: createFetch({ config, recent, calls }) })
  page.render()
  await flush()
  const tree = page.render()
  const words = texts(tree)
  for (const expected of ['部署', '已拒绝', '（被拦截）', '字段：env, token', 'bob', '/usr/bin/deploy --prod']) {
    assert.ok(words.some((word) => word.includes(expected)), `missing ${expected}: ${JSON.stringify(words)}`)
  }
  const join = findNode(tree, (node) => node.type === 'button' && texts(node).includes('加入白名单'))
  assert.ok(join, 'blocked recent entry must offer add-to-whitelist')
  join.props.onClick()
  const treeAfterJoin = page.render()
  const values = []
  const collectValues = (node) => {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(collectValues); return }
    if (node.type === 'input' && node.props.value !== undefined) values.push(node.props.value)
    ;(node.children ?? []).forEach(collectValues)
  }
  collectValues(treeAfterJoin)
  for (const expected of ['部署', '/usr/bin/deploy', '/usr/bin/deploy --prod', '从最近请求添加']) {
    assert.ok(values.includes(expected), `missing whitelist value ${expected}: ${JSON.stringify(values)}`)
  }
  const save = findNode(treeAfterJoin, (node) => node.type === 'button' && texts(node).includes('保存通道设置'))
  save.props.onClick()
  await flush()
  const saved = calls.find((call) => call.url === '/dsh-tools/channel/config' && call.method === 'POST')
  assert.ok(saved, 'save must POST channel config')
  const body = JSON.parse(saved.body)
  assert.equal(body.whitelist.entries.length, 1)
  assert.equal(body.whitelist.entries[0].name, '部署')
  assert.equal(body.whitelist.entries[0].exe, '/usr/bin/deploy')
  assert.equal(body.whitelist.entries[0].argsContains, '/usr/bin/deploy --prod')
  assert.equal(body.whitelist.entries[0].enabled, true)
  assert.equal(body.whitelist.entries[0].note, '从最近请求添加')
  assert.ok(body.whitelist.entries[0].id)
  assert.equal(body.defaultTimeoutMs, 120000)
  assert.equal(body.maxTimeoutMs, 600000)
  assert.equal(body.maxPending, 8)
  assert.deepEqual(body.audit, { enabled: true, maxEntries: 200, retentionDays: 7 })
})

test('安全交互通道设置支持英文文案', () => {
  const config = sampleConfig()
  const page = mountPage({
    navigator: { language: 'en-US' },
    fetch: createFetch({ config, recent: [] }),
  })
  const tree = page.render()
  const words = texts(tree)
  for (const expected of [
    'Secure interaction channel', 'Require authorization for non-whitelisted requests',
    'Default timeout (ms)', 'Max pending requests', 'Auto-open card for new requests',
    'Recent requests', 'How to call', 'Save channel settings', 'Add to whitelist',
  ]) {
    assert.ok(words.some((word) => word.includes(expected)), `missing English settings label ${expected}: ${JSON.stringify(words)}`)
  }
  const settings = findNode(tree, (node) => node.type === 'section'
    && String(node.props?.className ?? '').includes('dsh-shell-settings-channel'))
  assert.ok(settings, 'settings section must render')
  const settingsWords = texts(settings)
  assert.ok(
    !settingsWords.some((word) => /[\u4e00-\u9fff]/.test(word)),
    `English settings must not contain Chinese: ${JSON.stringify(settingsWords)}`,
  )
})

test('白名单帮助文案说明卡片审批流程与关闭白名单后的授权范围', async () => {
  const cases = [
    {
      language: 'zh',
      expected: '白名单内的调用方请求会直接显示卡片，无需额外审批；不在白名单中的调用方请求也会显示卡片，提交前须勾选“允许本次”或“临时授权此调用方”。关闭白名单（即允许本机进程）后，任何调用方都无需勾选“允许本次”，但未验证的调用方仍不能使用临时授权或缓存。',
    },
    {
      language: 'en',
      expected: "Requests from whitelisted callers go straight to the card without extra approval. Requests from callers not in the whitelist also appear as cards; check 'Allow this request once' or 'Temporarily authorize this caller' before submitting. When the whitelist is disabled (which allows local processes), no caller needs 'Allow this request once', but unverified callers still cannot use temporary authorization or cache.",
    },
  ]
  for (const { language, expected } of cases) {
    const page = mountPage({
      ...(language === 'en' ? { navigator: { language: 'en-US' } } : {}),
      fetch: createFetch({ config: sampleConfig() }),
    })
    page.render()
    await flush()
    const tree = page.render()
    const words = texts(tree)
    assert.ok(words.includes(expected), `missing ${language} whitelist help: ${JSON.stringify(words)}`)
  }
})

test('通道设置保存失败时显示本地化通用错误而不回显服务端中文', async () => {
  const config = sampleConfig()
  const calls = []
  const page = mountPage({
    navigator: { language: 'en-US' },
    fetch: createFetch({
      config,
      recent: [],
      calls,
      save: (_body, reply) => reply({ errors: ['路径必须是绝对路径'] }, 400),
    }),
  })
  page.render()
  await flush()
  let tree = page.render()
  const save = findNode(
    tree, (node) => node.type === 'button' && texts(node).includes('Save channel settings'),
  )
  assert.ok(save)
  save.props.onClick()
  await flush()
  tree = page.render()
  const settings = findNode(tree, (node) => node.type === 'section'
    && String(node.props?.className ?? '').includes('dsh-shell-settings-channel'))
  assert.ok(settings)
  const settingsWords = texts(settings)
  assert.ok(settingsWords.some((word) => word.includes('Save failed (400)')), JSON.stringify(settingsWords))
  assert.ok(!settingsWords.some((word) => word.includes('路径')), JSON.stringify(settingsWords))
})

test('配置页在网络通知关闭时禁用接口字段与发送测试，开启后恢复', async () => {
  const base = {
    report: { browser: true, clipboard: true, dialog: true },
    webhook: { url: 'https://example.test/hook', template: '{}' },
    network: { addresses: [], loopbackOnly: false },
  }
  for (const enabled of [false, true]) {
    const page = mountPage({
      fetch: createFetch({
        config: sampleConfig(),
        reportConfig: { ...base, report: { ...base.report, webhook: enabled } },
      }),
    })
    page.render()
    await flush()
    const tree = page.render()
    const api = findNode(tree, (node) => node.type === 'input'
      && node.props.placeholder === 'https://example.com/hook')
    assert.ok(api, 'API input must render')
    assert.equal(api.props.disabled, !enabled)
    const test = findNode(tree, (node) => node.type === 'button' && texts(node).includes('发送测试'))
    assert.ok(test, 'send test must render')
    assert.equal(test.props.disabled, !enabled)
  }
})

test('发送测试只使用已保存的网络通知设置', async () => {
  const base = {
    report: { browser: true, clipboard: true, dialog: true, webhook: true },
    webhook: { url: 'https://example.test/hook', template: '{}' },
    network: { addresses: [], loopbackOnly: false },
  }
  const page = mountPage({ fetch: createFetch({ config: sampleConfig(), reportConfig: base }) })
  page.render()
  await flush()
  let tree = page.render()
  let test = findNode(tree, (node) => node.type === 'button' && texts(node).includes('发送测试'))
  assert.ok(test, 'send test must render')
  assert.equal(test.props.disabled, false)
  const api = findNode(tree, (node) => node.type === 'input'
    && node.props.placeholder === 'https://example.com/hook')
  api.props.onChange({ target: { value: 'https://changed.example.test/hook' } })
  tree = page.render()
  test = findNode(tree, (node) => node.type === 'button' && texts(node).includes('发送测试'))
  assert.equal(test.props.disabled, true, 'unsaved webhook edits must disable the test')
  assert.match(String(test.props.title ?? ''), /先保存/)
})

test('通道设置在保存前显示本地化校验错误且不提交非法配置', async () => {
  const config = sampleConfig({
    defaultTimeoutMs: 500,
    maxPending: 99,
    audit: { enabled: true, maxEntries: 0, retentionDays: 0 },
    whitelist: {
      enabled: true,
      entries: [{ id: 'e1', name: '', exe: 'relative/path', argsContains: '', enabled: true, note: '' }],
    },
  })
  const calls = []
  const page = mountPage({ fetch: createFetch({ config, calls }) })
  page.render()
  await flush()
  const tree = page.render()
  const save = findNode(tree, (node) => node.type === 'button' && texts(node).includes('保存通道设置'))
  assert.ok(save)
  await save.props.onClick()
  const words = texts(page.render())
  for (const expected of [
    '默认超时必须是', '最大待处理数必须是', '保留条数必须是', '保留天数必须是',
    '请填写名称', '必须是绝对路径',
  ]) {
    assert.ok(words.some((word) => word.includes(expected)), `missing validation ${expected}: ${JSON.stringify(words)}`)
  }
  assert.equal(
    calls.some((call) => call.url === '/dsh-tools/channel/config' && call.method === 'POST'),
    false,
    'invalid channel settings must not be posted',
  )
})

test('最近请求加载中显示加载文案而不是暂无记录', async () => {
  const page = mountPage({ fetch: createFetch({ config: sampleConfig(), recent: [] }) })
  const words = texts(page.render())
  assert.ok(words.some((word) => word.includes('正在读取记录')), JSON.stringify(words))
  assert.ok(!words.some((word) => word.includes('暂无记录')), 'loading must not look like an empty history')
  await flush()
})

test('手动添加地址保留输入中的换行，直到保存', async () => {
  const reportConfig = {
    report: { browser: true, clipboard: true, dialog: true, webhook: false },
    webhook: { url: '', template: '{}' },
    network: { addresses: ['10.0.0.2'], loopbackOnly: false },
  }
  const page = mountPage({ fetch: createFetch({ config: sampleConfig(), reportConfig }) })
  page.render()
  await flush()
  let tree = page.render()
  const manual = findNode(tree, (node) => node.type === 'textarea' && node.props.value === '10.0.0.2')
  assert.ok(manual, 'manual addresses textarea must render')
  manual.props.onChange({ target: { value: '10.0.0.2\n10.0.0.3\n' } })
  tree = page.render()
  const updated = findNode(tree, (node) => node.type === 'textarea'
    && String(node.props.value).includes('10.0.0.3'))
  assert.equal(updated.props.value, '10.0.0.2\n10.0.0.3\n')
})

test('网卡读取失败时显示错误而不是“没有检测到可用的 IPv4 网卡”', async () => {
  const page = mountPage({
    fetch: createFetch({ config: sampleConfig(), interfacesError: 'boom' }),
  })
  page.render()
  await flush()
  const words = texts(page.render())
  assert.ok(words.some((word) => word.includes('读取网卡失败')), JSON.stringify(words.filter((w) => w.includes('网卡'))))
  assert.ok(!words.some((word) => word.includes('没有检测到可用的 IPv4 网卡')), 'a failed read must not look like an empty list')
})

test('配置读取失败后可重试读取，重试成功前禁止保存', async () => {
  const config = sampleConfig()
  let attempts = 0
  const fetchImpl = async (url, init = {}) => {
    const href = String(url)
    const reply = (payload, status = 200) => ({
      ok: status >= 200 && status < 300, status, json: async () => payload,
    })
    if (href.includes('/channel/config')) {
      if ((init.method || 'GET') === 'POST') return reply({ config: JSON.parse(init.body) })
      attempts += 1
      return attempts === 1 ? reply({}, 500) : reply({ config })
    }
    if (href.includes('/channel/recent')) return reply({ recent: [] })
    if (href.includes('/channel/cache')) return reply({ entries: [] })
    if (href.includes('/health')) return reply({ health: null })
    if (href.includes('/interfaces')) return reply({ interfaces: [] })
    return reply({ report: {}, webhook: {}, network: {} })
  }
  const page = mountPage({ fetch: fetchImpl })
  page.render()
  await flush()
  let tree = page.render()
  assert.equal(attempts, 1)
  assert.ok(texts(tree).some((word) => word.includes('读取配置失败（500）')), JSON.stringify(texts(tree)))
  let save = findNode(tree, (node) => node.type === 'button' && texts(node).includes('保存通道设置'))
  assert.equal(save.props.disabled, true)
  const retry = findNode(tree, (node) => node.type === 'button' && texts(node).includes('重试读取'))
  assert.ok(retry)
  retry.props.onClick()
  page.render()
  await flush()
  tree = page.render()
  assert.equal(attempts, 2)
  assert.ok(!texts(tree).some((word) => word.includes('读取配置失败')))
  save = findNode(tree, (node) => node.type === 'button' && texts(node).includes('保存通道设置'))
  assert.equal(save.props.disabled, false)
})

test('配置读取失败后使用默认配置继续会保留已添加条目并可保存', async () => {
  const config = sampleConfig()
  const recent = [{
    id: 'r1', at: '2026-12-30T00:00:00.000Z', title: '部署', outcome: 'denied', blocked: true,
    fieldNames: ['env'],
    caller: { user: 'bob', exe: '/usr/bin/deploy', commandLine: '/usr/bin/deploy --prod' },
  }]
  let posted = null
  const fetchImpl = async (url, init = {}) => {
    const href = String(url)
    const reply = (payload, status = 200) => ({
      ok: status >= 200 && status < 300, status, json: async () => payload,
    })
    if (href.includes('/channel/config')) {
      if ((init.method || 'GET') === 'POST') {
        posted = JSON.parse(init.body)
        return reply({ config: posted })
      }
      return reply({}, 500)
    }
    if (href.includes('/channel/recent')) return reply({ recent })
    if (href.includes('/channel/cache')) return reply({ entries: [] })
    if (href.includes('/health')) return reply({ health: null })
    if (href.includes('/interfaces')) return reply({ interfaces: [] })
    return reply({ report: {}, webhook: {}, network: {} })
  }
  const page = mountPage({ fetch: fetchImpl })
  page.render()
  await flush()
  let tree = page.render()
  const join = findNode(tree, (node) => node.type === 'button' && texts(node).includes('加入白名单'))
  assert.ok(join)
  join.props.onClick()
  tree = page.render()
  let save = findNode(tree, (node) => node.type === 'button' && texts(node).includes('保存通道设置'))
  assert.equal(save.props.disabled, true)
  const fallback = findNode(tree, (node) => node.type === 'button' && texts(node).includes('使用默认配置继续'))
  assert.ok(fallback)
  fallback.props.onClick()
  tree = page.render()
  assert.ok(texts(tree).some((word) => word.includes('当前使用默认配置')))
  save = findNode(tree, (node) => node.type === 'button' && texts(node).includes('保存通道设置'))
  assert.equal(save.props.disabled, false)
  save.props.onClick()
  await flush()
  assert.ok(posted)
  assert.equal(posted.whitelist.entries.length, 1)
  assert.equal(posted.whitelist.entries[0].exe, '/usr/bin/deploy')
})
