import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

/** Load the browser bundle the host loads, without a DOM or a real react. */
function loadBundle(globals = {}) {
  const code = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let entry = null
  const window = { __ModuleLoader__: { load: (value) => { entry = value } } }
  vm.runInNewContext(code, { window, ...globals })
  assert.ok(entry, 'the bundle must register itself with __ModuleLoader__')
  return entry
}

function fakeReact({ firstState = true } = {}) {
  const states = []
  return {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => {
      const index = states.length
      states.push(initial)
      // Entry's first hook is its `open` flag; only that one is forced.
      return [index === 0 && firstState ? true : initial, () => {}]
    },
  }
}

/** Render through the slots registry and expand function components. */
function mountBundle(bundle, options = {}) {
  const react = fakeReact(options)
  const module = bundle.factory((name) => {
    assert.equal(name, 'react')
    return react
  })
  const registrations = []
  module.apply({
    slots: {
      register: (options2, render) => { registrations.push({ ...options2, render }); return () => {} },
      inject: (name, mount) => { mount(); return () => {} },
    },
  })
  return registrations
}

function renderEntry(bundle) {
  const sidebar = mountBundle(bundle).find((entry) => entry.name === 'sidebar.footer.action')
  assert.ok(sidebar, 'apply must mount a sidebar entry')
  return expand(sidebar.render())
}

function expand(node) {
  if (node === null || node === undefined || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(expand)
  if (typeof node.type === 'function') return expand(node.type({ ...node.props }))
  return { type: node.type, props: node.props, children: (node.children ?? []).map(expand) }
}

function find(node, predicate) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = find(item, predicate)
      if (hit) return hit
    }
    return null
  }
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const hit = find(child, predicate)
    if (hit) return hit
  }
  return null
}

function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  for (const child of node.children ?? []) findAll(child, predicate, out)
  return out
}

function groupWithTitle(tree, title) {
  return findAll(tree, (node) => node.type === 'section'
    && String(node.props?.className ?? '').includes('dsh-settings-group'))
    .find((group) => findAll(group, (node) => node.type === 'h2')
      .some((heading) => texts(heading).includes(title)))
}

function cardWithTitle(tree, title) {
  return findAll(tree, (node) => String(node.props?.className ?? '').includes('dsh-settings-card'))
    .find((card) => findAll(card, (node) => node.type === 'h3')
      .some((heading) => texts(heading).includes(title)))
}

function indexOfNode(root, predicate) {
  let index = 0
  let found = -1
  const walk = (node) => {
    if (found !== -1 || node === null || node === undefined) return
    if (typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (node.type === 'style') return
    if (predicate(node)) {
      found = index
      return
    }
    index += 1
    for (const child of node.children ?? []) walk(child)
  }
  walk(root)
  return found
}

function texts(node, out = []) {
  if (node === null || node === undefined) return out
  if (typeof node === 'string') {
    out.push(node)
    return out
  }
  if (typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) texts(item, out)
    return out
  }
  for (const child of node.children ?? []) texts(child, out)
  return out
}

function panelOf(tree) {
  return find(tree, (node) => node?.props?.style?.position === 'fixed')
}

test('the panel sets its own readable colors instead of inheriting the host theme', () => {
  const panel = panelOf(renderEntry(loadBundle()))
  assert.ok(panel, 'the opened panel must render')
  const style = panel.props.style
  assert.notEqual(style.color, 'inherit')
  assert.equal(typeof style.color, 'string')
  assert.equal(typeof style.background, 'string')
  assert.notEqual(style.color.trim().toLowerCase(), style.background.trim().toLowerCase())
})

test('the sidebar trigger keeps the host text color so the arrow stays visible', () => {
  const tree = renderEntry(loadBundle())
  const trigger = find(tree, (node) => (
    node?.type === 'button' && node?.props?.['aria-label'] === '切换外壳'
  ))
  assert.ok(trigger, 'the sidebar trigger must render')
  assert.equal(trigger.props.style.color, 'inherit')
})

test('the bundle registers a row config page for its own row', () => {
  const row = mountBundle(loadBundle()).find((entry) => entry.name === 'plugins.row.config')
  assert.ok(row, 'must register into plugins.row.config')
  assert.equal(row.key, 'dsh-shell-tools#dsh-shell-tools')
})

