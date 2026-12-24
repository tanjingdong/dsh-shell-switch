import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectCurrent, linuxToolsWired } from '../src/launcher.mjs'

test('launcher 默认使用宿主平台的进程工具', () => {
  // 默认工具若仍写死 Windows 实现，Linux 宿主上这里就是 false。
  assert.equal(linuxToolsWired(), true)
})

test('Linux 宿主选择 Linux 进程工具，而非 PowerShell', { skip: process.platform !== 'linux' }, () => {
  assert.equal(linuxToolsWired({ platform: 'linux' }), true)
})

test('launcher 的默认谓词能识别 Linux 主机', { skip: process.platform !== 'linux' }, async () => {
  const paths = {
    desktopProfile: '/home/u/.dsh/profiles/desktop',
    webProfile: '/home/u/.dsh/profiles/web',
    exe: '/opt/deepseek-harness/deepseek-harness',
  }
  const webHost = { pid: 1, commandLine: 'node --import tsx/esm /repo/apps/cli/src/bin.ts web --port 3080' }
  assert.equal(await detectCurrent({ paths, list: async () => [webHost] }), 'web')
})
