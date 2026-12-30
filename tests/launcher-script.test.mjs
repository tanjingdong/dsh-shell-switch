import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { renderLauncherScript, writeLauncherScript } from '../src/launcher-script.mjs'

test('Linux 脚本包含参数段、自检与菜单默认值', () => {
  const text = renderLauncherScript({
    platform: 'linux', pluginDir: '/home/u/dsh-shell-tools', mode: 'deb',
    jsRuntime: '/opt/deepseek-harness/deepseek-harness', sourceRoot: '',
  })
  assert.match(text, /^#!\/bin\/sh/)
  assert.match(text, /PLUGIN_DIR='\/home\/u\/dsh-shell-tools'/)
  assert.match(text, /\[ -x "\$JS_RUNTIME" \]/)
  assert.match(text, /ELECTRON_RUN_AS_NODE=1/)
  assert.match(text, /if \[ "\$#" -eq 0 \]/)
  assert.match(text, /"\$@"/)
  assert.match(text, /请重跑安装器|reinstall/)
  // report-config.json 存在但不可读时警告，缺失则按默认继续。
  assert.match(text, /\[ -e "\$CONFIG_FILE" \] && \[ ! -r "\$CONFIG_FILE" \]/)
  assert.match(text, /无法读取 \$CONFIG_FILE/)
})

test('Linux 裸命令运行时改用 command -v 自检', () => {
  const text = renderLauncherScript({
    platform: 'linux', pluginDir: '/home/u/dsh-shell-tools', mode: 'source',
    jsRuntime: 'node', sourceRoot: '',
  })
  assert.match(text, /command -v "\$JS_RUNTIME" >\/dev\/null 2>&1/)
  assert.match(text, /请重跑安装器/)
})

test('源码模式把 DSH_SOURCE_ROOT 桥接为 DSH_TOOLS_SOURCE', () => {
  const sh = renderLauncherScript({
    platform: 'linux', pluginDir: '/p', mode: 'source', jsRuntime: 'node', sourceRoot: '/repo/dsh',
  })
  assert.match(sh, /export DSH_TOOLS_SOURCE="\$DSH_SOURCE_ROOT"/)
  const cmd = renderLauncherScript({
    platform: 'win32', pluginDir: 'C:\\dsh', mode: 'source',
    jsRuntime: 'node', sourceRoot: 'C:\\repo\\dsh',
  })
  assert.match(cmd, /if not "%DSH_SOURCE_ROOT%"=="" set "DSH_TOOLS_SOURCE=%DSH_SOURCE_ROOT%"/)
})

test('源码模式把运行时桥接为 DSH_TOOLS_NODE', () => {
  const sh = renderLauncherScript({
    platform: 'linux', pluginDir: '/p', mode: 'source',
    jsRuntime: '/opt/custom/node', sourceRoot: '/repo/dsh',
  })
  assert.match(sh, /JS_RUNTIME='\/opt\/custom\/node'/)
  assert.match(sh, /export DSH_TOOLS_NODE="\$JS_RUNTIME"/)
  const cmd = renderLauncherScript({
    platform: 'win32', pluginDir: 'C:\\dsh', mode: 'source',
    jsRuntime: 'C:\\node\\node.exe', sourceRoot: 'C:\\repo\\dsh',
  })
  assert.match(cmd, /set "JS_RUNTIME=C:\\node\\node\.exe"/)
  assert.match(cmd, /set "DSH_TOOLS_NODE=%JS_RUNTIME%"/)
})

test('Windows 脚本为 ASCII + CRLF，且菜单时 pause', () => {
  const text = renderLauncherScript({
    platform: 'win32', pluginDir: 'C:\\Users\\u\\dsh-shell-tools', mode: 'app',
    jsRuntime: 'C:\\Program Files\\DeepSeek\\DeepSeek Harness.exe', sourceRoot: '',
  })
  assert.ok([...text].every((ch) => ch.charCodeAt(0) < 128))
  assert.ok(text.includes('\r\n'))
  assert.doesNotMatch(text, /chcp/)
  // where 只按 PATH 查文件名，会把盘符绝对路径当成 path:pattern；
  // 带空格的绝对路径必须用 if exist 检查。
  assert.doesNotMatch(text, /where "%JS_RUNTIME%"/)
  assert.match(text, /if not exist "%JS_RUNTIME%" \(/)
  assert.match(text, /pause/i)
  assert.match(text, /ELECTRON_RUN_AS_NODE/)
})

test('Windows 裸命令运行时仍用 where 自检', () => {
  const text = renderLauncherScript({
    platform: 'win32', pluginDir: 'C:\\Users\\u\\dsh-shell-tools', mode: 'source',
    jsRuntime: 'node', sourceRoot: '',
  })
  assert.match(text, /where "%JS_RUNTIME%" >nul 2>nul/)
})

test('Windows 中文路径切换 UTF-8 代码页且保持 CRLF', () => {
  const text = renderLauncherScript({
    platform: 'win32', pluginDir: 'C:\\Users\\中文\\dsh\\dsh-shell-tools', mode: 'app',
    jsRuntime: 'C:\\Program Files\\DeepSeek\\DeepSeek Harness.exe', sourceRoot: '',
  })
  assert.equal(text.split('\r\n')[1], 'chcp 65001 >nul')
  assert.match(text, /set "PLUGIN_DIR=C:\\Users\\中文\\dsh\\dsh-shell-tools"/)
  assert.ok(text.includes('\r\n'))
  assert.equal(text.replaceAll('\r\n', '').includes('\n'), false)
})

test('写入 Linux 脚本后带可执行位', { skip: process.platform === 'win32' }, async () => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'launcher-'))
  const file = path.join(dir, 'dsh-start.sh')
  const text = renderLauncherScript({ platform: 'linux', pluginDir: '/p', mode: 'source', jsRuntime: '/usr/bin/node', sourceRoot: '/s' })
  await writeLauncherScript({ file, content: text, platform: 'linux' })
  assert.equal((await fs.promises.stat(file)).mode & 0o777, 0o755)
})
