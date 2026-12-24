import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dshCommand } from '../setup/dsh-command.mjs'

const sourcePaths = {
  mode: 'source',
  jsRuntime: '/usr/bin/node',
  sourceRoot: '/src',
  sourceCliEntry: '/src/apps/cli/src/bin.ts',
  cliJs: '/src/apps/cli/src/bin.ts',
}

test('源码模式经 -e 引导脚本允许管理 desktop profile，并用 -- 分隔转发参数', () => {
  const cli = dshCommand(sourcePaths)
  assert.equal(cli.command, '/usr/bin/node')
  assert.deepEqual(cli.prefix.slice(0, 3), ['--import', 'tsx/esm', '-e'])
  assert.match(cli.prefix[3], /manageDesktopProfile/)
  assert.equal(cli.prefix[3].includes('./apps/cli/src/bin.ts'), true)
  assert.deepEqual(cli.prefix.slice(4), ['--'])
  assert.equal(cli.cwd, '/src')
  assert.equal(cli.env.ELECTRON_RUN_AS_NODE, undefined)
})

test('应用/deb 模式仍用 exe 直接执行打包 CLI', () => {
  const cli = dshCommand({ mode: 'deb', exe: '/opt/app', cliJs: '/opt/resources/app.asar/dsh/cli.js' })
  assert.equal(cli.command, '/opt/app')
  assert.deepEqual(cli.prefix, ['--expose-internals', '/opt/resources/app.asar/dsh/cli.js'])
  assert.equal(cli.env.ELECTRON_RUN_AS_NODE, '1')
  assert.equal(cli.cwd, undefined)
})
