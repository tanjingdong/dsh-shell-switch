import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isDesktopHostLinux, isElectronShellLinux, isRelayProcessLinux, isWebHostLinux,
  killTreeLinux, listListeningPortsLinux, listProcessesLinux, parseCmdline,
} from '../src/procs-linux.mjs'
import { createProcessTools } from '../src/platform.mjs'
import { collectDescendants, relayScriptFile } from '../src/procs.mjs'

const paths = { mode: 'deb', exe: '/opt/deepseek-harness/deepseek-harness', sourceRoot: '', sourceCliEntry: '' }

test('parseCmdline 按 NUL 切分', () => {
  const argv = parseCmdline(Buffer.from('electron\0--expose-internals\0cli.js\0web\0'))
  assert.deepEqual(argv, ['electron', '--expose-internals', 'cli.js', 'web'])
})

test('listProcessesLinux 读取 status 的 PPid 与 cmdline', async () => {
  const files = {
    '/proc/10/status': 'Name:\tnode\nPPid:\t1\n',
    '/proc/10/cmdline': 'node\0/opt/deepseek-harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js\0web\0',
  }
  const list = await listProcessesLinux({
    procRoot: '/proc',
    readdir: async () => ['10', 'self'],
    readFile: async (file) => files[file],
  })
  assert.equal(list.length, 1)
  assert.equal(list[0].pid, 10)
  assert.equal(list[0].parentPid, 1)
  assert.match(list[0].commandLine, /cli\.js web/)
})

test('listProcessesLinux 的 parentPid 可被 collectDescendants 遍历', () => {
  const list = [
    { pid: 1, parentPid: 0, argv: [], commandLine: 'init' },
    { pid: 10, parentPid: 1, argv: ['parent'], commandLine: 'parent' },
    { pid: 11, parentPid: 10, argv: ['child'], commandLine: 'child' },
  ]
  assert.deepEqual(collectDescendants([1], list), [1, 10, 11])
})

test('web host 与 GUI 的识别', () => {
  assert.equal(isWebHostLinux({ commandLine: 'x /opt/deepseek-harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js web --host 127.0.0.1' }, paths), true)
  assert.equal(isWebHostLinux({ commandLine: 'node --import tsx/esm /src/dsh/apps/cli/src/bin.ts web' }, paths), true)
  // 安装器用 web profile 跑插件命令：`bin.ts --profile web` 不是常驻宿主。
  assert.equal(isWebHostLinux({ commandLine: "node --import tsx/esm '/src/dsh/apps/cli/src/bin.ts' --profile web --dump-config" }, paths), false)
  assert.equal(isDesktopHostLinux({ commandLine: 'x .../dsh-desktop-host/lib/index.js /home/u/.dsh/profiles/desktop' }, paths), true)
  assert.equal(isElectronShellLinux({ commandLine: '/opt/deepseek-harness/deepseek-harness --no-sandbox' }, paths), true)
  assert.equal(isElectronShellLinux({ commandLine: '/opt/deepseek-harness/deepseek-harness' }, paths), true)
  assert.equal(isElectronShellLinux({ commandLine: '/opt/deepseek-harness/deepseek-harness --expose-internals .../cli.js web' }, paths), false)
  // 只差前缀的另一个可执行文件不是外壳。
  assert.equal(isElectronShellLinux({ commandLine: '/opt/deepseek-harness/deepseek-harness-helper --no-sandbox' }, paths), false)
})

test('isElectronShellLinux 在 exe 为空或缺失时不匹配任何进程', () => {
  assert.equal(isElectronShellLinux({ commandLine: 'node something.js' }, { exe: '' }), false)
  assert.equal(isElectronShellLinux({ commandLine: 'node something.js' }, {}), false)
  assert.equal(isElectronShellLinux({ commandLine: 'node something.js' }, { exe: undefined }), false)
})

test('isRelayProcessLinux 按本检出目录的 relay.mjs 完整路径匹配', () => {
  assert.equal(isRelayProcessLinux({ commandLine: `node ${relayScriptFile} --target-port 3080 --listen-port 3081` }), true)
  assert.equal(isRelayProcessLinux({ commandLine: 'node relay.mjs --target-port 3080' }), false)
})

test('listListeningPortsLinux 从 ss 输出中按 pid 取端口', async () => {
  const output = 'State Recv-Q Send-Q Local Address:Port Peer Address:Port Process\n'
    + 'LISTEN 0 511 127.0.0.1:3080 0.0.0.0:* users:(("node",pid=10,fd=18))\n'
    + 'LISTEN 0 511 192.168.0.2:3081 0.0.0.0:* users:(("node",pid=11,fd=19))\n'
  const ports = await listListeningPortsLinux(10, { run: async () => ({ stdout: output }) })
  assert.deepEqual(ports, [3080])
})

