import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { validateRequestShape } from '../src/channel/schema.mjs'

function loadBundle(globals = {}) {
  const code = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let entry = null
  const window = { __ModuleLoader__: { load: (value) => { entry = value } } }
  vm.runInNewContext(code, { window, ...globals })
  assert.ok(entry, 'bundle must register itself')
  return entry
}

function fakeReact() {
  return {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => [initial, () => {}],
    useEffect: () => {},
    Fragment: 'Fragment',
  }
}

function moduleOf(bundle) {
  return bundle.factory((name) => {
    assert.equal(name, 'react')
    return fakeReact()
  })
}

function collectStrings(node, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const item of node) collectStrings(item, out)
    return out
  }
  if (typeof node === 'object') {
    if (node.type === 'style') return out
    for (const key of ['title', 'aria-label', 'placeholder', 'alt']) {
      if (typeof node.props?.[key] === 'string') out.push(node.props[key])
    }
    for (const child of node.children ?? []) collectStrings(child, out)
  }
  return out
}

function cardRequest() {
  return {
    id: 'r1',
    status: 'queued',
    title: '',
    description: 'Deploy host',
    fields: [
      { name: 'host', type: 'text', label: 'Host', required: true },
      { name: 'password', type: 'secret', label: 'Password' },
      { name: 'mode', type: 'select', label: 'Mode', options: [{ value: 'a', label: 'A' }] },
    ],
    output: [
      { kind: 'token', value: 'tok', hideByDefault: true },
      { kind: 'image', dataUrl: 'data:image/png;base64,AAAA', alt: '' },
    ],
    progress: { percent: 50 },
    host: '',
    caller: { pid: 1, ppid: 2, user: '', exe: '', verified: false, cwd: '/tmp', startedAt: 'now' },
    remainingMs: 5000,
  }
}

function cardStrings(module, request = cardRequest()) {
  assert.equal(typeof module.__channelTest.ChannelCard, 'function')
  return collectStrings(module.__channelTest.ChannelCard({ request, onDismiss: () => {} }))
}

test('client 注册 shell.overlay 安全交互入口', () => {
  const module = moduleOf(loadBundle())
  const entries = []
  module.apply({
    slots: {
      register: (options, render) => { entries.push({ ...options, render }); return () => {} },
      inject: (name, mount) => { mount(); return () => {} },
    },
  })
  assert.ok(entries.some((entry) => entry.name === 'shell.overlay' && entry.id === 'dsh-shell-tools-channel'))
})

test('字段初始值和前端校验函数', () => {
  const module = moduleOf(loadBundle())
  // The bundle runs in a vm context, so its plain objects carry that realm's
  // Object prototype; copy them into this realm before the strict deep compare.
  assert.deepEqual({ ...module.__channelTest.initialChannelValues({
    fields: [
      { name: 'host', type: 'text' },
      { name: 'port', type: 'number', default: 22 },
      { name: 'remember', type: 'boolean' },
    ],
  }) }, { host: '', port: '22', remember: false })
  assert.equal(module.__channelTest.channelFieldError({ type: 'secret', label: '密码', required: true }, ''), '必填')
  assert.equal(module.__channelTest.channelFieldError({ type: 'number', label: '端口', min: 1, max: 10 }, '20'), '不能大于 10')
  assert.equal(module.__channelTest.channelFieldError({ type: 'text', label: '主机', pattern: '^[a-z.]+$' }, 'BAD'), '格式不正确')
})

test('channelLang/channelT 按 navigator.language 选择中英文', () => {
  const en = moduleOf(loadBundle({ navigator: { language: 'en-US' } }))
  assert.equal(en.__channelTest.channelLang(), 'en')
  assert.equal(en.__channelTest.channelT('submit'), 'Submit')
  assert.equal(en.__channelTest.channelT('hide'), 'Hide')
  assert.equal(en.__channelTest.channelT('close'), 'Close')
  assert.equal(en.__channelTest.channelT('pillTitle'), 'Secure interaction request')
  assert.equal(en.__channelTest.channelT('pillText', { count: 2 }), 'Secure interaction request (2)')
  assert.equal(en.__channelTest.channelT('numberMax', { max: 10 }), 'Must be at most 10')
  assert.equal(en.__channelTest.channelFieldError({ type: 'secret', label: 'Password', required: true }, ''), 'Required')

  const zh = moduleOf(loadBundle({ navigator: { language: 'zh-CN' } }))
  assert.equal(zh.__channelTest.channelLang(), 'zh')
  assert.equal(zh.__channelTest.channelT('submit'), '提交')
  assert.equal(zh.__channelTest.channelT('hide'), '隐藏')
  assert.equal(zh.__channelTest.channelT('close'), '关闭')
  assert.equal(zh.__channelTest.channelT('pillTitle'), '安全交互请求')
  assert.equal(zh.__channelTest.channelT('pillText', { count: 2 }), '安全交互请求 (2)')
  assert.equal(zh.__channelTest.channelT('numberMax', { max: 10 }), '不能大于 10')
  assert.equal(zh.__channelTest.channelFieldError({ type: 'secret', label: '密码', required: true }, ''), '必填')

  const unsupported = moduleOf(loadBundle({ navigator: { language: 'fr-FR' } }))
  assert.equal(unsupported.__channelTest.channelLang(), 'en')

  const fallback = moduleOf(loadBundle())
  assert.equal(fallback.__channelTest.channelLang(), 'zh')
  assert.equal(fallback.__channelTest.channelT('submit'), '提交')
})

