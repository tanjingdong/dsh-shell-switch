import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MENU_FILE,
  createMenuEntries,
  removeMenuEntries,
  linuxMenuPaths,
  execValue,
  desktopEntry,
  windowsDesktopDir,
  windowsShortcutPath,
} from '../src/menu-entry.mjs'

// 内存文件系统：记录写入、chmod、删除与建目录调用，避免测试触碰真实主目录。
function fakeFs() {
  const writes = []
  const chmods = []
  const removed = []
  const dirs = []
  return {
    writes,
    chmods,
    removed,
    dirs,
    fsImpl: {
      mkdir: async (dir, options) => { dirs.push([dir, options]) },
      writeFile: async (file, content) => { writes.push([file, content]) },
      chmod: async (file, mode) => { chmods.push([file, mode]) },
      rm: async (file, options) => { removed.push([file, options]) },
    },
  }
}

test('Linux 同时写入应用菜单与桌面目录下的 .desktop，权限 0755', async () => {
  const { fsImpl, writes, chmods, dirs } = fakeFs()
  const files = await createMenuEntries({
    platform: 'linux',
    home: '/home/u',
    env: { XDG_DESKTOP_DIR: '/home/u/桌面' },
    scriptPath: '/home/u/.dsh/launcher/dsh-start.sh',
    fsImpl,
  })
  assert.deepEqual(files, {
    applications: '/home/u/.local/share/applications/dsh-shell-switch.desktop',
    desktop: '/home/u/桌面/dsh-shell-switch.desktop',
  })
  assert.deepEqual(writes.map(([file]) => file).sort(), [files.applications, files.desktop].sort())
  assert.equal(chmods.length, 2)
  assert.deepEqual(chmods.map(([file]) => file).sort(), [files.applications, files.desktop].sort())
  assert.ok(chmods.every(([, mode]) => mode === 0o755))
  // 两个父目录都以 recursive 方式创建。
  assert.equal(dirs.length, 2)
  assert.ok(dirs.every(([dir, options]) => options?.recursive === true))
})

test('Linux .desktop 内容：Terminal=true、菜单模式不带 web 参数、% 转义', async () => {
  const { fsImpl, writes } = fakeFs()
  await createMenuEntries({
    platform: 'linux',
    home: '/home/u',
    env: { XDG_DESKTOP_DIR: '/home/u/桌面' },
    scriptPath: '/home/u/100%/dsh-start.sh',
    fsImpl,
  })
  for (const [, content] of writes) {
    assert.match(content, /^\[Desktop Entry\]$/m)
    assert.match(content, /^Type=Application$/m)
    assert.match(content, /^Name=DeepSeek Harness$/m)
    assert.match(content, /^Terminal=true$/m)
    // % 必须写成 %%，且 Exec 行不带 " web" 参数。
    assert.match(content, /^Exec=\/home\/u\/100%%\/dsh-start\.sh$/m)
    assert.doesNotMatch(content, /^Exec=.*\bweb\b/m)
  }
})

test('Linux Exec 为含空格的路径加双引号', async () => {
  const { fsImpl, writes } = fakeFs()
  await createMenuEntries({
    platform: 'linux',
    home: '/home/u',
    env: { XDG_DESKTOP_DIR: '/home/u/桌面' },
    scriptPath: '/home/u/My Scripts/dsh-start.sh',
    fsImpl,
  })
  assert.ok(writes.every(([, content]) => content.includes('Exec="/home/u/My Scripts/dsh-start.sh"')))
})

test('execValue 复用自启模块：% 写成 %% 且含空白时加引号并转义保留字符', () => {
  assert.equal(execValue('/home/u/dsh-start.sh'), '/home/u/dsh-start.sh')
  assert.equal(execValue('/home/u/50%/dsh-start.sh'), '/home/u/50%%/dsh-start.sh')
  assert.equal(execValue('/home/u/My Scripts/dsh-start.sh'), '"/home/u/My Scripts/dsh-start.sh"')
  assert.equal(execValue('/home/u/My $HOME/dsh-start.sh'), '"/home/u/My \\$HOME/dsh-start.sh"')
})

test('desktopEntry 生成完整桌面项且末行为空行', () => {
  const content = desktopEntry('/home/u/dsh-start.sh')
  assert.ok(content.endsWith('\n'))
  assert.match(content, /^Categories=Development;$/m)
})