test('the row config page renders the three channels and the webhook fields', () => {
  const bundle = loadBundle({
    fetch: async () => ({
      ok: true,
      json: async () => ({ report: { clipboard: true, dialog: true, webhook: false }, webhook: { url: '', template: '{}' } }),
    }),
  })
  const row = mountBundle(bundle, { firstState: false })
    .find((entry) => entry.name === 'plugins.row.config')
  const tree = expand(row.render({ view: 'page' }))
  const words = texts(tree)
  for (const expected of ['打开本地浏览器', '复制到剪贴板', '弹窗', '发送到网络', 'API 地址', 'JSON 模板', '保存', '发送测试', '创建桌面快捷方式']) {
    assert.ok(words.some((word) => word.includes(expected)), `missing ${expected}: ${JSON.stringify(words)}`)
  }
  assert.ok(words.some((word) => word.includes('{url}')), 'placeholder help missing')
  assert.ok(words.some((word) => word.includes('{IP_addresses}')), 'IP address placeholder help missing')
  assert.ok(words.some((word) => word.includes('监听的网卡地址')), 'IP address placeholder label missing')
})

test('the row config page answers the summary view with a label', () => {
  const row = mountBundle(loadBundle(), { firstState: false })
    .find((entry) => entry.name === 'plugins.row.config')
  assert.equal(row.render({ view: 'summary' }), '外壳切换')
})

test('the page buttons inherit the host text color', () => {
  const bundle = loadBundle({
    fetch: async () => ({ ok: true, json: async () => ({ report: {}, webhook: {}, network: {} }) }),
  })
  const row = mountBundle(bundle, { firstState: false })
    .find((entry) => entry.name === 'plugins.row.config')
  const tree = expand(row.render({ view: 'page' }))
  for (const label of ['保存切换设置', '发送测试', '保存通道设置']) {
    const button = find(tree, (node) => node.type === 'button' && texts(node).includes(label))
    assert.ok(button, `missing button ${label}`)
    assert.equal(button.props.style.color, 'inherit', `${label} must inherit the page text color`)
  }
})

test('the page explains the network settings and offers the local interfaces', () => {
  const bundle = loadBundle({
    fetch: async (url) => ({
      ok: true,
      json: async () => (String(url).includes('interfaces')
        ? { interfaces: [{ name: '以太网', address: '192.168.0.106' }] }
        : { report: {}, webhook: {}, network: {} }),
    }),
  })
  const row = mountBundle(bundle, { firstState: false })
    .find((entry) => entry.name === 'plugins.row.config')
  const words = texts(expand(row.render({ view: 'page' })))
  for (const expected of ['本机网卡', '只绑定回环', '手动添加地址']) {
    assert.ok(words.some((word) => word.includes(expected)), `missing ${expected}: ${JSON.stringify(words)}`)
  }
  assert.ok(words.some((word) => word.includes('127.0.0.1')), 'loopback explanation missing')
})

test('the page cannot be saved before the real config has been read', () => {
  const bundle = loadBundle({
    fetch: async () => ({ ok: true, json: async () => ({ report: {}, webhook: {}, network: {} }) }),
  })
  const row = mountBundle(bundle, { firstState: false })
    .find((entry) => entry.name === 'plugins.row.config')
  const tree = expand(row.render({ view: 'page' }))
  const save = find(tree, (node) => node.type === 'button' && texts(node).includes('保存切换设置'))
  assert.equal(save.props.disabled, true)
})

test('the settings page uses three top-level groups in order', () => {
  const bundle = loadBundle({
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  })
  const row = mountBundle(bundle, { firstState: false })
    .find((entry) => entry.name === 'plugins.row.config')
  const tree = expand(row.render({ view: 'page' }))
  const groups = findAll(tree, (node) => node.type === 'section'
    && String(node.props?.className ?? '').includes('dsh-settings-group'))
  const titles = groups.map((group) => texts(find(group, (node) => node.type === 'h2')).join(''))
  assert.deepEqual(titles, ['外壳切换', '安全交互通道', '启动器'])
})