test('listListeningPortsLinux 对重复端口去重', async () => {
  const output = 'LISTEN 0 511 127.0.0.1:3080 0.0.0.0:* users:(("node",pid=10,fd=18))\n'
    + 'LISTEN 0 511 [::1]:3080 [::]:* users:(("node",pid=10,fd=19))\n'
  const ports = await listListeningPortsLinux(10, { run: async () => ({ stdout: output }) })
  assert.deepEqual(ports, [3080])
})

test('killTreeLinux force：SIGTERM → 等待 → SIGKILL，确认消失后报告成功', async () => {
  const calls = []
  let forceSent = false
  const result = await killTreeLinux(4321, {
    force: true,
    timeoutMs: 20,
    kill: (pid, signal) => {
      calls.push([pid, signal])
      if (signal === 'SIGKILL') { forceSent = true; return }
      // SIGKILL 送达后进程消失，复查得到 ESRCH。
      if (signal === 0 && forceSent) {
        const error = new Error('no such process')
        error.code = 'ESRCH'
        throw error
      }
    },
    sleep: async () => {},
  })
  assert.deepEqual(result, { killed: true, forced: true })
  assert.equal(calls[0][1], 'SIGTERM')
  assert.ok(calls.some(([, signal]) => signal === 'SIGKILL'))
  // SIGKILL 之后还要做存在性复查，最后一次信号是 0。
  assert.ok(calls.some(([, signal]) => signal === 0))
  assert.equal(calls.at(-1)[1], 0)
  assert.ok(calls.every(([pid]) => pid === 4321))
})

test('killTreeLinux SIGKILL 后进程仍存在时报错，不谎报成功', async () => {
  const calls = []
  await assert.rejects(
    killTreeLinux(4321, {
      force: true,
      timeoutMs: 0,
      // 进程从不消失：SIGKILL 送达后 signal 0 仍然成功。
      kill: (pid, signal) => { calls.push(signal) },
      sleep: async () => {},
    }),
    /无法结束进程 4321/,
  )
  assert.equal(calls[0], 'SIGTERM')
  const forceIndex = calls.indexOf('SIGKILL')
  assert.ok(forceIndex > 0)
  // SIGKILL 前做过一次存在性检查。
  assert.equal(calls[forceIndex - 1], 0)
  // SIGKILL 后按约定做了 5 次复查才判定失败。
  assert.deepEqual(calls.slice(forceIndex + 1), [0, 0, 0, 0, 0])
})

test('killTreeLinux 优雅路径：SIGTERM 后进程消失', async () => {
  const calls = []
  const kill = (pid, signal) => {
    calls.push([pid, signal])
    if (signal === 0) {
      const error = new Error('no such process')
      error.code = 'ESRCH'
      throw error
    }
  }
  const result = await killTreeLinux(4321, { timeoutMs: 1000, kill, sleep: async () => {} })
  assert.deepEqual(result, { killed: true, forced: false })
  assert.deepEqual(calls, [[4321, 'SIGTERM'], [4321, 0]])
})

test('killTreeLinux force:false 超时后不升级，如实报告未结束', async () => {
  const calls = []
  const result = await killTreeLinux(4321, {
    force: false,
    timeoutMs: 10,
    kill: (pid, signal) => { calls.push(signal) },
    sleep: async () => {},
  })
  assert.deepEqual(result, { killed: false, forced: false })
  assert.equal(calls[0], 'SIGTERM')
  assert.ok(calls.includes(0))
  assert.ok(!calls.includes('SIGKILL'))
})

test('killTreeLinux 首个信号遇到 ESRCH 按已消失处理', async () => {
  for (const force of [false, true]) {
    const result = await killTreeLinux(4321, {
      force,
      timeoutMs: 1000,
      kill: () => {
        const error = new Error('no such process')
        error.code = 'ESRCH'
        throw error
      },
      sleep: async () => {},
    })
    // 进程本来就不存在，没有发生过强制结束。
    assert.deepEqual(result, { killed: true, forced: false })
  }
})

test('createProcessTools 按平台选择实现', () => {
  assert.equal(createProcessTools({ platform: 'linux' }).isWebHost, isWebHostLinux)
  assert.equal(typeof createProcessTools({ platform: 'win32' }).isWebHost, 'function')
})
