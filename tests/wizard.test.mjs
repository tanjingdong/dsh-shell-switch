import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runWizard } from '../setup/wizard.mjs'

const paths = {
  platform: 'win32',
  exe: 'e.exe',
  asar: 'a.asar',
  cliJs: 'cli.js',
  profilesDir: 'p',
  desktopProfile: 'p\\desktop',
  webProfile: 'p\\web',
}

const START_QUESTION = '现在启动 WEB 吗？(Y/n)'

function harness(overrides = {}) {
  const calls = []
  const asked = []
  const deps = {
    paths,
    exists: () => true,
    detect: async () => null,
    stop: async () => { calls.push('stop') },
    ensureDesktopProfile: () => { calls.push('ensure'); return { created: false } },
    cutover: async () => { calls.push('cutover'); return { steps: ['create-link'], backupPath: 'p\\web.bak-1' } },
    installPlugin: async () => { calls.push('install'); return true },
    uninstallPlugin: async () => { calls.push('uninstall'); return true },
    generateLauncher: async () => { calls.push('launcher') },
    createMenuEntries: async () => { calls.push('entries') },
    removeMenuEntries: async () => { calls.push('remove-entries') },
    unregisterAutoStart: async () => { calls.push('autostart-off') },
    listBackups: async () => [],
    revert: async () => { calls.push('revert') },
    startWeb: async () => { calls.push('start') },
    ask: async (question) => { asked.push(question); return '' },
    log: () => {},
    ...overrides,
  }
  return { deps, calls, asked }
}

test('安装先初始化 desktop profile，再联接、注册、生成启动器与入口，最后默认启动 WEB', async () => {
  const calls = []
  const result = await runWizard({
    paths: { ...paths, desktopProfile: 'p/desktop' },
    // desktop profile 不存在也应继续：旧的强制检查已移除。
    exists: (target) => target !== 'p/desktop',
    detect: async () => null,
    ensureDesktopProfile: () => { calls.push('ensure'); return { created: true } },
    cutover: async () => { calls.push('cutover'); return { steps: ['create-link'], backupPath: 'p/web.bak-1' } },
    installPlugin: async () => { calls.push('install') },
    generateLauncher: async () => { calls.push('launcher') },
    createMenuEntries: async () => { calls.push('entries') },
    ask: async (q) => { calls.push(`ask:${q}`); return '' },
    startWeb: async () => { calls.push('start') },
    log: () => {},
  })
  assert.deepEqual(calls, ['ensure', 'cutover', 'install', 'launcher', 'entries', `ask:${START_QUESTION}`, 'start'])
  assert.equal(result.cancelled, false)
})

test('回答 n 时不启动 WEB', async () => {
  const calls = []
  await runWizard({
    paths,
    exists: () => true,
    detect: async () => null,
    ensureDesktopProfile: () => ({ created: false }),
    cutover: async () => ({ steps: [], backupPath: null }),
    installPlugin: async () => {},
    generateLauncher: async () => {},
    createMenuEntries: async () => {},
    ask: async () => 'n',
    startWeb: async () => { calls.push('start') },
    log: () => {},
  })
  assert.deepEqual(calls, [])
})

test('干净安装按固定顺序执行，空回答视为启动 WEB', async () => {
  const { deps, calls, asked } = harness()
  const result = await runWizard(deps)
  assert.deepEqual(calls, ['ensure', 'cutover', 'install', 'launcher', 'entries', 'start'])
  assert.deepEqual(result.steps, ['profile', 'cutover', 'install', 'launcher', 'menu-entries', 'start-web'])
  assert.equal(result.cancelled, false)
  assert.deepEqual(asked, [START_QUESTION])
})

test('拒绝停止运行中的外壳时不做任何改动', async () => {
  const { deps, calls } = harness({ detect: async () => 'web' })
  const result = await runWizard(deps)
  assert.equal(result.cancelled, true)
  assert.deepEqual(calls, [])
})

test('同意停止后先停止，再走完整安装流程', async () => {
  const { deps, calls, asked } = harness({
    detect: async () => 'web',
    ask: async (question) => { asked.push(question); return 'y' },
  })
  const result = await runWizard(deps)
  assert.deepEqual(calls, ['stop', 'ensure', 'cutover', 'install', 'launcher', 'entries', 'start'])
  assert.equal(result.cancelled, false)
  assert.match(asked[0], /浏览器 Web/)
})