test('each settings group owns its save action and the channel save precedes runtime records', () => {
  const bundle = loadBundle({
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  })
  const row = mountBundle(bundle, { firstState: false })
    .find((entry) => entry.name === 'plugins.row.config')
  const tree = expand(row.render({ view: 'page' }))
  const switchGroup = groupWithTitle(tree, '外壳切换')
  const channelGroup = groupWithTitle(tree, '安全交互通道')
  assert.ok(switchGroup, 'switch group must render')
  assert.ok(channelGroup, 'channel group must render')
  assert.ok(find(switchGroup, (node) => node.type === 'button' && texts(node).includes('保存切换设置')))
  assert.ok(!find(switchGroup, (node) => node.type === 'button' && texts(node).includes('保存通道设置')))
  assert.ok(find(channelGroup, (node) => node.type === 'button' && texts(node).includes('保存通道设置')))
  assert.ok(!find(channelGroup, (node) => node.type === 'button' && texts(node).includes('保存切换设置')))

  const saveIndex = indexOfNode(channelGroup, (node) => node.type === 'button' && texts(node).includes('保存通道设置'))
  const usageIndex = indexOfNode(channelGroup, (node) => node.type === 'summary' && texts(node).includes('调用方式'))
  const recentIndex = indexOfNode(channelGroup, (node) => node.type === 'h4' && texts(node).includes('最近请求'))
  const cacheIndex = indexOfNode(channelGroup, (node) => node.type === 'h4' && texts(node).includes('缓存答复'))
  for (const [name, index] of [['save', saveIndex], ['usage', usageIndex], ['recent', recentIndex], ['cache', cacheIndex]]) {
    assert.ok(index >= 0, `missing channel section: ${name}`)
  }
  assert.ok(saveIndex < usageIndex, 'channel save must precede its documentation')
  assert.ok(saveIndex < recentIndex, 'channel save must precede runtime records')
  assert.ok(recentIndex < cacheIndex, 'recent records must precede cached answers')
})

test('the webhook test action lives beside the webhook fields and follows its switch', () => {
  const bundle = loadBundle({
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  })
  const row = mountBundle(bundle, { firstState: false })
    .find((entry) => entry.name === 'plugins.row.config')
  const tree = expand(row.render({ view: 'page' }))
  const webhookCard = cardWithTitle(tree, '网络通知（Webhook）')
  assert.ok(webhookCard, 'webhook card must render')
  assert.ok(find(webhookCard, (node) => node.type === 'input'
    && node.props.placeholder === 'https://example.com/hook'))
  const testButton = find(webhookCard, (node) => node.type === 'button' && texts(node).includes('发送测试'))
  assert.ok(testButton, 'send test must live in the webhook card')
  assert.equal(testButton.props.disabled, true, 'send test must be disabled while the webhook is off')
  assert.equal(find(webhookCard, (node) => node.type === 'input'
    && node.props.placeholder === 'https://example.com/hook').props.disabled, true)
})

test('settings page styles use host theme tokens and card surfaces', () => {
  const bundle = loadBundle({
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  })
  const row = mountBundle(bundle, { firstState: false })
    .find((entry) => entry.name === 'plugins.row.config')
  const tree = expand(row.render({ view: 'page' }))
  const style = find(tree, (node) => node.type === 'style' && texts(node).join('').includes('dsh-shell-settings'))
  assert.ok(style, 'settings styles must render')
  const css = texts(style).join('')
  assert.match(css, /--dsw-alias-label-primary/)
  assert.match(css, /--dsw-alias-border-l2/)
  assert.match(css, /--dsw-alias-settings-card-fill/)
  assert.match(css, /\.dsh-settings-card/)
})

test('the whole settings page follows the active language', () => {
  const bundle = loadBundle({
    navigator: { language: 'en-US' },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  })
  const row = mountBundle(bundle, { firstState: false })
    .find((entry) => entry.name === 'plugins.row.config')
  const words = texts(expand(row.render({ view: 'page' })))
  const cjk = words.filter((word) => /[\u4e00-\u9fff]/.test(word))
  assert.deepEqual(cjk, [], `settings chrome must not stay Chinese in English: ${JSON.stringify(cjk)}`)
  assert.ok(words.some((word) => word.includes('Save switch settings')))
})

test('the panel offers both shells and a close action', () => {
  const words = texts(renderEntry(loadBundle()))
  assert.ok(words.includes('切换外壳'), `panel title missing: ${JSON.stringify(words)}`)
  assert.ok(words.includes('桌面客户端'), `client choice missing: ${JSON.stringify(words)}`)
  assert.ok(words.includes('浏览器 Web'), `web choice missing: ${JSON.stringify(words)}`)
  assert.ok(words.includes('关闭'), `close action missing: ${JSON.stringify(words)}`)
})
