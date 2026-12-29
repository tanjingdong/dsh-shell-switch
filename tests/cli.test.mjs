import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { LauncherError } from '../src/errors.mjs'
import {
  dispatch, firstRunNotice, noopNotice, parseArgs, preferredPortFor, renderMenu,
  restartCurrent, runAutostart, runLauncherGenerate, runMenu, startTarget, statusJson,
  statusLine, stopCurrent, stopNotice, stopResultLine, stopStartLine, switchWithConsent,
} from '../src/cli.mjs'
import { normalizeReportConfig, readReportConfig } from '../src/report-config.mjs'

test('parseArgs defaults to menu and accepts --force and --now', () => {
  assert.deepEqual(parseArgs([]), { command: 'menu', action: null, force: false, now: false, json: false })
  assert.deepEqual(parseArgs(['web', '--force']), { command: 'web', action: null, force: true, now: false, json: false })
  assert.deepEqual(parseArgs(['client']), { command: 'client', action: null, force: false, now: false, json: false })
  assert.deepEqual(parseArgs(['stop', '--now']), { command: 'stop', action: null, force: false, now: true, json: false })
  assert.throws(() => parseArgs(['nope']), (e) => e.code === 'bad-args')
})

test('新命令与动作解析', () => {
  assert.deepEqual(parseArgs(['restart']), { command: 'restart', action: null, force: false, now: false, json: false })
  assert.deepEqual(parseArgs(['autostart', 'on']), { command: 'autostart', action: 'on', force: false, now: false, json: false })
  assert.deepEqual(parseArgs(['autostart', 'off']), { command: 'autostart', action: 'off', force: false, now: false, json: false })
  assert.deepEqual(parseArgs(['launcher', 'generate', '--json']), { command: 'launcher', action: 'generate', force: false, now: false, json: true })
  assert.throws(() => parseArgs(['autostart']), (e) => e.code === 'bad-args')
  assert.throws(() => parseArgs(['autostart', 'maybe']), (e) => e.code === 'bad-args')
  assert.throws(() => parseArgs(['launcher']), (e) => e.code === 'bad-args')
  assert.throws(() => parseArgs(['launcher', 'run']), (e) => e.code === 'bad-args')
})

test('stopNotice warns about unsaved work and offers the immediate mode', () => {
  assert.equal(stopNotice('web', false), null)
  assert.match(stopNotice('client', false), /未保存/)
  assert.match(stopNotice('client', false), /--now/)
  assert.match(stopNotice('client', true), /立即/)
})

test('renderMenu lists eight numbered choices', () => {
  const menu = renderMenu()
  const expected = [
    [1, /GUI/],
    [2, /WEB/],
    [3, /状态/],
    [4, /停止/],
    [5, /重启/],
    [6, /注册.*自启/],
    [7, /卸载.*自启/],
    [8, /退出/],
  ]
  for (const [index, pattern] of expected) {
    const line = menu.split('\n').find((item) => item.trim().startsWith(`${index})`))
    assert.ok(line, `菜单缺少第 ${index} 项`)
    assert.match(line, pattern)
  }
  assert.match(menu, /选择 \[1-8\]/)
  assert.doesNotMatch(menu, /9\)/)
})

test('status can be asked for machine-readable output', () => {
  assert.equal(parseArgs(['status', '--json']).json, true)
  assert.equal(parseArgs(['status']).json, false)
  assert.deepEqual(
    statusJson({ current: 'web', port: 3080, url: 'http://h/?token=t' }),
    { current: 'web', port: 3080, url: 'http://h/?token=t' },
  )
  assert.deepEqual(statusJson({}), { current: null, port: null, url: null })
})

test('stop announces itself before the wait, so the window is never blank', () => {
  assert.equal(stopStartLine(null), null)
  assert.match(stopStartLine('client'), /正在停止桌面客户端/)
  assert.match(stopStartLine('web'), /正在停止浏览器 Web/)
})

test('stop says what it ended, by name and pid', () => {
  assert.match(stopResultLine({ current: 'client', killed: [11, 10] }), /桌面客户端.*2 个进程.*11.*10/)
  assert.match(stopResultLine({ current: 'web', killed: [20] }), /浏览器 Web.*1 个进程.*20/)
  assert.equal(stopResultLine({ current: null, killed: [] }), '没有外壳在运行')
  assert.match(stopResultLine({ current: null, killed: [30] }), /relay.*30/)
  assert.match(stopResultLine({ current: 'web', killed: [] }), /已经不在了/)
})