test('Linux 无 XDG_DESKTOP_DIR 时用 xdg-user-dir 探测桌面目录', () => {
  const calls = []
  const files = linuxMenuPaths({
    home: '/home/u',
    env: {},
    run: (command, args) => {
      calls.push([command, args])
      return { stdout: '/home/u/桌面\n' }
    },
  })
  assert.deepEqual(calls, [['xdg-user-dir', ['DESKTOP']]])
  assert.equal(files.desktop, '/home/u/桌面/dsh-shell-switch.desktop')
})

test('Linux 桌面目录探测失败、为空或等于主目录时回退 ~/Desktop', () => {
  const fallback = { home: '/home/u', env: {} }
  assert.equal(
    linuxMenuPaths({ ...fallback, run: () => { throw new Error('xdg-user-dir 不存在') } }).desktop,
    '/home/u/Desktop/dsh-shell-switch.desktop',
  )
  assert.equal(
    linuxMenuPaths({ ...fallback, run: () => ({ stdout: '  \n' }) }).desktop,
    '/home/u/Desktop/dsh-shell-switch.desktop',
  )
  // 未配置桌面目录时 xdg-user-dir 会直接返回 $HOME，不能当成桌面。
  assert.equal(
    linuxMenuPaths({ ...fallback, run: () => ({ stdout: '/home/u\n' }) }).desktop,
    '/home/u/Desktop/dsh-shell-switch.desktop',
  )
  assert.equal(
    linuxMenuPaths({ ...fallback, run: () => ({ stdout: '/home/u/\n' }) }).desktop,
    '/home/u/Desktop/dsh-shell-switch.desktop',
  )
})

// Windows 运行桩：桌面目录查询返回指定路径，其余 PowerShell 命令返回空输出。
function windowsRun(calls, desktopDir) {
  return (command, args) => {
    calls.push([command, args])
    const query = args.join(' ').includes("GetFolderPath('Desktop')")
    return { stdout: query ? `${desktopDir}\n` : '' }
  }
}

test('Windows 先查询真实桌面目录，再用 PowerShell 创建快捷方式并回查', async () => {
  const calls = []
  const files = await createMenuEntries({
    platform: 'win32',
    home: "C:\\Users\\o'brien$",
    env: {},
    scriptPath: "C:\\Users\\o'brien$\\launcher\\dsh-start.cmd",
    run: windowsRun(calls, "C:\\Users\\o'brien$\\Desktop"),
  })
  assert.equal(files.shortcut, "C:\\Users\\o'brien$\\Desktop\\DSH 外壳切换.lnk")
  assert.equal(calls.length, 2)
  // 第一步查询桌面目录，PowerShell 会跟随 OneDrive 等重定向；
  // 必须先切 UTF-8 输出，否则中文桌面路径会被按 OEM 代码页读成乱码。
  assert.match(calls[0][0], /powershell/i)
  assert.match(calls[0][1].join(' '), /OutputEncoding/)
  assert.match(calls[0][1].join(' '), /GetFolderPath\('Desktop'\)/)
  const script = calls[1][1].join(' ')
  assert.match(script, /CreateShortcut/)
  assert.match(script, /TargetPath/)
  assert.match(script, /Test-Path -LiteralPath/)
  // 单引号字符串内的单引号双写，$ 保持字面。
  assert.ok(script.includes("'C:\\Users\\o''brien$\\Desktop\\DSH 外壳切换.lnk'"))
  assert.ok(script.includes("$s.TargetPath='C:\\Users\\o''brien$\\launcher\\dsh-start.cmd'"))
  // 菜单快捷方式不带参数，双击启动器即进入菜单。
  assert.ok(!script.includes('Arguments'))
})

test('Windows 桌面被重定向时使用 PowerShell 返回的桌面目录', async () => {
  const calls = []
  const files = await createMenuEntries({
    platform: 'win32',
    home: 'C:\\Users\\u',
    env: {},
    scriptPath: 'C:\\Users\\u\\launcher\\dsh-start.cmd',
    run: windowsRun(calls, 'D:\\OneDrive\\桌面'),
  })
  assert.equal(files.shortcut, 'D:\\OneDrive\\桌面\\DSH 外壳切换.lnk')
  assert.ok(calls[1][1].join(' ').includes("'D:\\OneDrive\\桌面\\DSH 外壳切换.lnk'"))
})