test('client registers its dictionaries with the host locale and prefers its translator', () => {
  const bundle = loadBundle({
    navigator: { language: 'en-US' },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  })
  const module = moduleOf(bundle)
  const registered = []
  const locale = {
    register: (ns, dicts) => { registered.push({ ns, dicts }); return () => {} },
    bind: (ns) => (key) => `host:${ns}:${key}`,
  }
  module.apply({
    slots: { register: () => () => {}, inject: (name, mount) => { mount(); return () => {} } },
    get: (name) => (name === 'locale' ? locale : undefined),
    effect: (fn) => { fn() },
  })
  assert.equal(registered.length, 1)
  assert.equal(registered[0].ns, 'dsh-shell-tools')
  assert.equal(typeof registered[0].dicts.zh.settingsTitle, 'string')
  assert.equal(typeof registered[0].dicts.en.settingsTitle, 'string')
  assert.equal(module.__channelTest.channelT('settingsTitle'), 'host:dsh-shell-tools:settingsTitle')
})

test('ChannelCard 在英文与中文环境下渲染对应文案', () => {
  const en = moduleOf(loadBundle({ navigator: { language: 'en-US' } }))
  const enStrings = cardStrings(en)
  for (const expected of [
    'Secure interaction request',
    'Submit',
    'Cancel',
    'Show',
    'Copy',
    'Progress · 50%',
    'This machine',
    'Unknown user',
    'unverified',
    '5s left',
    'Working directory: /tmp',
    'Started: now',
    '(leave empty)',
    'Image',
    'Provided by a caller process',
  ]) {
    assert.ok(enStrings.some((value) => value.includes(expected)), `missing English label ${expected}: ${JSON.stringify(enStrings)}`)
  }
  assert.ok(!enStrings.some((value) => /[\u4e00-\u9fff]/.test(value)), `English UI must not contain Chinese: ${JSON.stringify(enStrings)}`)

  const zh = moduleOf(loadBundle({ navigator: { language: 'zh-CN' } }))
  const zhStrings = cardStrings(zh)
  for (const expected of [
    '安全交互请求',
    '提交',
    '取消',
    '显示',
    '复制',
    '进度 · 50%',
    '本机',
    '未知用户',
    '未验证',
    '剩余 5 秒',
    '工作目录：/tmp',
    '启动于：now',
    '（不填写）',
    '图片',
    '以下内容由调用方提供',
  ]) {
    assert.ok(zhStrings.some((value) => value.includes(expected)), `missing Chinese label ${expected}: ${JSON.stringify(zhStrings)}`)
  }
})

test('省略按钮文案时卡片按语言本地化默认按钮并保留调用方提供的标签', () => {
  const queued = (validated) => ({
    ...validated.request, id: 'r1', status: 'queued', host: 'h', caller: {}, remainingMs: 5000,
  })
  const en = moduleOf(loadBundle({ navigator: { language: 'en-US' } }))
  const input = validateRequestShape({
    type: 'request', version: 1, title: 'Deploy', description: 'Deploy host', fields: [{ name: 'host', type: 'text', label: 'Host', required: true }],
  })
  assert.equal('submitLabel' in input.request, false)
  const inputStrings = cardStrings(en, queued(input))
  assert.ok(inputStrings.some((value) => value.includes('Submit')), JSON.stringify(inputStrings))
  assert.ok(inputStrings.some((value) => value.includes('Cancel')), JSON.stringify(inputStrings))
  assert.ok(!inputStrings.some((value) => /[\u4e00-\u9fff]/.test(value)), JSON.stringify(inputStrings))

  const outputOnly = validateRequestShape({
    type: 'request', version: 1, title: 'Export', description: 'Export output', fields: [], output: [{ kind: 'text', text: 'ready' }],
  })
  const outputStrings = cardStrings(en, queued(outputOnly))
  assert.ok(outputStrings.some((value) => value.includes('Close')), JSON.stringify(outputStrings))
  assert.ok(!outputStrings.some((value) => value.includes('Submit')), JSON.stringify(outputStrings))
  assert.ok(!outputStrings.some((value) => /[\u4e00-\u9fff]/.test(value)), JSON.stringify(outputStrings))

  const custom = validateRequestShape({
    type: 'request', version: 1, title: 'Deploy', description: 'Deploy host', fields: [{ name: 'host', type: 'text', label: 'Host', required: true }],
    submitLabel: 'Launch', cancelLabel: 'Abort',
  })
  const customStrings = cardStrings(en, queued(custom))
  assert.ok(customStrings.some((value) => value.includes('Launch')), JSON.stringify(customStrings))
  assert.ok(customStrings.some((value) => value.includes('Abort')), JSON.stringify(customStrings))

  const zh = moduleOf(loadBundle({ navigator: { language: 'zh-CN' } }))
  const zhOutput = cardStrings(zh, queued(validateRequestShape({
    type: 'request', version: 1, title: '导出', description: '导出', fields: [], output: [{ kind: 'text', text: '完成' }],
  })))
  assert.ok(zhOutput.some((value) => value.includes('关闭')), JSON.stringify(zhOutput))
})