test('desktop profile 不存在时不再中止，而是先初始化', async () => {
  const { deps, calls } = harness({ exists: (target) => target !== paths.desktopProfile })
  const result = await runWizard(deps)
  assert.ok(calls.includes('ensure'))
  assert.equal(result.cancelled, false)
  assert.ok(result.steps.includes('profile'))
})

test('缺少 DeepSeek Harness 时在改动前报错', async () => {
  const { deps, calls } = harness({ exists: () => false })
  await assert.rejects(runWizard(deps), /DeepSeek Harness|app\.asar/)
  assert.deepEqual(calls, [])
})

test('卸载依次移除插件、菜单入口、启动器与自启', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wizard-'))
  const launcher = path.join(dir, 'dsh-start.cmd')
  fs.writeFileSync(launcher, 'stub')
  try {
    const lines = []
    const { deps, calls, asked } = harness({
      mode: 'uninstall',
      paths: { ...paths, launcherScript: launcher },
      listBackups: async () => ['p\\web.bak-1'],
      log: (line) => lines.push(line),
    })
    const result = await runWizard(deps)
    assert.deepEqual(calls, ['uninstall', 'remove-entries', 'autostart-off'])
    assert.equal(fs.existsSync(launcher), false)
    assert.equal(result.cancelled, false)
    assert.match(asked[0], /web\.bak-1/)
    assert.ok(lines.includes('已删除菜单入口。'), JSON.stringify(lines))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('卸载时同名快捷方式不是本插件创建的：日志说明菜单入口保留', async () => {
  const lines = []
  const { deps, calls } = harness({
    mode: 'uninstall',
    removeMenuEntries: async () => {
      calls.push('remove-entries')
      return { removed: false, kept: true }
    },
    log: (line) => lines.push(line),
  })
  const result = await runWizard(deps)
  assert.equal(result.cancelled, false)
  // 步骤算已执行，只是结论是保留而不是删除。
  assert.ok(result.steps.includes('menu-entries'))
  assert.ok(lines.includes('菜单入口保留（同名快捷方式不是本插件创建的）。'), JSON.stringify(lines))
  assert.ok(!lines.includes('已删除菜单入口。'), JSON.stringify(lines))
})

test('卸载时回答 y 会回滚联接', async () => {
  const { deps, calls } = harness({
    mode: 'uninstall',
    listBackups: async () => ['p\\web.bak-1', 'p\\web.bak-0'],
    ask: async () => 'y',
  })
  const result = await runWizard(deps)
  assert.deepEqual(calls, ['uninstall', 'remove-entries', 'autostart-off', 'revert'])
  // 没有启动器路径时，卸载步骤里不应记录 launcher。
  assert.ok(!result.steps.includes('launcher'))
})

test('没有联接备份时卸载不再询问回滚', async () => {
  const lines = []
  const { deps, asked } = harness({
    mode: 'uninstall',
    listBackups: async () => [],
    log: (line) => lines.push(line),
  })
  await runWizard(deps)
  assert.deepEqual(asked, [])
  assert.ok(lines.some((line) => line.includes('没有找到联接备份')), JSON.stringify(lines))
})

test('停止失败不会被当作已停止', async () => {
  const { deps, calls } = harness({
    detect: async () => 'client',
    ask: async () => 'y',
    stop: async () => { throw new Error('还在运行') },
  })
  await assert.rejects(runWizard(deps), /还在运行/)
  assert.deepEqual(calls, [])
})

test('菜单入口创建失败不影响已完成的安装', async () => {
  const lines = []
  const { deps, calls } = harness({
    createMenuEntries: async () => { throw new Error('powershell 被策略阻止') },
    log: (line) => lines.push(line),
  })
  const result = await runWizard(deps)
  assert.equal(result.cancelled, false)
  assert.ok(result.steps.includes('install'))
  assert.ok(!result.steps.includes('menu-entries'))
  assert.ok(lines.some((line) => line.includes('菜单入口')), JSON.stringify(lines))
  assert.deepEqual(calls, ['ensure', 'cutover', 'install', 'launcher', 'start'])
})

test('启动 WEB 失败时安装结论仍是完成', async () => {
  const lines = []
  const { deps } = harness({
    startWeb: async () => { throw new Error('启动失败') },
    log: (line) => lines.push(line),
  })
  const result = await runWizard(deps)
  assert.equal(result.cancelled, false)
  assert.ok(result.steps.includes('install'))
  assert.ok(!result.steps.includes('start-web'))
  assert.ok(lines.some((line) => line.includes('未能启动 WEB')), JSON.stringify(lines))
})

test('安装摘要包含启动器、Windows 快捷方式与 WEB 已启动，不再给出旧命令', async () => {
  const lines = []
  const launcher = 'C:\\Users\\u\\.dsh\\launcher\\dsh-start.cmd'
  const { deps } = harness({
    paths: { ...paths, launcherScript: launcher },
    createMenuEntries: async () => ({ shortcut: 'C:\\Users\\u\\Desktop\\DSH 外壳切换.lnk' }),
    log: (line) => lines.push(line),
  })
  const result = await runWizard(deps)
  assert.ok(result.steps.includes('start-web'))
  const text = lines.join('\n')
  assert.ok(text.includes(launcher), text)
  assert.ok(text.includes('C:\\Users\\u\\Desktop\\DSH 外壳切换.lnk'), text)
  assert.ok(text.includes('e.exe'), text)
  assert.ok(text.includes('WEB 已启动'), text)
  assert.ok(!text.includes('dsh-switch.cmd client'), text)
})

test('未启动 WEB 时摘要提示用启动器启动，并列出 Linux 两份入口与源码位置', async () => {
  const lines = []
  const launcher = '/home/u/.dsh/launcher/dsh-start.sh'
  const sourcePaths = {
    platform: 'linux',
    mode: 'source',
    sourceRoot: '/src/dsh',
    sourceCliEntry: '/src/dsh/apps/cli/src/bin.ts',
    jsRuntime: 'node',
    launcherScript: launcher,
  }
  const { deps } = harness({
    paths: sourcePaths,
    ask: async () => 'n',
    createMenuEntries: async () => ({
      applications: '/home/u/.local/share/applications/dsh-shell-switch.desktop',
      desktop: '/home/u/桌面/dsh-shell-switch.desktop',
    }),
    log: (line) => lines.push(line),
  })
  const result = await runWizard(deps)
  assert.ok(!result.steps.includes('start-web'))
  const text = lines.join('\n')
  assert.ok(text.includes(`运行 ${launcher} 可启动 WEB`), text)
  assert.ok(text.includes('/home/u/.local/share/applications/dsh-shell-switch.desktop'), text)
  assert.ok(text.includes('/home/u/桌面/dsh-shell-switch.desktop'), text)
  assert.ok(text.includes('/src/dsh'), text)
})

test('启动器生成失败不影响安装，跳过菜单入口并提示可重跑安装器', async () => {
  const lines = []
  const { deps, calls } = harness({
    generateLauncher: async () => { throw new Error('EACCES') },
    log: (line) => lines.push(line),
  })
  const result = await runWizard(deps)
  assert.equal(result.cancelled, false)
  assert.ok(result.steps.includes('install'))
  assert.ok(!result.steps.includes('launcher'))
  // 启动器不存在时不能创建指向它的入口。
  assert.ok(!result.steps.includes('menu-entries'))
  assert.ok(
    lines.some((line) => line.includes('未能生成启动器') && line.includes('重新运行安装器')),
    JSON.stringify(lines),
  )
  assert.ok(
    lines.some((line) => line.includes('跳过菜单入口') && line.includes('启动器')),
    JSON.stringify(lines),
  )
  assert.deepEqual(calls, ['ensure', 'cutover', 'install', 'start'])
})

test('菜单入口删除失败不会中断卸载', async () => {
  const { deps, calls, asked } = harness({
    mode: 'uninstall',
    removeMenuEntries: async () => { throw new Error('拒绝访问') },
    listBackups: async () => ['p\\web.bak-1'],
  })
  const result = await runWizard(deps)
  assert.equal(result.cancelled, false)
  assert.deepEqual(calls, ['uninstall', 'autostart-off'])
  assert.equal(asked.length, 1)
})