test('windowsDesktopDir 查询失败或返回空时回退 <home>\\Desktop', () => {
  assert.equal(
    windowsDesktopDir({ home: 'C:\\Users\\u', run: () => { throw new Error('powershell 不存在') } }),
    'C:\\Users\\u\\Desktop',
  )
  assert.equal(
    windowsDesktopDir({ home: 'C:\\Users\\u', run: () => ({ stdout: '  \n' }) }),
    'C:\\Users\\u\\Desktop',
  )
})

test('windowsShortcutPath 固定指向用户桌面下的中文名 .lnk', () => {
  assert.equal(windowsShortcutPath({ home: 'C:\\Users\\u' }), 'C:\\Users\\u\\Desktop\\DSH 外壳切换.lnk')
  assert.equal(
    windowsShortcutPath({ home: 'C:\\Users\\u', desktopDir: 'D:\\桌面' }),
    'D:\\桌面\\DSH 外壳切换.lnk',
  )
})

test('Linux 卸载删除两个 .desktop，且忽略不存在', async () => {
  const { fsImpl, removed } = fakeFs()
  const files = await removeMenuEntries({
    platform: 'linux',
    home: '/home/u',
    env: { XDG_DESKTOP_DIR: '/home/u/桌面' },
    fsImpl,
  })
  assert.deepEqual(files, {
    applications: `/home/u/.local/share/applications/${MENU_FILE}`,
    desktop: `/home/u/桌面/${MENU_FILE}`,
  })
  assert.deepEqual(removed.map(([file]) => file), [files.applications, files.desktop])
  assert.ok(removed.every(([, options]) => options?.force === true))
})

// Windows 卸载桩：桌面目录查询返回指定路径；删除脚本返回给定结果
// （removed / kept / missing），模拟 PowerShell 的实际输出。
function windowsRemoveRun(calls, desktopDir, status) {
  return (command, args) => {
    calls.push([command, args])
    if (args.join(' ').includes("GetFolderPath('Desktop')")) return { stdout: `${desktopDir}\n` }
    return { stdout: `${status}\n` }
  }
}

test('Windows 卸载：快捷方式仍指向启动器时删除', async () => {
  const calls = []
  const scriptPath = 'C:\\Users\\u\\.dsh\\launcher\\dsh-start.cmd'
  const files = await removeMenuEntries({
    platform: 'win32',
    home: 'C:\\Users\\u',
    env: {},
    scriptPath,
    run: windowsRemoveRun(calls, 'D:\\OneDrive\\桌面', 'removed'),
  })
  assert.equal(files.shortcut, 'D:\\OneDrive\\桌面\\DSH 外壳切换.lnk')
  assert.deepEqual({ removed: files.removed, kept: files.kept }, { removed: true, kept: false })
  assert.equal(calls.length, 2)
  assert.match(calls[0][1].join(' '), /OutputEncoding/)
  assert.match(calls[0][1].join(' '), /GetFolderPath\('Desktop'\)/)
  const script = calls[1][1].join(' ')
  assert.match(script, /CreateShortcut/)
  assert.match(script, /\.TargetPath/)
  assert.match(script, /-ieq/)
  assert.match(script, /Test-Path -LiteralPath/)
  assert.match(script, /Remove-Item -LiteralPath/)
  assert.ok(script.includes("'D:\\OneDrive\\桌面\\DSH 外壳切换.lnk'"))
  assert.ok(script.includes("'C:\\Users\\u\\.dsh\\launcher\\dsh-start.cmd'"))
})

test('Windows 卸载：快捷方式指向别处时保留', async () => {
  const calls = []
  const files = await removeMenuEntries({
    platform: 'win32',
    home: 'C:\\Users\\u',
    env: {},
    scriptPath: 'C:\\Users\\u\\.dsh\\launcher\\dsh-start.cmd',
    run: windowsRemoveRun(calls, 'C:\\Users\\u\\Desktop', 'kept'),
  })
  assert.deepEqual({ removed: files.removed, kept: files.kept }, { removed: false, kept: true })
  assert.match(calls[1][1].join(' '), /else \{ 'kept' \}/)
})