test('a switch to the shell that is already running says so', () => {
  assert.equal(noopNotice(null), null)
  assert.match(noopNotice('client'), /桌面客户端/)
  assert.match(noopNotice('web'), /浏览器 Web/)
})

test('the web shell always prefers the stable 3080 port', () => {
  // Reusing the desktop host's random port changes the browser origin, which
  // drops the web app's storage and re-shows its first-run notice.
  assert.equal(preferredPortFor('web', { port: 14730 }), 3080)
  assert.equal(preferredPortFor('client', { port: 14730 }), 14730)
  assert.equal(preferredPortFor('client', null), 3080)
})

test('statusLine prints the pid and token url so they can be checked later', () => {
  assert.equal(
    statusLine({ current: 'web', pid: 222, port: 3080, url: 'http://127.0.0.1:3080/?token=a' }),
    '当前：web（PID 222）（端口 3080）\n地址：http://127.0.0.1:3080/?token=a',
  )
  assert.equal(
    statusLine({ current: 'web', port: 3080, url: 'http://127.0.0.1:3080/?token=a' }),
    '当前：web（端口 3080）\n地址：http://127.0.0.1:3080/?token=a',
  )
  assert.equal(statusLine({ current: null, port: null, url: null }), '当前：没有外壳在运行')
  // 停止后状态里可能残留旧 pid/端口/地址，但已没有外壳在运行，不应再显示。
  assert.equal(
    statusLine({ current: null, pid: 222, port: 3080, url: 'http://127.0.0.1:3080/?token=old' }),
    '当前：没有外壳在运行',
  )
})

test('the menu retries a busy switch with force only after confirmation', async () => {
  const calls = []
  const busy = () => Object.assign(new Error('当前有回合在运行'), { code: 'busy' })
  const switchToImpl = async (target, deps) => {
    calls.push({ target, force: deps.force })
    if (!deps.force) throw busy()
    return { switched: true, target }
  }
  const result = await switchWithConsent('web', { force: false }, {
    interactive: true,
    confirm: async () => true,
    switchToImpl,
  })
  assert.deepEqual(result, { switched: true, target: 'web' })
  assert.deepEqual(calls, [{ target: 'web', force: false }, { target: 'web', force: true }])
})

test('declining the busy confirmation leaves the current shell alone', async () => {
  const calls = []
  const switchToImpl = async (target, deps) => {
    calls.push(deps.force)
    throw Object.assign(new Error('当前有回合在运行'), { code: 'busy' })
  }
  await assert.rejects(
    switchWithConsent('web', { force: false }, { interactive: true, confirm: async () => false, switchToImpl }),
    (error) => error.code === 'busy',
  )
  assert.deepEqual(calls, [false])
})

test('a non-interactive busy switch never silently forces', async () => {
  let asked = false
  await assert.rejects(
    switchWithConsent('web', { force: false }, {
      interactive: false,
      confirm: async () => { asked = true; return true },
      switchToImpl: async () => { throw Object.assign(new Error('x'), { code: 'busy' }) },
    }),
    (error) => error.code === 'busy',
  )
  assert.equal(asked, false)
})

test('an unrelated failure is not turned into a confirmation prompt', async () => {
  let asked = false
  await assert.rejects(
    switchWithConsent('web', { force: false }, {
      interactive: true,
      confirm: async () => { asked = true; return true },
      switchToImpl: async () => { throw Object.assign(new Error('boom'), { code: 'start-failed' }) },
    }),
    (error) => error.code === 'start-failed',
  )
  assert.equal(asked, false)
})

test('restart 先停止当前外壳，再以同一目标启动', async () => {
  const calls = []
  const ctx = { paths: { platform: 'linux' } }
  const code = await restartCurrent(ctx, {
    detect: async ({ paths }) => { calls.push(['detect', paths]); return 'client' },
    stop: async (seen) => { calls.push(['stop', seen]); return 0 },
    start: async (target, seen) => { calls.push(['start', target, seen]); return 0 },
  })
  assert.equal(code, 0)
  assert.deepEqual(calls, [
    ['detect', ctx.paths],
    ['stop', ctx],
    ['start', 'client', ctx],
  ])
})

