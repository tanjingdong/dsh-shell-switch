import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  apply, createLauncherSpawner, createMount, mountRoutes, readActivity, resolveNodeBinary, shortcutSpec,
} from '../index.mjs'

test('readActivity counts running agents, jobs and waiting approvals', () => {
  const registry = {
    agents: { list: () => [{ status: 'running' }, { status: 'idle' }] },
    jobs: { list: () => [{}, {}] },
    inbox: { nextTurn: false, nextStep: true, approvals: [{ id: 1 }] },
  }
  const activity = readActivity({ get: (key) => registry[key] })
  assert.deepEqual(activity, { agents: 1, jobs: 2, inbox: true, approvals: 1 })
})

test('readActivity refuses to guess when the agent registry cannot be read', () => {
  assert.equal(readActivity({ get: () => null }), null)
  assert.equal(readActivity({}), null)
  assert.equal(readActivity({ get: () => { throw new Error('no registry') } }), null)
})

test('resolveNodeBinary prefers an explicit node, then the vendored one, then PATH', () => {
  assert.equal(
    resolveNodeBinary({ env: { USERPROFILE: 'C:\\u' }, exists: (file) => file.includes('vendor') }),
    'C:\\u\\.dsh\\plugins\\rea-bundle\\vendor\\node\\node.exe',
  )
  assert.equal(resolveNodeBinary({ env: {}, exists: () => false }), 'node')
  assert.equal(
    resolveNodeBinary({ env: { DSH_SWITCH_NODE: 'C:\\n\\node.exe' }, exists: (file) => file === 'C:\\n\\node.exe' }),
    'C:\\n\\node.exe',
  )
})

test('every route the client calls is mounted on the host web server', () => {
  const registered = []
  const host = {
    webServer: { register: (options) => { registered.push(options.path); return () => {} } },
    effect: (fn) => { fn(); return () => {} },
  }
  assert.equal(mountRoutes(host, { handle: () => ({ status: 200, body: '{}' }) }), true)
  for (const path of [
    '/dsh-switch/state',
    '/dsh-switch/handoff',
    '/dsh-switch/report-config',
    '/dsh-switch/interfaces',
    '/dsh-switch/report-test',
    '/dsh-switch/shortcut',
    '/dsh-switch/health',
  ]) {
    assert.ok(registered.includes(path), `missing route ${path}: ${JSON.stringify(registered)}`)
  }
})

test('the inject callback returns nothing so its routes survive', () => {
  const host = {
    webServer: { register: () => () => {} },
    effect: (fn) => { fn(); return () => {} },
  }
  // Cordis treats a callback's return value as a disposer; returning anything
  // here removes every route right after it is registered.
  assert.equal(createMount({ handle: () => ({}) })(host), undefined)
})

test('the desktop shortcut points at the menu wrapper that waits for a key', () => {
  const spec = shortcutSpec('F:\\repo')
  assert.equal(spec.target, 'F:\\repo\\dsh-switch-menu.cmd')
  assert.equal(spec.dir, 'F:\\repo')
})

test('mountRoutes reports when the host has no web server', () => {
  assert.equal(mountRoutes({}, { handle: () => ({}) }), false)
})

test('发送测试用示例网卡地址渲染 {IP_addresses}', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-plugin-report-'))
  const previousHome = process.env.DSH_HOME
  const previousFetch = globalThis.fetch
  const handlers = new Map()
  const requests = []
  process.env.DSH_HOME = home
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init })
    return { ok: true, status: 204 }
  }
  try {
    await fs.mkdir(path.join(home, 'launcher'), { recursive: true })
    await fs.writeFile(path.join(home, 'launcher', 'report-config.json'), JSON.stringify({
      report: { browser: false, clipboard: false, dialog: false, webhook: true },
      webhook: {
        url: 'http://example.test/hook',
        template: '{"ips":"{IP_addresses}","target":"{target}"}',
      },
    }))
    apply({
      webServer: {
        register: (options) => {
          handlers.set(options.path, options.handler)
          return () => {}
        },
      },
      effect: (fn) => { fn(); return () => {} },
    })
    const handler = handlers.get('/dsh-switch/report-test')
    assert.ok(handler, 'missing report-test route')
    const response = await new Promise((resolve) => {
      const req = new EventEmitter()
      req.method = 'POST'
      req.url = '/dsh-switch/report-test'
      req.headers = { host: '127.0.0.1:3080' }
      req.socket = { remoteAddress: '127.0.0.1' }
      const res = {
        statusCode: 0,
        setHeader: () => {},
        end: (body) => resolve({ status: res.statusCode, body }),
      }
      handler(req, res)
      req.emit('data', '{}')
      req.emit('end')
    })
    assert.equal(response.status, 200)
    assert.equal(JSON.parse(response.body).ok, true)
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, 'http://example.test/hook')
    assert.deepEqual(
      JSON.parse(requests[0].init.body),
      { ips: '192.168.0.2,10.0.0.2', target: 'web' },
    )
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    globalThis.fetch = previousFetch
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('the launcher spawner logs a spawn failure instead of losing it', () => {
  const child = new EventEmitter()
  child.pid = 7
  child.unref = () => {}
  const lines = []
  const spawnLauncher = createLauncherSpawner({
    spawnFn: () => child, nodeBinary: 'node', cwd: 'c', log: (line) => lines.push(line),
  })
  assert.equal(spawnLauncher('web'), 7)
  child.emit('error', new Error('ENOENT'))
  assert.match(lines[0], /ENOENT/)
})
