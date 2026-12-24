import { test } from 'node:test'
import assert from 'node:assert/strict'
import { autostartFile, registerAutoStart, unregisterAutoStart, autostartStatus } from '../src/autostart.mjs'

test('Linux 写入 XDG autostart 文件', async () => {
  const written = []
  const file = autostartFile({ platform: 'linux', home: '/home/u', env: {} })
  assert.equal(file, '/home/u/.config/autostart/dsh-shell-switch-web.desktop')
  await registerAutoStart({
    platform: 'linux', home: '/home/u', env: {}, scriptPath: '/home/u/.dsh/launcher/dsh-start.sh',
    fsImpl: { mkdir: async () => {}, writeFile: async (f, text) => written.push([f, text]), rm: async () => {} },
  })
  assert.equal(written[0][0], file)
  assert.match(written[0][1], /Exec=\/home\/u\/\.dsh\/launcher\/dsh-start\.sh web/)
  assert.match(written[0][1], /Terminal=false/)
})

test('Windows 自启路径使用反斜杠且与宿主平台无关', () => {
  const file = autostartFile({ platform: 'win32', env: { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' } })
  assert.equal(file,
    'C:\\Users\\u\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\DSH Web.lnk')
})

test('Windows 用 PowerShell 建启动快捷方式并带 web 参数', async () => {
  const calls = []
  await registerAutoStart({
    platform: 'win32', home: 'C:\\u\\.dsh', env: { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' },
    scriptPath: 'C:\\u\\.dsh\\launcher\\dsh-start.cmd',
    run: (command, args) => calls.push([command, args.join(' ')]),
  })
  assert.match(calls[0][0], /powershell/i)
  assert.match(calls[0][1], /WScript\.Shell/)
  assert.match(calls[0][1], /Arguments='web'|Arguments=web/)
  assert.match(calls[0][1], /WindowStyle\s*=\s*7/)
  // 注册后回查快捷方式，避免 Save 静默失败；错误信息用中文。
  assert.match(calls[0][1], /Test-Path -LiteralPath/)
  assert.match(calls[0][1], /未能创建快捷方式/)
  assert.ok(!calls[0][1].includes('shortcut not created'))
})

test('PowerShell 路径单引号双写且 $ 不展开', async () => {
  const calls = []
  const env = { APPDATA: "C:\\Users\\o'brien$\\AppData\\Roaming" }
  await registerAutoStart({
    platform: 'win32', home: '', env,
    scriptPath: "C:\\Users\\o'brien$\\launcher\\dsh-start.cmd",
    run: async (command, args) => calls.push([command, args.join(' ')]),
  })
  const cmd = calls[0][1]
  // 单引号字面量内单引号双写；$ 保持字面，PowerShell 不会插值。
  assert.ok(cmd.includes("'C:\\Users\\o''brien$\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\DSH Web.lnk'"))
  assert.ok(cmd.includes("$s.TargetPath='C:\\Users\\o''brien$\\launcher\\dsh-start.cmd'"))
  // 不再使用 JSON 风格的双引号内嵌路径。
  assert.ok(!cmd.includes('"'))
})

test('Linux Exec 对含空格的启动器路径加双引号', async () => {
  const written = []
  await registerAutoStart({
    platform: 'linux', home: '/home/u', env: {}, scriptPath: '/home/u/My Scripts/dsh-start.sh',
    fsImpl: { mkdir: async () => {}, writeFile: async (f, text) => written.push([f, text]), rm: async () => {} },
  })
  assert.match(written[0][1], /^Exec="\/home\/u\/My Scripts\/dsh-start\.sh" web$/m)
})

test('unregister 删除对应文件', async () => {
  const removed = []
  await unregisterAutoStart({
    platform: 'linux', home: '/home/u', env: {},
    fsImpl: { rm: async (f) => removed.push(f) },
  })
  assert.equal(removed[0], '/home/u/.config/autostart/dsh-shell-switch-web.desktop')
})

test('autostartStatus 依据文件是否存在返回状态', async () => {
  assert.equal(await autostartStatus({
    platform: 'linux', home: '/home/u', env: {},
    fsImpl: { access: async () => {} },
  }), true)
  assert.equal(await autostartStatus({
    platform: 'linux', home: '/home/u', env: {},
    fsImpl: { access: async () => { throw new Error('ENOENT') } },
  }), false)
})