test('restart 在没有外壳运行时直接启动 web', async () => {
  const calls = []
  const ctx = { paths: { platform: 'linux' } }
  const code = await restartCurrent(ctx, {
    detect: async () => null,
    stop: async () => { calls.push('stop') },
    start: async (target, seen) => { calls.push(['start', target, seen]); return 0 },
  })
  assert.equal(code, 0)
  assert.deepEqual(calls, [['start', 'web', ctx]])
})

test('restart 在停止失败时返回失败码且不再启动', async () => {
  const calls = []
  const code = await restartCurrent({ paths: { platform: 'linux' } }, {
    detect: async () => 'web',
    stop: async () => { calls.push('stop'); return 1 },
    start: async () => { calls.push('start'); return 0 },
  })
  assert.equal(code, 1)
  assert.deepEqual(calls, ['stop'])
})

test('首次 WEB 启动走新加载器，打印将发布的网卡并把地址交给 startWeb', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cli-firstrun-'))
  try {
    const lines = []
    const loaded = []
    const started = []
    const config = normalizeReportConfig({
      network: { addresses: ['10.0.0.2', '100.100.0.4'] },
    })
    const code = await startTarget('web', {
      paths: { launcherDir: path.join(dir, 'launcher'), stateFile: path.join(dir, 'state.json') },
      write: (message) => lines.push(message),
      readState: async () => ({ port: 3080 }),
    }, {
      loadConfig: async (file) => { loaded.push(file); return { config, firstRun: true } },
      startWebImpl: async (args) => {
        started.push(args)
        return { pid: 42, port: args.port, url: 'http://127.0.0.1:3080/?token=t' }
      },
      switchShell: async (seen, deps) => {
        await deps.startWeb({ port: 3080 })
        return { switched: false, current: null }
      },
    })
    assert.equal(code, 0)
    assert.deepEqual(loaded, [path.join(dir, 'launcher', 'report-config.json')])
    assert.equal(started.length, 1)
    assert.deepEqual(started[0].addresses, ['10.0.0.2', '100.100.0.4'])
    assert.match(lines[0], /首次启动：将发布到网卡 10\.0\.0\.2、100\.100\.0\.4/)
    assert.match(lines[0], /可在 Web 配置页收窄/)
    assert.match(lines[0], /只在可信网络发布/)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('首次启动只监听回环时给出对应提示且不发布地址', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cli-loopback-'))
  try {
    const lines = []
    const started = []
    const code = await startTarget('web', {
      paths: { launcherDir: path.join(dir, 'launcher'), stateFile: path.join(dir, 'state.json') },
      write: (message) => lines.push(message),
      readState: async () => ({ port: 3080 }),
    }, {
      loadConfig: async () => ({
        config: normalizeReportConfig({ network: { addresses: ['10.0.0.2'], loopbackOnly: true } }),
        firstRun: true,
      }),
      startWebImpl: async (args) => {
        started.push(args)
        return { pid: 42, port: args.port, url: 'http://127.0.0.1:3080/?token=t' }
      },
      switchShell: async (seen, deps) => {
        await deps.startWeb({ port: 3080 })
        return { switched: false, current: null }
      },
    })
    assert.equal(code, 0)
    assert.equal(lines[0], '首次启动：已选择仅回环，仅监听 127.0.0.1。')
    assert.deepEqual(started[0].addresses, [])
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('client 启动走 readReportConfig：不调首次加载器、不写配置、不打印提示', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cli-client-'))
  try {
    const file = path.join(dir, 'report-config.json')
    const lines = []
    const reads = []
    const code = await startTarget('client', {
      paths: { launcherDir: dir, stateFile: path.join(dir, 'state.json') },
      write: (message) => lines.push(message),
      readState: async () => ({ port: 14730 }),
    }, {
      loadConfig: async () => { throw new Error('client 启动不应调用 loadStartReportConfig') },
      readConfig: async (target) => {
        reads.push(target)
        return readReportConfig(target)
      },
      switchShell: async () => ({ switched: false, current: null }),
    })
    assert.equal(code, 0)
    assert.deepEqual(reads, [file])
    assert.deepEqual(lines, [])
    // 首次自动发布只属于 WEB：GUI 启动不得抢先写出网卡快照。
    await assert.rejects(fs.access(file))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('非首次启动不再打印发布提示', async () => {
  const lines = []
  const code = await startTarget('web', {
    paths: { launcherDir: '/x/launcher', stateFile: '/unused/state.json' },
    write: (message) => lines.push(message),
    readState: async () => ({ port: 3080 }),
  }, {
    loadConfig: async () => ({ config: normalizeReportConfig(null), firstRun: false }),
    switchShell: async () => ({ switched: false, current: null }),
  })
  assert.equal(code, 0)
  assert.deepEqual(lines, [])
})

test('startTarget 把 Web 实际发布的网卡地址交给上报模板，逗号分隔', async () => {
  const cases = [
    {
      target: 'web',
      network: { addresses: ['10.0.0.2', '100.100.0.4'] },
      want: '10.0.0.2,100.100.0.4',
    },
    { target: 'web', network: { loopbackOnly: true }, want: '127.0.0.1' },
    { target: 'web', network: { addresses: [] }, want: '127.0.0.1' },
    { target: 'client', network: { addresses: ['10.0.0.2'] }, want: '' },
  ]
  for (const { target, network, want } of cases) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cli-ipreport-'))
    try {
      const reports = []
      const config = normalizeReportConfig({
        report: { browser: false, clipboard: false, dialog: false, webhook: false },
        network,
      })
      const code = await startTarget(target, {
        paths: { launcherDir: path.join(dir, 'launcher'), stateFile: path.join(dir, 'state.json') },
        write: () => {},
        readState: async () => ({ port: 3080 }),
      }, {
        loadConfig: async () => ({ config, firstRun: false }),
        readConfig: async () => config,
        startWebImpl: async (args) => ({ pid: 42, port: args.port, url: 'http://127.0.0.1:3080/?token=t' }),
        switchShell: async (seen, deps) => {
          if (target === 'web') await deps.startWeb({ port: 3080 })
          return { switched: true, target, port: 3080 }
        },
        report: async (args) => { reports.push(args); return null },
      })
      assert.equal(code, 0)
      assert.equal(reports.length, 1, `${target} 应上报一次`)
      assert.equal(reports[0].info.IP_addresses, want, `${target} ${JSON.stringify(network)}`)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  }
})

test('firstRunNotice 在 loopbackOnly 时忽略残留地址', () => {
  assert.equal(
    firstRunNotice(normalizeReportConfig({ network: { addresses: ['10.0.0.2'], loopbackOnly: true } })),
    '首次启动：已选择仅回环，仅监听 127.0.0.1。',
  )
})

test('上报信息带 token 与 ISO 时间；桌面客户端没有 token', async () => {
  const cases = [
    { target: 'web', url: 'http://127.0.0.1:3080/?token=secret', token: 'secret' },
    { target: 'client', url: '', token: '' },
  ]
  for (const { target, url, token } of cases) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cli-tokenreport-'))
    try {
      const reports = []
      const config = normalizeReportConfig({
        report: { browser: false, clipboard: false, dialog: false, webhook: false },
      })
      const code = await startTarget(target, {
        paths: { launcherDir: path.join(dir, 'launcher'), stateFile: path.join(dir, 'state.json') },
        write: () => {},
        readState: async () => ({ port: 3080 }),
      }, {
        loadConfig: async () => ({ config, firstRun: false }),
        readConfig: async () => config,
        startWebImpl: async (args) => ({ pid: 42, port: args.port, url }),
        switchShell: async (seen, deps) => {
          if (target === 'web') await deps.startWeb({ port: 3080 })
          return { switched: true, target, port: 3080 }
        },
        report: async (args) => { reports.push(args); return null },
      })
      assert.equal(code, 0)
      assert.equal(reports.length, 1)
      assert.equal(reports[0].info.token, token, target)
      const { time } = reports[0].info
      assert.equal(typeof time, 'string', target)
      assert.equal(new Date(time).toISOString(), time, `${target} 的 {time} 应为 ISO 时间`)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  }
})

test('menu 循环依次分发，直到 exit 结束', async () => {
  const choices = ['status', 'restart', 'exit']
  const calls = []
  const ctx = { write: () => {} }
  const code = await runMenu(ctx, {
    readStatus: async () => ({ current: null }),
    prompt: async () => choices.shift(),
    route: async (choice, seen) => { calls.push([choice, seen]); return 0 },
  })
  assert.equal(code, 0)
  assert.deepEqual(calls, [['status', ctx], ['restart', ctx]])
})

test('menu 在分发返回非零码时结束循环', async () => {
  const calls = []
  const code = await runMenu({ write: () => {} }, {
    readStatus: async () => ({ current: null }),
    prompt: async () => 'stop',
    route: async (choice) => { calls.push(choice); return 1 },
  })
  assert.equal(code, 1)
  assert.deepEqual(calls, ['stop'])
})

test('menu 动作抛出 LauncherError 时打印原因并继续循环', async () => {
  const choices = ['client', 'status', 'exit']
  const calls = []
  const lines = []
  const ctx = { write: (message) => lines.push(message), readState: async () => ({}) }
  const code = await runMenu(ctx, {
    readStatus: async () => ({ current: null }),
    prompt: async () => choices.shift(),
    route: async (choice) => {
      calls.push(choice)
      if (choice === 'client') {
        throw new LauncherError('gui-unavailable', '当前环境没有图形会话（DISPLAY），无法启动桌面客户端')
      }
      return 0
    },
  })
  assert.equal(code, 0)
  assert.deepEqual(calls, ['client', 'status'])
  assert.ok(lines.some((line) => /没有图形会话/.test(line)))
})

test('菜单每次提示前自动显示状态，动作后刷新为最新状态', async () => {
  let state = { mode: null }
  const lines = []
  const linesAtPrompt = []
  const choices = ['web', 'exit']
  const code = await runMenu({
    paths: { platform: 'linux', stateFile: '/unused/state.json' },
    write: (message) => lines.push(message),
    readState: async () => state,
  }, {
    readStatus: async ({ state: current }) => ({
      current: current.mode, pid: current.pid, port: current.port, url: current.url,
    }),
    prompt: async () => {
      linesAtPrompt.push([...lines])
      return choices.shift()
    },
    route: async (choice) => {
      if (choice === 'web') {
        state = {
          mode: 'web', pid: 222, port: 3080, url: 'http://127.0.0.1:3080/?token=fresh',
        }
      }
      return 0
    },
  })
  assert.equal(code, 0)
  assert.equal(linesAtPrompt.length, 2)
  assert.deepEqual(linesAtPrompt[0], ['当前：没有外壳在运行'])
  assert.deepEqual(linesAtPrompt[1], [
    '当前：没有外壳在运行',
    '当前：web（PID 222）（端口 3080）\n地址：http://127.0.0.1:3080/?token=fresh',
  ])
})

test('状态读取失败时仍继续菜单并允许分发动作', async () => {
  const lines = []
  const choices = ['web', 'exit']
  const calls = []
  const code = await runMenu({
    paths: { platform: 'linux', stateFile: '/unused/state.json' },
    write: (message) => lines.push(message),
    readState: async () => null,
  }, {
    readStatus: async () => { throw new LauncherError('process-query-failed', '无法读取进程列表') },
    prompt: async () => choices.shift(),
    route: async (choice) => { calls.push(choice); return 0 },
  })
  assert.equal(code, 0)
  assert.deepEqual(calls, ['web'])
  assert.deepEqual(lines, [
    '读取当前状态失败：无法读取进程列表',
    '读取当前状态失败：无法读取进程列表',
  ])
})

test('停止后清理状态里的旧端口、token 地址与进程号', async () => {
  const writes = []
  const state = {
    mode: 'web', pid: 222, shellPid: 99, port: 3080,
    url: 'http://127.0.0.1:3080/?token=old', relayPid: 30, startedAt: 't0',
  }
  const code = await stopCurrent({
    paths: { stateFile: '/x/state.json' },
    write: () => {},
    now: false,
    readState: async () => state,
  }, {
    detect: async () => 'web',
    stop: async () => ({ current: 'web', killed: [20, 30] }),
    writeStateImpl: async (file, next) => { writes.push([file, next]) },
  })
  assert.equal(code, 0)
  assert.equal(writes.length, 1)
  assert.equal(writes[0][0], '/x/state.json')
  assert.equal(writes[0][1].mode, 'web')
  assert.equal(writes[0][1].port, null)
  assert.equal(writes[0][1].url, null)
  // 进程号同样失效：残留 pid/relay 会让后续切换误用旧进程。
  assert.equal(writes[0][1].pid, null)
  assert.equal(writes[0][1].shellPid, null)
  assert.equal(writes[0][1].relayPid, null)
  assert.equal(typeof writes[0][1].stoppedAt, 'string')
})

test('菜单每次分发前重读状态，启动 WEB 后状态显示新端口与地址', async () => {
  let state = { mode: null }
  let reads = 0
  const readState = async () => {
    reads += 1
    return state
  }
  const choices = ['web', 'status', 'exit']
  const lines = []
  const seen = []
  const ctx = {
    paths: { platform: 'linux', stateFile: '/unused/state.json' },
    readState,
    write: (message) => lines.push(message),
  }
  const code = await runMenu(ctx, {
    readStatus: async ({ state: current }) => ({
      current: current.mode, pid: current.pid, port: current.port, url: current.url,
    }),
    prompt: async () => choices.shift(),
    route: async (choice, current) => {
      seen.push(choice)
      // 模拟 WEB 已启动并改写状态文件；状态显示必须基于重读后的快照。
      if (choice === 'web') {
        state = { mode: 'web', pid: 222, port: 3097, url: 'http://127.0.0.1:3097/?token=fresh' }
      }
      if (choice === 'status') {
        current.write(statusLine({ current: 'web', port: state.port, url: state.url }))
      }
      return 0
    },
  })
  assert.equal(code, 0)
  assert.equal(reads, 5) // 每轮显示状态读一次 + 两个动作分发前各重读一次
  assert.deepEqual(seen, ['web', 'status'])
  assert.equal(lines[0], '当前：没有外壳在运行')
  assert.equal(lines[1], '当前：web（PID 222）（端口 3097）\n地址：http://127.0.0.1:3097/?token=fresh')
  assert.match(lines[2], /当前：web（端口 3097）/)
  assert.equal(lines[3], lines[1])
})

test('autostart on 注册，dispatch 的 autostart-off 负责卸载', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cli-autostart-'))
  const originalHome = process.env.HOME
  process.env.HOME = home
  try {
    const lines = []
    const ctx = {
      paths: { platform: 'linux', launcherScript: path.posix.join(home, 'dsh-start.sh') },
      write: (message) => lines.push(message),
    }
    assert.equal(await runAutostart('on', ctx), 0)
    assert.equal(lines[0], '已注册开机自启（WEB）')
    const file = path.posix.join(home, '.config', 'autostart', 'dsh-shell-tools-web.desktop')
    assert.match(await fs.readFile(file, 'utf8'), /dsh-start\.sh web/)
    assert.equal(await dispatch('autostart-off', ctx), 0)
    assert.equal(lines[1], '已卸载开机自启（WEB）')
    await assert.rejects(fs.access(file))
  } finally {
    if (originalHome === undefined) delete process.env.HOME
    else process.env.HOME = originalHome
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('launcher generate 写入 Linux 启动器并输出路径', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cli-launcher-'))
  try {
    const file = path.join(dir, 'nested', 'dsh-start.sh')
    const pluginRoot = path.resolve(import.meta.dirname, '..')
    const lines = []
    const ctx = {
      paths: {
        platform: 'linux', mode: 'deb', jsRuntime: '/usr/bin/node', sourceRoot: '', launcherScript: file,
      },
      write: (message) => lines.push(message),
    }
    assert.equal(await runLauncherGenerate(ctx), 0)
    assert.equal(lines[0], `已生成启动器：${file}`)
    const content = await fs.readFile(file, 'utf8')
    assert.match(content, /^#!\/bin\/sh/)
    assert.ok(content.includes(`PLUGIN_DIR='${pluginRoot}'`))
    assert.ok(content.includes("DSH_MODE='deb'"))
    assert.ok(content.includes("JS_RUNTIME='/usr/bin/node'"))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('launcher generate 在 Windows 平台写出批处理', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cli-launcher-win-'))
  try {
    const file = path.join(dir, 'dsh-start.cmd')
    const ctx = {
      paths: {
        platform: 'win32', mode: 'app', jsRuntime: 'C:\\node\\node.exe', sourceRoot: '', launcherScript: file,
      },
      write: () => {},
    }
    assert.equal(await runLauncherGenerate(ctx), 0)
    const content = await fs.readFile(file, 'utf8')
    assert.ok(content.startsWith('@echo off\r\n'))
    assert.ok(content.includes('set "DSH_MODE=app"'))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
