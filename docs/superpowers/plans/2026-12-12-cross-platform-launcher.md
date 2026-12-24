# dsh-shell-switch 跨平台启动器实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 dsh-shell-switch 支持 Linux（麒麟 V10）与 Windows 一致的能力：安装时生成启动器脚本、8 项菜单、无窗口初始化 desktop profile 并联接 profile、开机自启与跨平台通知，行为配置仍只来自插件配置。

**Architecture:** 保留现有纯 Node 实现与依赖注入风格；新增平台适配层（paths/procs/web-host/notify/autostart/shortcut），共享核心（launcher 编排、状态、relay、webhook、token 提取）不变。启动器脚本是薄封装：内嵌机器参数，调用 `src/cli.mjs`。安装器（install.cmd / install.sh）只负责找运行时，向导统一用 Node 实现。

**Tech Stack:** Node.js >= 20（ESM `.mjs`）、`node --test`、bash、Windows batch（ASCII + CRLF）、Electron-as-Node（`ELECTRON_RUN_AS_NODE=1`）。

## Global Constraints

- 插件 `package.json` 的 `os` 是 `["win32","linux"]`；版本目标 `1.1.0`。
- 仓库内 `.cmd` 文件必须 ASCII + CRLF；生成的 Windows 启动器脚本同样如此；中文提示由 Node 侧输出，`.cmd` 内的前置错误信息使用英文。
- 行为配置唯一来源：`~/.dsh/launcher/report-config.json`；启动器内嵌参数只用于定位运行时与插件。
- 不引入 root 步骤；所有写操作在用户目录。
- 现有 Windows 行为不回退；现有测试套件必须全绿（重构涉及的断言可同步更新，但不降低覆盖面）。
- token 地址视为凭证：只发送到用户显式配置的通知通道。
- 每个任务结束前必须运行 `npm test` 并提交；提交信息中文。

---

### Task 1: Linux 路径解析与 DSH 探测

**Files:**
- Modify: `src/paths.mjs`
- Test: `tests/paths.test.mjs`

**Interfaces:**
- Consumes: 无。
- Produces: `resolvePaths(env?, { platform?, exists? }?)`，返回新增字段：
  - `platform: 'win32' | 'linux'`
  - `mode: 'app' | 'deb' | 'source'`
  - `exe`, `asar`, `cliJs`（app/deb）
  - `jsRuntime`（deb = exe；source = `DSH_SWITCH_NODE` 或 `node`；app = undefined）
  - `sourceRoot`, `sourceCliEntry`（source）
  - `launcherScript`（`launcherDir/dsh-start.cmd|.sh`）
- `assertInstalled(paths, exists?)`：app/deb 检查 `exe + asar`；source 检查 `sourceCliEntry`。

- [ ] **Step 1: 写失败测试**

```js
// tests/paths.test.mjs（追加）
test('Linux deb 模式：/opt 优先，jsRuntime 是应用可执行文件', () => {
  const linuxEnv = { HOME: '/home/u' }
  const present = new Set(['/opt/deepseek-harness/deepseek-harness'])
  const p = resolvePaths(linuxEnv, { platform: 'linux', exists: (t) => present.has(t) })
  assert.equal(p.mode, 'deb')
  assert.equal(p.home, '/home/u/.dsh')
  assert.equal(p.exe, '/opt/deepseek-harness/deepseek-harness')
  assert.equal(p.asar, '/opt/deepseek-harness/resources/app.asar')
  assert.equal(p.jsRuntime, '/opt/deepseek-harness/deepseek-harness')
  assert.equal(p.launcherScript, '/home/u/.dsh/launcher/dsh-start.sh')
})

test('Linux source 模式：deb 不存在时使用 DSH_SWITCH_SOURCE', () => {
  const linuxEnv = { HOME: '/home/u', DSH_SWITCH_SOURCE: '/src/dsh', DSH_SWITCH_NODE: '/src/dsh/dev_tools/.tools/node/bin/node' }
  const present = new Set(['/src/dsh/apps/cli/src/bin.ts', '/src/dsh/dev_tools/.tools/node/bin/node'])
  const p = resolvePaths(linuxEnv, { platform: 'linux', exists: (t) => present.has(t) })
  assert.equal(p.mode, 'source')
  assert.equal(p.sourceRoot, '/src/dsh')
  assert.equal(p.sourceCliEntry, '/src/dsh/apps/cli/src/bin.ts')
  assert.equal(p.jsRuntime, '/src/dsh/dev_tools/.tools/node/bin/node')
  assert.doesNotThrow(() => assertInstalled(p, (t) => present.has(t)))
})

test('Linux 源码缺失时 assertInstalled 报 dsh-not-found', () => {
  const p = resolvePaths({ HOME: '/home/u' }, { platform: 'linux', exists: () => false })
  assert.equal(p.mode, 'deb')
  assert.throws(() => assertInstalled(p, () => false), (e) => e.code === 'dsh-not-found')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -- --test-name-pattern="Linux"`（或 `node --test tests/paths.test.mjs`）
Expected: FAIL（`assert.equal(p.mode, 'deb')` 收到 undefined）

- [ ] **Step 3: 实现**

```js
// src/paths.mjs
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { LauncherError } from './errors.mjs'

const DEFAULT_LINUX_APP = '/opt/deepseek-harness/deepseek-harness'

export function resolvePaths(env = process.env, { platform = process.platform, exists = fs.existsSync } = {}) {
  if (platform === 'linux') {
    const home = env.DSH_HOME ?? path.join(env.HOME ?? os.homedir(), '.dsh')
    const launcherDir = path.join(home, 'launcher')
    const sourceRoot = String(env.DSH_SWITCH_SOURCE ?? '').trim()
    const sourceCliEntry = sourceRoot ? path.join(sourceRoot, 'apps', 'cli', 'src', 'bin.ts') : ''
    const appExe = String(env.DSH_APP ?? '').trim() || DEFAULT_LINUX_APP
    const debInstalled = exists(appExe)
    const sourceInstalled = sourceCliEntry !== '' && exists(sourceCliEntry)
    const mode = debInstalled ? 'deb' : sourceInstalled ? 'source' : 'deb'
    const jsRuntime = mode === 'source'
      ? (String(env.DSH_SWITCH_NODE ?? '').trim() || 'node')
      : appExe
    const profilesDir = path.join(home, 'profiles')
    return {
      platform, mode, user: env.USER ?? '', home, launcherDir,
      stateFile: path.join(launcherDir, 'state.json'),
      logDir: path.join(launcherDir, 'logs'),
      profilesDir,
      desktopProfile: path.join(profilesDir, 'desktop'),
      webProfile: path.join(profilesDir, 'web'),
      exe: mode === 'deb' ? appExe : undefined,
      asar: mode === 'deb' ? path.join(path.dirname(appExe), 'resources', 'app.asar') : undefined,
      cliJs: mode === 'deb'
        ? path.join(path.dirname(appExe), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
        : sourceCliEntry,
      jsRuntime, sourceRoot, sourceCliEntry,
      launcherScript: path.join(launcherDir, 'dsh-start.sh'),
    }
  }
  // Windows：保持原有字段与行为
  const user = env.USERPROFILE ?? ''
  const local = env.LOCALAPPDATA ?? path.join(user, 'AppData', 'Local')
  const home = env.DSH_HOME ?? path.join(user, '.dsh')
  const launcherDir = path.join(home, 'launcher')
  const profilesDir = path.join(home, 'profiles')
  const exe = path.join(local, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')
  const asar = path.join(path.dirname(exe), 'resources', 'app.asar')
  const cliJs = path.join(asar, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
  return {
    platform: 'win32', mode: 'app', user, home, launcherDir,
    stateFile: path.join(launcherDir, 'state.json'),
    logDir: path.join(launcherDir, 'logs'),
    profilesDir,
    desktopProfile: path.join(profilesDir, 'desktop'),
    webProfile: path.join(profilesDir, 'web'),
    exe, asar, cliJs, launcherScript: path.join(launcherDir, 'dsh-start.cmd'),
  }
}

export function assertInstalled(paths, exists = fs.existsSync) {
  if (paths.mode === 'source') {
    if (!exists(paths.sourceCliEntry)) {
      throw new LauncherError('dsh-not-found', `找不到 DSH 源码入口：${paths.sourceCliEntry}`)
    }
    return paths
  }
  if (!exists(paths.exe)) throw new LauncherError('dsh-not-found', `找不到 DeepSeek Harness：${paths.exe}`)
  if (!exists(paths.asar)) throw new LauncherError('dsh-not-found', `找不到 app.asar：${paths.asar}`)
  return paths
}
```

- [ ] **Step 4: 运行全部测试**

Run: `npm test`
Expected: PASS（原有 Windows 断言不变）

- [ ] **Step 5: 提交**

```bash
git add src/paths.mjs tests/paths.test.mjs
git commit -m "feat: 路径解析支持 Linux deb/源码模式"
```

---

### Task 2: Linux 进程与端口工具 + 平台工具选择器

**Files:**
- Create: `src/procs-linux.mjs`
- Create: `src/platform.mjs`
- Test: `tests/procs-linux.test.mjs`

**Interfaces:**
- Consumes: `paths.mode/exe/sourceRoot`（Task 1）。
- Produces（Linux，签名与 Windows 模块对齐）：
  - `listProcessesLinux({ procRoot?, readdir?, readFile? })` → `[{ pid, ppid, argv, commandLine }]`
  - `isWebHostLinux(process, paths)`、`isDesktopHostLinux(process, paths)`、`isElectronShellLinux(process, paths)`、`isRelayProcessLinux(process)`
  - `listListeningPortsLinux(pid, { run? })` → `[port]`
  - `killTreeLinux(pid, { force?, timeoutMs?, kill?, sleep? })` → `{ killed: true, forced }`
- `createProcessTools({ platform })` → `{ listProcesses, killTree, listListeningPorts, isWebHost, isDesktopHost, isElectronShell, isRelayProcess, collectDescendants }`（`collectDescendants` 复用 Windows 模块的纯函数）。

- [ ] **Step 1: 写失败测试（fixtures）**

```js
// tests/procs-linux.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isDesktopHostLinux, isElectronShellLinux, isRelayProcessLinux, isWebHostLinux,
  listListeningPortsLinux, listProcessesLinux, parseCmdline,
} from '../src/procs-linux.mjs'
import { createProcessTools } from '../src/platform.mjs'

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
  assert.equal(list[0].ppid, 1)
  assert.match(list[0].commandLine, /cli\.js web/)
})

test('web host 与 GUI 的识别', () => {
  assert.equal(isWebHostLinux({ commandLine: 'x /opt/deepseek-harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js web --host 127.0.0.1' }, paths), true)
  assert.equal(isWebHostLinux({ commandLine: 'node --import tsx/esm /src/dsh/apps/cli/src/bin.ts web' }, paths), true)
  assert.equal(isDesktopHostLinux({ commandLine: 'x .../dsh-desktop-host/lib/index.js /home/u/.dsh/profiles/desktop' }, paths), true)
  assert.equal(isElectronShellLinux({ commandLine: '/opt/deepseek-harness/deepseek-harness --no-sandbox' }, paths), true)
  assert.equal(isElectronShellLinux({ commandLine: '/opt/deepseek-harness/deepseek-harness --expose-internals .../cli.js web' }, paths), false)
})

test('listListeningPortsLinux 从 ss 输出中按 pid 取端口', async () => {
  const output = 'State Recv-Q Send-Q Local Address:Port Peer Address:Port Process\n'
    + 'LISTEN 0 511 127.0.0.1:3080 0.0.0.0:* users:(("node",pid=10,fd=18))\n'
    + 'LISTEN 0 511 192.168.0.2:3081 0.0.0.0:* users:(("node",pid=11,fd=19))\n'
  const ports = await listListeningPortsLinux(10, { run: async () => ({ stdout: output }) })
  assert.deepEqual(ports, [3080])
})

test('createProcessTools 按平台选择实现', () => {
  assert.equal(createProcessTools({ platform: 'linux' }).isWebHost, isWebHostLinux)
  assert.equal(typeof createProcessTools({ platform: 'win32' }).isWebHost, 'function')
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/procs-linux.test.mjs`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

```js
// src/procs-linux.mjs
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { relayScriptFile } from './procs.mjs'

export function parseCmdline(buffer) {
  return String(buffer).split('\0').filter(Boolean)
}

export async function listProcessesLinux({
  procRoot = '/proc', readdir = fs.readdir, readFile = fs.readFile,
} = {}) {
  const processes = []
  for (const name of await readdir(procRoot)) {
    if (!/^\d+$/.test(name)) continue
    const dir = path.join(procRoot, name)
    let status, cmdline
    try {
      status = await readFile(path.join(dir, 'status'), 'utf8')
      cmdline = await readFile(path.join(dir, 'cmdline'))
    } catch { continue }
    const ppid = Number(/^PPid:\s+(\d+)/m.exec(status)?.[1] ?? 0)
    const argv = parseCmdline(cmdline)
    processes.push({ pid: Number(name), ppid, argv, commandLine: argv.join(' ') })
  }
  return processes
}

const slash = (value) => String(value ?? '').replaceAll('\\', '/')

export function isWebHostLinux(process, paths) {
  const line = slash(process.commandLine)
  const deb = line.includes('dsh-desktop-host/lib/cli.js') && /(^|\s)web(\s|$)/.test(line)
  const source = line.includes('apps/cli/src/bin.ts') && /(^|\s)web(\s|$)/.test(line)
  return deb || source
}

export function isDesktopHostLinux(process) {
  return slash(process.commandLine).includes('dsh-desktop-host/lib/index.js')
}

export function isElectronShellLinux(process, paths) {
  const line = slash(process.commandLine)
  return line.startsWith(slash(paths.exe))
    && !line.includes('--expose-internals')
    && !line.includes('dsh-desktop-host/lib/cli.js')
}

export function isRelayProcessLinux(process) {
  return slash(process.commandLine).includes(slash(relayScriptFile))
}

export async function listListeningPortsLinux(pid, { run = defaultRun } = {}) {
  const { stdout } = await run(['-ltnp'])
  const ports = []
  for (const line of String(stdout ?? '').split('\n')) {
    if (!line.includes(`pid=${pid},`)) continue
    const match = /:(\d+)\s+\S+\s+users:/.exec(line)
    if (match) ports.push(Number(match[1]))
  }
  return ports
}

function defaultRun(args) {
  return new Promise((resolve, reject) => {
    execFile('ss', args, { maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error); else resolve({ stdout })
    })
  })
}

export async function killTreeLinux(pid, {
  force = false, timeoutMs = 0, kill = process.kill,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  try { kill(Number(pid), force ? 'SIGKILL' : 'SIGTERM') } catch (error) {
    if (error?.code === 'ESRCH') return { killed: true, forced: force }
    throw error
  }
  if (force || timeoutMs <= 0) return { killed: true, forced: force }
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { kill(Number(pid), 0) } catch { return { killed: true, forced: false } }
    await sleep(100)
  }
  try { kill(Number(pid), 'SIGKILL') } catch { /* already gone */ }
  return { killed: true, forced: true }
}
```

```js
// src/platform.mjs
import * as win from './procs.mjs'
import * as linux from './procs-linux.mjs'

export function createProcessTools({ platform = process.platform } = {}) {
  if (platform === 'linux') {
    return {
      listProcesses: linux.listProcessesLinux,
      killTree: linux.killTreeLinux,
      listListeningPorts: linux.listListeningPortsLinux,
      isWebHost: linux.isWebHostLinux,
      isDesktopHost: linux.isDesktopHostLinux,
      isElectronShell: linux.isElectronShellLinux,
      isRelayProcess: linux.isRelayProcessLinux,
      collectDescendants: win.collectDescendants,
    }
  }
  return {
    listProcesses: win.listProcesses,
    killTree: win.killTree,
    listListeningPorts: win.listListeningPorts,
    isWebHost: win.isWebHost,
    isDesktopHost: win.isDesktopHost,
    isElectronShell: win.isElectronShell,
    isRelayProcess: win.isRelayProcess,
    collectDescendants: win.collectDescendants,
  }
}
```

- [ ] **Step 4: 运行测试**

Run: `node --test tests/procs-linux.test.mjs && npm test`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/procs-linux.mjs src/platform.mjs tests/procs-linux.test.mjs
git commit -m "feat: 新增 Linux 进程/端口探测与平台工具选择"
```

---

### Task 3: Web host / GUI 启动抽象

**Files:**
- Create: `src/webinvoke.mjs`
- Modify: `src/web.mjs`（`spawnWebHost` 接受调用描述）
- Modify: `src/launcher.mjs`（`spawnShell` 使用 GUI 调用）
- Test: `tests/webinvoke.test.mjs`

**Interfaces:**
- Produces：`buildWebInvocation({ paths, port, addresses?, host? })` → `{ command, args, env, cwd }`；`buildGuiInvocation({ paths })` → 同上；源码模式 GUI 抛 `LauncherError('gui-unsupported')`。
- `spawnWebHost({ invocation, logFile, spawnImpl? })` 保持 detached 与日志重定向。

- [ ] **Step 1: 写失败测试**

```js
// tests/webinvoke.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildGuiInvocation, buildWebInvocation } from '../src/webinvoke.mjs'

const debPaths = {
  mode: 'deb', exe: '/opt/deepseek-harness/deepseek-harness',
  cliJs: '/opt/deepseek-harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js',
}
const sourcePaths = {
  mode: 'source', jsRuntime: '/usr/bin/node',
  sourceCliEntry: '/src/dsh/apps/cli/src/bin.ts', sourceRoot: '/src/dsh',
}

test('deb 模式复用 Windows 的 exe+asar 形式并设置 ELECTRON_RUN_AS_NODE', () => {
  const call = buildWebInvocation({ paths: debPaths, port: 3080, addresses: ['192.168.0.2'] })
  assert.equal(call.command, debPaths.exe)
  assert.deepEqual(call.args.slice(0, 4), ['--expose-internals', debPaths.cliJs, 'web', '--host'])
  assert.ok(call.args.includes('--trusted-host'))
  assert.equal(call.env.ELECTRON_RUN_AS_NODE, '1')
})

test('source 模式用 node + tsx 运行 bin.ts', () => {
  const call = buildWebInvocation({ paths: sourcePaths, port: 3081 })
  assert.equal(call.command, '/usr/bin/node')
  assert.deepEqual(call.args.slice(0, 4), ['--import', 'tsx/esm', sourcePaths.sourceCliEntry, 'web'])
  assert.equal(call.cwd, '/src/dsh')
})

test('GUI：deb 直接启动，source 明确拒绝', () => {
  assert.equal(buildGuiInvocation({ paths: debPaths }).args.length, 0)
  assert.throws(() => buildGuiInvocation({ paths: sourcePaths }), (e) => e.code === 'gui-unsupported')
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/webinvoke.test.mjs`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

```js
// src/webinvoke.mjs
import { LauncherError } from './errors.mjs'

export function buildWebInvocation({ paths, port, addresses = [], host = '127.0.0.1' }) {
  const args = ['web', '--host', host, '--port', String(port), '--no-open',
    ...addresses.flatMap((address) => ['--trusted-host', `${address}:${port}`])]
  if (paths.mode === 'source') {
    return {
      command: paths.jsRuntime,
      args: ['--import', 'tsx/esm', paths.sourceCliEntry, ...args],
      cwd: paths.sourceRoot,
      env: { ...process.env },
    }
  }
  return {
    command: paths.exe,
    args: ['--expose-internals', paths.cliJs, ...args],
    cwd: undefined,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  }
}

export function buildGuiInvocation({ paths }) {
  if (paths.mode === 'source') {
    throw new LauncherError('gui-unsupported', '源码模式请用 pnpm run start:desktop 启动桌面客户端')
  }
  return { command: paths.exe, args: [], cwd: undefined, env: { ...process.env } }
}
```

`src/web.mjs` 中新增并替换：

```js
export function spawnWebHost({ invocation, logFile, spawnImpl = spawn }) {
  const out = logFile ? fs.openSync(logFile, 'w') : 'ignore'
  try {
    const child = spawnImpl(invocation.command, invocation.args, {
      cwd: invocation.cwd,
      env: invocation.env,
      windowsHide: true,
      detached: true,
      stdio: ['ignore', out, out],
    })
    child.unref?.()
    return child
  } finally {
    if (typeof out === 'number') fs.closeSync(out)
  }
}
```

`startWeb` 内部改为 `spawnProcess({ paths, args, logFile })` 的调用点替换为 `spawnProcess({ invocation: buildWebInvocation({ paths, port, addresses }), logFile })`；`launcher.spawnShell` 改为使用 `buildGuiInvocation`（源码模式抛错由上层中文提示）。

- [ ] **Step 4: 运行测试**

Run: `npm test`
Expected: PASS（`web.test.mjs` 的 `buildWebArgs` 断言保持）

- [ ] **Step 5: 提交**

```bash
git add src/webinvoke.mjs src/web.mjs src/launcher.mjs tests/webinvoke.test.mjs
git commit -m "feat: 抽象 Web/GUI 启动调用，支持 Linux deb 与源码模式"
```

---

### Task 4: Linux 通知适配

**Files:**
- Create: `src/notify-linux.mjs`
- Modify: `src/cli.mjs`（通知依赖按平台注入）
- Test: `tests/notify-linux.test.mjs`

**Interfaces:**
- Produces:
  - `detectTool(names, { whichFn? })` → 第一个可用命令名或 null
  - `openBrowserLinux({ url, spawnProcess?, whichFn? })`、`copyToClipboardLinux(...)`、`showDialogLinux(...)`，失败抛 `LauncherError('notify-unavailable')`
- 现有 `reportSwitch` 已逐通道 try/catch（`src/report.mjs`），无需修改；测试固定该行为。

- [ ] **Step 1: 写失败测试**

```js
// tests/notify-linux.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyToClipboardLinux, detectTool, openBrowserLinux, showDialogLinux } from '../src/notify-linux.mjs'
import { reportSwitch } from '../src/report.mjs'

test('按优先级挑命令', () => {
  assert.equal(detectTool(['wl-copy', 'xclip'], { whichFn: (n) => n === 'xclip' }), 'xclip')
  assert.equal(detectTool(['zenity'], { whichFn: () => false }), null)
})

test('openBrowser 使用 xdg-open', () => {
  const calls = []
  openBrowserLinux({ url: 'http://h', whichFn: () => true, spawnProcess: (c, a) => { calls.push([c, a]); return { unref() {} } } })
  assert.deepEqual(calls[0], ['xdg-open', ['http://h']])
})

test('缺少工具时抛出可读错误', () => {
  assert.throws(() => showDialogLinux({ url: 'u', whichFn: () => false }), (e) => e.code === 'notify-unavailable')
})

test('一个通道失败不影响 webhook', async () => {
  const sent = []
  const logs = []
  await reportSwitch({
    config: { report: { browser: true, clipboard: true, dialog: true, webhook: true }, webhook: { url: 'http://x', template: '{"url":"{url}"}' } },
    info: { url: 'u', token: 't', port: 1, target: 'web' },
    open: () => { throw new Error('无浏览器') },
    copy: () => { throw new Error('无剪贴板') },
    dialog: () => { throw new Error('无弹窗') },
    send: async (args) => { sent.push(args) },
    log: (line) => logs.push(line),
  })
  assert.equal(sent.length, 1)
  assert.equal(logs.length, 3)
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/notify-linux.test.mjs`
Expected: FAIL（模块/行为缺失）

- [ ] **Step 3: 实现**

```js
// src/notify-linux.mjs
import { execFileSync, spawn } from 'node:child_process'
import { LauncherError } from './errors.mjs'

export function detectTool(names, { whichFn = defaultWhich } = {}) {
  for (const name of names) if (whichFn(name)) return name
  return null
}

function defaultWhich(name) {
  try {
    execFileSync('sh', ['-c', `command -v ${name}`], { stdio: 'ignore' })
    return true
  } catch { return false }
}

function runDetached(command, args, { spawnProcess = spawn } = {}) {
  const child = spawnProcess(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
  child.unref?.()
  return { pid: child.pid }
}

export function openBrowserLinux({ url, whichFn, spawnProcess } = {}) {
  if (!detectTool(['xdg-open'], { whichFn })) throw new LauncherError('notify-unavailable', '未找到 xdg-open')
  return runDetached('xdg-open', [String(url)], { spawnProcess })
}

export function copyToClipboardLinux({ url, whichFn, spawnProcess = spawn } = {}) {
  const tool = detectTool(['wl-copy', 'xclip', 'xsel'], { whichFn })
  if (!tool) throw new LauncherError('notify-unavailable', '未找到剪贴板工具（wl-copy/xclip/xsel）')
  const args = tool === 'wl-copy' ? [] : tool === 'xclip' ? ['-selection', 'clipboard'] : ['--clipboard', '--input']
  const child = spawnProcess(tool, args, { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })
  child.stdin?.end(String(url))
  child.unref?.()
  return { pid: child.pid }
}

export function showDialogLinux({ url, whichFn, spawnProcess } = {}) {
  const tool = detectTool(['zenity', 'kdialog'], { whichFn })
  if (!tool) throw new LauncherError('notify-unavailable', '未找到弹窗工具（zenity/kdialog）')
  const args = tool === 'zenity'
    ? ['--info', '--title=DSH 外壳切换', `--text=浏览器 Web 已启动。\n\n${url}`]
    : ['--title', 'DSH 外壳切换', '--msgbox', `浏览器 Web 已启动。\n\n${url}`]
  return runDetached(tool, args, { spawnProcess })
}
```

`src/cli.mjs` 中按平台选择通知实现（Linux 用上述函数，Windows 沿用 `web.mjs`）：在 `runReport` 的默认依赖处按 `paths.platform` 选择 `openBrowser`/`copyToClipboard`/`showUrlDialog`，测试注入不变。

- [ ] **Step 4: 运行测试**

Run: `node --test tests/notify-linux.test.mjs && npm test`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/notify-linux.mjs src/cli.mjs tests/notify-linux.test.mjs
git commit -m "feat: Linux 通知通道与工具探测"
```

---

### Task 5: Linux profile 联接（symlink）

**Files:**
- Modify: `setup/cutover.mjs`
- Test: `tests/cutover.test.mjs`

**Interfaces:**
- `applyCutover({ profilesDir, now?, detect?, platform?, fsImpl? })`：Windows 用 `'junction'`，Linux 用 `'dir'`；`normalize()` 在 Linux 不再小写、只把分隔符统一为 `/`；步骤名由 `create-junction` 改为 `create-link`（同步更新测试）。

- [ ] **Step 1: 写失败测试**

```js
// tests/cutover.test.mjs（追加）
test('Linux 用 symlink 建立并验证 web → desktop', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'cutover-'))
  const profilesDir = path.join(base, 'profiles')
  await fs.mkdir(path.join(profilesDir, 'desktop'), { recursive: true })
  await fs.mkdir(path.join(profilesDir, 'web'), { recursive: true })
  const plan = await applyCutover({ profilesDir, platform: 'linux', now: 'T' })
  assert.equal(plan.backupPath, path.join(profilesDir, 'web.bak-T'))
  assert.equal((await fs.lstat(path.join(profilesDir, 'web'))).isSymbolicLink(), true)
  await verifyCutover({ profilesDir })
  await revertCutover({ profilesDir, backupPath: plan.backupPath })
  assert.equal((await fs.lstat(path.join(profilesDir, 'web'))).isDirectory(), true)
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/cutover.test.mjs`
Expected: FAIL（仍用 junction，Linux 下创建失败或步骤名不符）

- [ ] **Step 3: 实现**

```js
// setup/cutover.mjs
function normalize(value, platform = process.platform) {
  const text = String(value ?? '').replaceAll('\\', '/')
  return platform === 'win32' ? text.toLowerCase() : text
}
// 所有 normalize 调用传入当前 platform（verifyCutover 增加参数）
export async function applyCutover({ profilesDir, now, detect = async () => null, platform = process.platform }) {
  const plan = await planCutover({ profilesDir, now, platform })
  if (plan.steps.length === 0) return plan
  if (await detect() !== null) throw new Error('请先关闭桌面客户端与 Web 外壳，再建立联接')
  const web = path.join(profilesDir, 'web')
  if (plan.steps.includes('rename-backup')) await fs.rename(web, plan.backupPath)
  await fs.symlink(path.join(profilesDir, 'desktop'), web, platform === 'win32' ? 'junction' : 'dir')
  await verifyCutover({ profilesDir, platform })
  return plan
}
// planCutover 的步骤名改为 'create-link'
```

- [ ] **Step 4: 运行测试**

Run: `node --test tests/cutover.test.mjs && npm test`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add setup/cutover.mjs tests/cutover.test.mjs
git commit -m "feat: Linux 使用 symlink 完成 profile 联接并保持回滚语义"
```

---

### Task 6: 无窗口初始化 desktop profile

**Files:**
- Create: `src/desktop-profile.mjs`
- Test: `tests/desktop-profile.test.mjs`

**Interfaces:**
- `ensureDesktopProfile({ paths, exists?, run? })` → `{ created: boolean }`；`run` 形如 `(command, args, options) => { code, stdout, stderr }`（同步）。
- deb/app：`ELECTRON_RUN_AS_NODE=1 <exe> -e <code>`；source：`<jsRuntime> --import tsx/esm -e <code>`，`cwd=sourceRoot`。
- `<code>` 固定为：

```js
const { initProfile } = require(<appBoot>)
const { PROFILE_TEMPLATES } = require(<bundles>)
initProfile(<desktopProfile>, [...PROFILE_TEMPLATES.web.bundles, '@deepseek-ai/dsh-desktop-host'])
```

- [ ] **Step 1: 写失败测试**

```js
// tests/desktop-profile.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureDesktopProfile } from '../src/desktop-profile.mjs'

const debPaths = {
  mode: 'deb', exe: '/opt/app', desktopProfile: '/h/profiles/desktop',
  asar: '/opt/resources/app.asar',
}
test('已初始化时不执行任何命令', () => {
  const calls = []
  const result = ensureDesktopProfile({ paths: debPaths, exists: () => true, run: (...a) => calls.push(a) })
  assert.deepEqual(result, { created: false })
  assert.equal(calls.length, 0)
})

test('deb 模式调用应用自带 initProfile，bundle 含 desktop-host', () => {
  const calls = []
  ensureDesktopProfile({
    paths: debPaths, exists: () => false,
    run: (command, args, options) => { calls.push({ command, args, options }); return { code: 0, stdout: '', stderr: '' } },
  })
  const call = calls[0]
  assert.equal(call.command, '/opt/app')
  assert.equal(call.options.env.ELECTRON_RUN_AS_NODE, '1')
  const code = call.args[1]
  assert.match(code, /initProfile/)
  assert.match(code, /@deepseek-ai\/dsh-desktop-host/)
})

test('初始化失败抛出可读错误', () => {
  assert.throws(() => ensureDesktopProfile({
    paths: debPaths, exists: () => false,
    run: () => ({ code: 1, stdout: '', stderr: 'boom' }),
  }), /desktop profile 初始化失败.*boom/)
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/desktop-profile.test.mjs`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

```js
// src/desktop-profile.mjs
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

function defaultRun(command, args, options) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  return { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

export function ensureDesktopProfile({ paths, exists = fs.existsSync, run = defaultRun }) {
  if (exists(path.join(paths.desktopProfile, 'package.json'))) return { created: false }
  const modulesRoot = paths.mode === 'source'
    ? path.join(paths.sourceRoot, 'node_modules')
    : path.join(paths.asar, 'dsh', 'node_modules')
  const appBoot = path.join(modulesRoot, '@deepseek-ai', 'dsh-app-boot')
  const bundles = path.join(modulesRoot, '@deepseek-ai', 'dsh-official-bundles')
  const code = `const { initProfile } = require(${JSON.stringify(appBoot)})\n`
    + `const { PROFILE_TEMPLATES } = require(${JSON.stringify(bundles)})\n`
    + `initProfile(${JSON.stringify(paths.desktopProfile)}, [...PROFILE_TEMPLATES.web.bundles, '@deepseek-ai/dsh-desktop-host'])\n`
  const invocation = paths.mode === 'source'
    ? { command: paths.jsRuntime, args: ['--import', 'tsx/esm', '-e', code], options: { cwd: paths.sourceRoot } }
    : { command: paths.exe, args: ['-e', code], options: { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } } }
  const result = run(invocation.command, invocation.args, invocation.options)
  if (result.code !== 0) {
    throw new Error(`desktop profile 初始化失败（退出码 ${result.code}）：${result.stderr || result.stdout}`)
  }
  return { created: true }
}
```

- [ ] **Step 4: 运行测试**

Run: `node --test tests/desktop-profile.test.mjs && npm test`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/desktop-profile.mjs tests/desktop-profile.test.mjs
git commit -m "feat: 无窗口初始化 desktop profile"
```

---

### Task 7: 启动器脚本生成

**Files:**
- Create: `src/launcher-script.mjs`
- Test: `tests/launcher-script.test.mjs`

**Interfaces:**
- `renderLauncherScript({ platform, pluginDir, mode, jsRuntime, sourceRoot })` → 字符串。
- `writeLauncherScript({ file, content, platform, fsImpl? })`：Linux `chmod 0755`；Windows 写入 CRLF。
- Linux 模板要点：`#!/bin/sh`、参数段、自检（运行时/插件/配置存在性）、`ELECTRON_RUN_AS_NODE=1`（deb）、`exec "$JS_RUNTIME" "$PLUGIN_DIR/src/cli.mjs" "${1:-menu}"`。
- Windows 模板要点：ASCII + CRLF、`%~dp0` 无关、`%*` 传参、`if "%~1"=="" (run menu + pause)`；错误信息英文。

- [ ] **Step 1: 写失败测试**

```js
// tests/launcher-script.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { renderLauncherScript, writeLauncherScript } from '../src/launcher-script.mjs'

test('Linux 脚本包含参数段、自检与菜单默认值', () => {
  const text = renderLauncherScript({
    platform: 'linux', pluginDir: '/home/u/dsh-shell-switch', mode: 'deb',
    jsRuntime: '/opt/deepseek-harness/deepseek-harness', sourceRoot: '',
  })
  assert.match(text, /^#!\/bin\/sh/)
  assert.match(text, /PLUGIN_DIR='\/home\/u\/dsh-shell-switch'/)
  assert.match(text, /ELECTRON_RUN_AS_NODE=1/)
  assert.match(text, /if \[ "\$#" -eq 0 \]/)
  assert.match(text, /"\$@"/)
  assert.match(text, /请重跑安装器|reinstall/)
})

test('Windows 脚本为 ASCII + CRLF，且菜单时 pause', () => {
  const text = renderLauncherScript({
    platform: 'win32', pluginDir: 'C:\\Users\\u\\dsh-shell-switch', mode: 'app',
    jsRuntime: 'C:\\Program Files\\DeepSeek\\DeepSeek Harness.exe', sourceRoot: '',
  })
  assert.ok([...text].every((ch) => ch.charCodeAt(0) < 128))
  assert.ok(text.includes('\r\n'))
  assert.match(text, /pause/i)
  assert.match(text, /ELECTRON_RUN_AS_NODE/)
})

test('写入 Linux 脚本后带可执行位', async () => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'launcher-'))
  const file = path.join(dir, 'dsh-start.sh')
  const text = renderLauncherScript({ platform: 'linux', pluginDir: '/p', mode: 'source', jsRuntime: '/usr/bin/node', sourceRoot: '/s' })
  await writeLauncherScript({ file, content: text, platform: 'linux' })
  assert.equal((await fs.promises.stat(file)).mode & 0o777, 0o755)
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/launcher-script.test.mjs`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

```js
// src/launcher-script.mjs
import fs from 'node:fs/promises'

const shQuote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`

export function renderLauncherScript({ platform, pluginDir, mode, jsRuntime, sourceRoot = '' }) {
  if (platform === 'linux') {
    return `#!/bin/sh
# 由 dsh-shell-switch 安装器生成；机器相关参数可手工修改。
# 行为配置见 ~/.dsh/launcher/report-config.json。
PLUGIN_DIR=${shQuote(pluginDir)}
DSH_MODE=${shQuote(mode)}
JS_RUNTIME=${shQuote(jsRuntime)}
DSH_SOURCE_ROOT=${shQuote(sourceRoot)}
if [ ! -x "$JS_RUNTIME" ]; then
  echo "运行时不存在：$JS_RUNTIME，请重跑安装器" >&2
  exit 1
fi
if [ ! -f "$PLUGIN_DIR/src/cli.mjs" ]; then
  echo "插件不存在：$PLUGIN_DIR，请重跑安装器" >&2
  exit 1
fi
if [ "$#" -eq 0 ]; then
  set -- menu
fi
if [ "$DSH_MODE" = "deb" ] || [ "$DSH_MODE" = "app" ]; then
  ELECTRON_RUN_AS_NODE=1 exec "$JS_RUNTIME" "$PLUGIN_DIR/src/cli.mjs" "$@"
fi
exec "$JS_RUNTIME" "$PLUGIN_DIR/src/cli.mjs" "$@"
`
  }
  const quote = (value) => `set "${value}"`
  const lines = [
    '@echo off',
    'setlocal',
    `set "PLUGIN_DIR=${pluginDir}"`,
    `set "DSH_MODE=${mode}"`,
    `set "JS_RUNTIME=${jsRuntime}"`,
    `set "DSH_SOURCE_ROOT=${sourceRoot}"`,
    'if not exist "%JS_RUNTIME%" (',
    '  echo Runtime not found: %JS_RUNTIME%',
    '  echo Re-run the installer to regenerate this launcher.',
    '  pause',
    '  exit /b 1',
    ')',
    'if not exist "%PLUGIN_DIR%\\src\\cli.mjs" (',
    '  echo Plugin not found: %PLUGIN_DIR%',
    '  echo Re-run the installer to regenerate this launcher.',
    '  pause',
    '  exit /b 1',
    ')',
    'set "ELECTRON_RUN_AS_NODE=1"',
    'if "%~1"=="" (',
    '  "%JS_RUNTIME%" "%PLUGIN_DIR%\\src\\cli.mjs" menu',
    '  pause',
    ') else (',
    '  "%JS_RUNTIME%" "%PLUGIN_DIR%\\src\\cli.mjs" %*',
    ')',
    'exit /b %ERRORLEVEL%',
    '',
  ]
  return lines.join('\r\n')
}

export async function writeLauncherScript({ file, content, platform, fsImpl = fs }) {
  await fsImpl.mkdir(path.dirname(file), { recursive: true })
  await fsImpl.writeFile(file, content, 'utf8')
  if (platform !== 'win32') await fsImpl.chmod(file, 0o755)
  return file
}
```

（文件头部需要 `import path from 'node:path'`。）

- [ ] **Step 4: 运行测试**

Run: `node --test tests/launcher-script.test.mjs && npm test`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/launcher-script.mjs tests/launcher-script.test.mjs
git commit -m "feat: 生成 Windows/Linux 启动器脚本"
```

---

### Task 8: 开机自启模块

**Files:**
- Create: `src/autostart.mjs`
- Test: `tests/autostart.test.mjs`

**Interfaces:**
- `autostartFile({ platform, home, env })` → Linux `~/.config/autostart/dsh-shell-switch-web.desktop`；Windows `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\DSH Web.lnk`。
- `registerAutoStart({ platform, home, env, scriptPath, run?, fs? })`、`unregisterAutoStart(...)`、`autostartStatus(...)`。
- Linux 内容：`Terminal=false`、`Exec=<script> web`、`X-GNOME-Autostart-enabled=true`。
- Windows：注入 `run(command,args)` 执行 PowerShell（WScript.Shell，`Arguments='web'`，`WindowStyle=7`）。

- [ ] **Step 1: 写失败测试**

```js
// tests/autostart.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { autostartFile, registerAutoStart, unregisterAutoStart } from '../src/autostart.mjs'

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
})

test('unregister 删除对应文件', async () => {
  const removed = []
  await unregisterAutoStart({
    platform: 'linux', home: '/home/u', env: {},
    fsImpl: { rm: async (f) => removed.push(f) },
  })
  assert.equal(removed[0], '/home/u/.config/autostart/dsh-shell-switch-web.desktop')
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/autostart.test.mjs`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

```js
// src/autostart.mjs
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

export function autostartFile({ platform, home, env }) {
  if (platform === 'linux') return path.join(home, '.config', 'autostart', 'dsh-shell-switch-web.desktop')
  return path.join(env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'DSH Web.lnk')
}

function desktopEntry(scriptPath) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=DSH Web 自启',
    `Exec=${scriptPath} web`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n')
}

function defaultRun(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true })
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || `${command} 退出码 ${result.status}`)
}

function shortcutScript(file, scriptPath) {
  return `$s=(New-Object -ComObject WScript.Shell).CreateShortcut(${JSON.stringify(file)});`
    + `$s.TargetPath=${JSON.stringify(scriptPath)};$s.Arguments='web';$s.WindowStyle=7;$s.Save()`
}

export async function registerAutoStart({ platform, home, env, scriptPath, run = defaultRun, fsImpl = fs }) {
  const file = autostartFile({ platform, home, env })
  if (platform === 'linux') {
    await fsImpl.mkdir(path.dirname(file), { recursive: true })
    await fsImpl.writeFile(file, desktopEntry(scriptPath), 'utf8')
    return file
  }
  run('powershell.exe', ['-NoProfile', '-Command', shortcutScript(file, scriptPath)])
  return file
}

export async function unregisterAutoStart({ platform, home, env, run = defaultRun, fsImpl = fs }) {
  const file = autostartFile({ platform, home, env })
  if (platform === 'linux') { await fsImpl.rm(file, { force: true }); return file }
  run('powershell.exe', ['-NoProfile', '-Command', `Remove-Item -LiteralPath ${JSON.stringify(file)} -Force -ErrorAction SilentlyContinue`])
  return file
}

export async function autostartStatus({ platform, home, env, fsImpl = fs }) {
  const file = autostartFile({ platform, home, env })
  try { await fsImpl.access(file); return true } catch { return false }
}
```

- [ ] **Step 4: 运行测试**

Run: `node --test tests/autostart.test.mjs && npm test`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/autostart.mjs tests/autostart.test.mjs
git commit -m "feat: 跨平台开机自启注册与卸载"
```

---

### Task 9: 菜单与 CLI 命令扩展

**Files:**
- Modify: `src/cli.mjs`
- Test: `tests/cli.test.mjs`

**Interfaces:**
- `parseArgs` 增加命令：`restart`、`autostart on|off`、`launcher generate`；返回 `{ command, action, force, now, json }`（`action` 对大部分命令为 null）。
- `renderMenu()` 返回 8 项；`promptChoice` 映射 `1..8`，`exit` 结束。
- `restart`：检测当前外壳（`detectCurrent`）；存在则停止后以同目标启动，不存在则启动 `web`。
- 菜单循环：`menu` 命令循环执行，直到 `exit`。

- [ ] **Step 1: 写失败测试**

```js
// tests/cli.test.mjs（追加/更新）
test('新命令与动作解析', () => {
  assert.deepEqual(parseArgs(['restart']), { command: 'restart', action: null, force: false, now: false, json: false })
  assert.deepEqual(parseArgs(['autostart', 'on']), { command: 'autostart', action: 'on', force: false, now: false, json: false })
  assert.throws(() => parseArgs(['autostart']), (e) => e.code === 'bad-args')
  assert.throws(() => parseArgs(['launcher']), (e) => e.code === 'bad-args')
})

test('菜单包含 8 项', () => {
  const menu = renderMenu()
  for (const [index, pattern] of [[1, /客户端/], [2, /Web/], [3, /状态/], [4, /停止/], [5, /重启/], [6, /注册.*自启/], [7, /卸载.*自启/], [8, /退出/]]) {
    assert.match(menu, new RegExp(`${index}\\).*`))
  }
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/cli.test.mjs`
Expected: FAIL（新命令不识别/菜单缺项）

- [ ] **Step 3: 实现**

```js
// src/cli.mjs（关键改动）
const COMMANDS = ['menu', 'client', 'web', 'status', 'stop', 'restart', 'autostart', 'launcher']

export function parseArgs(argv = []) {
  let force = false
  let now = false
  let json = false
  const positional = []
  for (const arg of argv) {
    if (arg === '--force') force = true
    else if (arg === '--now') now = true
    else if (arg === '--json') json = true
    else positional.push(arg)
  }
  const [command = 'menu', action = null] = positional
  if (!COMMANDS.includes(command)) {
    throw new LauncherError('bad-args', `未知命令：${command}。可用：${COMMANDS.join(' / ')}`)
  }
  if (command === 'autostart' && !['on', 'off'].includes(action)) {
    throw new LauncherError('bad-args', '用法：autostart on|off')
  }
  if (command === 'launcher' && action !== 'generate') {
    throw new LauncherError('bad-args', '用法：launcher generate')
  }
  return { command, action, force, now, json }
}

export function renderMenu() {
  return [
    'DSH 外壳切换器',
    '',
    '  1) 启动 GUI',
    '  2) 启动 WEB 服务',
    '  3) 查看当前运行状态',
    '  4) 停止当前服务',
    '  5) 重启当前服务',
    '  6) 注册开机自启（WEB）',
    '  7) 卸载开机自启（WEB）',
    '  8) 退出',
    '',
    '选择 [1-8]：',
  ].join('\n')
}

const CHOICES = { 1: 'client', 2: 'web', 3: 'status', 4: 'stop', 5: 'restart', 6: 'autostart-on', 7: 'autostart-off', 8: 'exit' }

async function promptChoice() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    for (;;) {
      const answer = (await rl.question(renderMenu())).trim()
      if (CHOICES[answer]) return CHOICES[answer]
    }
  } finally {
    rl.close()
  }
}

async function restartCurrent(ctx) {
  const current = await detectCurrent({ paths: ctx.paths })
  if (current) await stopCurrent(ctx)
  return startTarget(current ?? 'web', ctx)
}

async function dispatch(choice, ctx) {
  if (choice === 'status') return runStatus(ctx)
  if (choice === 'stop') return quitWithStatus(await stopCurrent(ctx))
  if (choice === 'restart') return quitWithStatus(await restartCurrent(ctx))
  if (choice === 'autostart-on' || choice === 'autostart-off') {
    return runAutostart(choice === 'autostart-on' ? 'on' : 'off', ctx)
  }
  return quitWithStatus(await startTarget(choice, ctx))
}

// run() 内：
if (command === 'menu') {
  for (;;) {
    const choice = await promptChoice()
    if (choice === 'exit') return 0
    const code = await dispatch(choice, ctx)
    if (code !== 0) return code
  }
}
```

`runAutostart` 调用 Task 8 的模块（`platform: paths.platform`、`home: process.env.HOME ?? os.homedir()`（OS 用户主目录，不是 DSH home）、`env: process.env`、`scriptPath: paths.launcherScript`），并输出 `已注册/已卸载自启`。
`launcher generate` 调用 Task 7 的 `writeLauncherScript`，参数：`file: paths.launcherScript`、`content: renderLauncherScript({ platform: paths.platform, pluginDir: path.resolve(import.meta.dirname, '..'), mode: paths.mode, jsRuntime: paths.jsRuntime ?? process.execPath, sourceRoot: paths.sourceRoot ?? '' })`，输出生成路径。

以上 `dispatch` 引用的辅助函数由现有 `run()` 分支原样抽取，签名与返回值固定：

```js
async function startTarget(target, ctx) {
  // 现有 run() 中 switchWithConsent(...) 启动分支原样搬入；成功返回 0。
}
async function stopCurrent(ctx) {
  // 现有 run() 的 stop 分支原样搬入；成功返回 0，失败返回 1。
}
async function runStatus(ctx) {
  const info = await status({ paths: ctx.paths, state: ctx.state })
  ctx.write(ctx.json ? JSON.stringify(statusJson(info)) : statusLine(info))
  return 0
}
async function runAutostart(mode, ctx) {
  if (mode === 'on') await registerAutoStart({ platform: ctx.paths.platform, home: process.env.HOME ?? os.homedir(), env: process.env, scriptPath: ctx.paths.launcherScript })
  else await unregisterAutoStart({ platform: ctx.paths.platform, home: process.env.HOME ?? os.homedir(), env: process.env })
  ctx.write(mode === 'on' ? '已注册开机自启（WEB）' : '已卸载开机自启（WEB）')
  return 0
}
const quitWithStatus = (value) => (typeof value === 'number' ? value : 0)
```

`ctx` 在 `run()` 开头构建：`const ctx = { paths, state, json, write }`。

- [ ] **Step 4: 运行测试**

Run: `node --test tests/cli.test.mjs && npm test`
Expected: PASS（更新原有 `parseArgs`/`renderMenu` 断言）

- [ ] **Step 5: 提交**

```bash
git add src/cli.mjs tests/cli.test.mjs
git commit -m "feat: 8 项菜单与 restart/autostart/launcher 命令"
```

---

### Task 10: 安装向导跨平台改造与首次启动提示

**Files:**
- Create: `src/menu-entry.mjs`
- Create: `tests/menu-entry.test.mjs`
- Modify: `setup/wizard.mjs`
- Test: `tests/wizard.test.mjs`

**Interfaces:**
- `createMenuEntries({ platform, home, env, scriptPath, run?, fsImpl? })` → Linux `{ applications, desktop }`；Windows `{ shortcut }`。
  - Linux：写 `~/.local/share/applications/dsh-shell-switch.desktop` 并复制到桌面目录（优先 `XDG_DESKTOP_DIR`，否则 `~/Desktop`）；内容 `Terminal=true`、`Exec=<引号包裹的脚本>`（`%` 转义为 `%%`）；两个文件 `chmod 0755`。
  - Windows：用 PowerShell WScript.Shell 在 `<home>\Desktop\DSH 外壳切换.lnk` 创建指向启动器的快捷方式（无参数=菜单），`psQuote` 从 `src/autostart.mjs` 复用。
- `removeMenuEntries({ platform, home, env, run?, fsImpl? })` 对称删除。
- 依赖注入新增：`ensureDesktopProfile`、`generateLauncher`、`createMenuEntries`、`removeMenuEntries`、`startWeb`。
- 移除 `desktopProfile` 必须存在的检查。
- 流程：检测并停止旧外壳（保留）→ `ensureDesktopProfile` → `cutover` → `installPlugin` → `generateLauncher` → `createMenuEntries` → 询问 `现在启动 WEB 吗？(Y/n)`（默认是）→ `startWeb`。
- 卸载：`uninstallPlugin` → `removeMenuEntries` → 删除启动器文件 → `unregisterAutoStart` → 询问回滚联接。

- [ ] **Step 0: 菜单入口模块（TDD）**

tests/menu-entry.test.mjs 覆盖：Linux 两个 .desktop 的文件位置与内容（`Terminal=true`、`Exec=... web` 无关——菜单不带参数、`%`→`%%`、含空格路径加引号、0755）；Windows 命令含 `CreateShortcut`、`TargetPath`、`Test-Path`，路径用单引号转义；`removeMenuEntries` 删除对应文件。

实现：

```js
// src/menu-entry.mjs
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { psQuote } from './autostart.mjs'

export const MENU_FILE = 'dsh-shell-switch.desktop'

function defaultRun(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if ((result.status ?? 1) !== 0) throw new Error(result.error?.message || result.stderr || `${command} 退出码 ${result.status}`)
  return result
}

export function linuxMenuPaths({ home, env, run = defaultRun }) {
  let desktopDir = env.XDG_DESKTOP_DIR
  if (!desktopDir) {
    try { desktopDir = run('xdg-user-dir', ['DESKTOP']).stdout.trim() } catch { desktopDir = '' }
  }
  if (!desktopDir) desktopDir = path.posix.join(home, 'Desktop')
  return {
    applications: path.posix.join(home, '.local', 'share', 'applications', MENU_FILE),
    desktop: path.posix.join(desktopDir, MENU_FILE),
  }
}

export function execValue(scriptPath) {
  const escaped = String(scriptPath).replaceAll('%', '%%')
  return /[\s"]/u.test(escaped) ? `"${escaped.replaceAll('"', '\\"')}"` : escaped
}

export function desktopEntry(scriptPath) {
  return ['[Desktop Entry]', 'Type=Application', 'Name=DeepSeek Harness', 'Comment=DSH 外壳切换器', `Exec=${execValue(scriptPath)}`, 'Icon=deepseek-harness', 'Terminal=true', 'Categories=Development;', ''].join('\n')
}

function defaultWindowsRun(command, args) { defaultRun(command, args) }

export function windowsShortcutPath({ home }) {
  return path.win32.join(home, 'Desktop', 'DSH 外壳切换.lnk')
}

export async function createMenuEntries({ platform, home, env, scriptPath, run = defaultRun, fsImpl = fs }) {
  if (platform === 'linux') {
    const files = linuxMenuPaths({ home, env, run })
    const content = desktopEntry(scriptPath)
    await fsImpl.mkdir(path.posix.dirname(files.applications), { recursive: true })
    await fsImpl.writeFile(files.applications, content, 'utf8')
    await fsImpl.chmod(files.applications, 0o755)
    await fsImpl.mkdir(path.posix.dirname(files.desktop), { recursive: true })
    await fsImpl.writeFile(files.desktop, content, 'utf8')
    await fsImpl.chmod(files.desktop, 0o755)
    return files
  }
  const file = windowsShortcutPath({ home })
  const script = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut(${psQuote(file)});$s.TargetPath=${psQuote(scriptPath)};$s.WindowStyle=1;$s.Save();if (!(Test-Path -LiteralPath ${psQuote(file)})) { throw 'shortcut not created' }`
  run('powershell.exe', ['-NoProfile', '-Command', script])
  return { shortcut: file }
}

export async function removeMenuEntries({ platform, home, env, run = defaultRun, fsImpl = fs }) {
  if (platform === 'linux') {
    const files = linuxMenuPaths({ home, env, run })
    await fsImpl.rm(files.applications, { force: true })
    await fsImpl.rm(files.desktop, { force: true })
    return files
  }
  const file = windowsShortcutPath({ home })
  run('powershell.exe', ['-NoProfile', '-Command', `if (Test-Path -LiteralPath ${psQuote(file)}) { Remove-Item -LiteralPath ${psQuote(file)} -Force -ErrorAction Stop }`])
  return { shortcut: file }
}
```

注意：`src/autostart.mjs` 需导出 `psQuote`（当前为内部函数，改为 `export function psQuote`），并保持既有测试通过。

- [ ] **Step 1: 写失败测试**

```js
// tests/wizard.test.mjs（追加）
test('安装先初始化 desktop profile，再联接、注册、生成启动器与入口', async () => {
  const calls = []
  const result = await runWizard({
    paths: { /* 同现有 harness paths */ exe: 'e', asar: 'a', cliJs: 'c', profilesDir: 'p', desktopProfile: 'p/desktop', webProfile: 'p/web' },
    exists: () => false,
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
  assert.deepEqual(calls, ['ensure', 'cutover', 'install', 'launcher', 'entries', 'ask:现在启动 WEB 吗？(Y/n)', 'start'])
  assert.equal(result.cancelled, false)
})

test('回答 n 时不启动 WEB', async () => {
  const calls = []
  await runWizard({
    paths: { exe: 'e', asar: 'a', cliJs: 'c', profilesDir: 'p', desktopProfile: 'p/desktop', webProfile: 'p/web' },
    exists: () => true, detect: async () => null,
    ensureDesktopProfile: () => ({ created: false }),
    cutover: async () => ({ steps: [], backupPath: null }),
    installPlugin: async () => {}, generateLauncher: async () => {}, createMenuEntries: async () => {},
    ask: async () => 'n', startWeb: async () => { calls.push('start') }, log: () => {},
  })
  assert.deepEqual(calls, [])
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/wizard.test.mjs`
Expected: FAIL（仍要求 desktop profile / 未调用新步骤）

- [ ] **Step 3: 实现**

按上面的依赖与顺序改写 `runWizard`；`startWeb` 默认实现为：在安装终端内同步运行 launcher CLI 的 `web` 命令（继承 stdio），使 token/通知直接可见：

```js
const startDefault = async () => {
  const { spawnSync } = await import('node:child_process')
  const runtime = paths.jsRuntime ?? process.execPath
  const result = spawnSync(runtime, [path.join(ROOT, 'src', 'cli.mjs'), 'web', '--force'], {
    stdio: 'inherit',
    env: { ...process.env, ...(paths.mode === 'source' ? {} : { ELECTRON_RUN_AS_NODE: '1' }) },
  })
  if ((result.status ?? 1) !== 0) throw new Error(`启动 WEB 失败（退出码 ${result.status}）`)
}
```

询问文案固定为 `现在启动 WEB 吗？(Y/n)`；空回答、`y`、`yes` 视为是。

- [ ] **Step 4: 运行测试**

Run: `node --test tests/wizard.test.mjs && npm test`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add setup/wizard.mjs tests/wizard.test.mjs
git commit -m "feat: 安装向导跨平台化并生成启动器"
```

---

### Task 11: Linux 安装入口、包元数据与文档

**Files:**
- Create: `setup/install.sh`、`setup/uninstall.sh`
- Modify: `package.json`、`README.md`、`CHANGELOG.md`
- Test: `tests/setup-scripts.test.mjs`

**Interfaces:**
- `install.sh`：解析 `DSH_SWITCH_NODE` → `/opt/deepseek-harness/deepseek-harness`（设置 `ELECTRON_RUN_AS_NODE=1`）→ PATH 的 `node`；执行 `setup/wizard.mjs`；`uninstall.sh` 传 `--uninstall`。
- `package.json`：`os: ["win32","linux"]`、`version: "1.1.0"`、`files` 已包含 `setup` 目录（确认含两个 .sh）。
- README 增加 Linux 安装、菜单、自启与 deb/源码模式说明；CHANGELOG 记录 1.1.0。

- [ ] **Step 1: 写失败测试**

```js
// tests/setup-scripts.test.mjs（追加）
test('Linux 入口脚本按优先级选择运行时', () => {
  for (const [name, mode] of [['setup/install.sh', ''], ['setup/uninstall.sh', '--uninstall']]) {
    const text = textOf(name)
    assert.match(text, /DSH_SWITCH_NODE/)
    assert.match(text, /\/opt\/deepseek-harness\/deepseek-harness/)
    assert.match(text, /ELECTRON_RUN_AS_NODE=1/)
    assert.match(text, /setup\/wizard\.mjs|wizard\.mjs/)
    if (mode) assert.ok(text.includes(mode))
  }
})

test('package.json 声明双平台与 1.1.0', () => {
  const pkg = JSON.parse(textOf('package.json'))
  assert.deepEqual(pkg.os, ['win32', 'linux'])
  assert.equal(pkg.version, '1.1.0')
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/setup-scripts.test.mjs`
Expected: FAIL

- [ ] **Step 3: 实现**

```sh
# setup/install.sh
#!/bin/sh
set -eu
BASE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PLUGIN_ROOT=$(dirname "$BASE")
JS="${DSH_SWITCH_NODE:-}"
EXTRA_ENV=""
if [ -z "$JS" ] && [ -x /opt/deepseek-harness/deepseek-harness ]; then
  JS=/opt/deepseek-harness/deepseek-harness
  EXTRA_ENV="ELECTRON_RUN_AS_NODE=1"
fi
if [ -z "$JS" ] && command -v node >/dev/null 2>&1; then
  JS=$(command -v node)
fi
if [ -z "$JS" ]; then
  echo "未找到 Node 运行时：请设置 DSH_SWITCH_NODE，或安装 DeepSeek Harness / Node.js" >&2
  exit 1
fi
if [ -n "$EXTRA_ENV" ]; then
  export ELECTRON_RUN_AS_NODE=1
fi
exec "$JS" "$PLUGIN_ROOT/setup/wizard.mjs" "$@"
```

```sh
# setup/uninstall.sh
#!/bin/sh
set -eu
BASE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PLUGIN_ROOT=$(dirname "$BASE")
JS="${DSH_SWITCH_NODE:-}"
if [ -z "$JS" ] && [ -x /opt/deepseek-harness/deepseek-harness ]; then
  JS=/opt/deepseek-harness/deepseek-harness
  export ELECTRON_RUN_AS_NODE=1
fi
if [ -z "$JS" ] && command -v node >/dev/null 2>&1; then
  JS=$(command -v node)
fi
if [ -z "$JS" ]; then
  echo "未找到 Node 运行时" >&2
  exit 1
fi
exec "$JS" "$PLUGIN_ROOT/setup/wizard.mjs" --uninstall "$@"
```

```json
// package.json（片段）
"version": "1.1.0",
"os": ["win32", "linux"],
```

README/CHANGELOG 更新要点：Linux 安装步骤（`sh setup/install.sh`）、8 项菜单、自启行为（正常流程、不静默）、deb/源码模式选择顺序、`DSH_SWITCH_NODE`/`DSH_SWITCH_SOURCE`/`DSH_APP` 覆盖变量、启动器位置与重建命令。

- [ ] **Step 4: 运行测试**

Run: `chmod +x setup/install.sh setup/uninstall.sh && node --test tests/setup-scripts.test.mjs && npm test`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add setup/install.sh setup/uninstall.sh package.json README.md CHANGELOG.md tests/setup-scripts.test.mjs
git commit -m "feat: Linux 安装入口与 1.1.0 包元数据"
```

---

### Task 11.5: 接入平台进程工具与运行时

**Files:**
- Modify: `src/launcher.mjs`（默认进程工具改为 `createProcessTools()` 的返回值）
- Modify: `src/web.mjs`（`killTree` 默认值改为平台工具）
- Modify: `index.mjs`（启动器子进程的 nodeBinary/env 使用 `paths.jsRuntime` 与 `ELECTRON_RUN_AS_NODE`）
- Test: `tests/launcher.test.mjs`、`tests/platform.test.mjs`

**Interfaces:**
- `createProcessTools({ platform })`（Task 2）返回 `{ listProcesses, killTree, listListeningPorts, isWebHost, isDesktopHost, isElectronShell, isRelayProcess, collectDescendants }`。
- `launcher.mjs`：模块级 `const DEFAULT_TOOLS = createProcessTools()`；所有依赖默认值（`list`、`kill`、`ports`、谓词、`collectDescendants`）改为 `DEFAULT_TOOLS.*`；注入参数保持不变。
- `web.mjs`：`stopWeb`/`startWeb` 的 `kill` 默认值改为 `DEFAULT_TOOLS.killTree`。
- `index.mjs`：`apply()` 中 `const paths = resolvePaths();` 后使用 `nodeBinary: paths.jsRuntime ?? resolveNodeBinary()`，并给子进程传 `env: { ...process.env, ...(paths.mode === 'source' ? {} : { ELECTRON_RUN_AS_NODE: '1' }) }`；`createLauncherSpawner` 增加 `env` 参数（默认为 process.env）。

- [ ] **Step 1: 写失败测试**

```js
// tests/platform.test.mjs（新增）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createProcessTools } from '../src/platform.mjs'
import { linuxToolsWired } from '../src/launcher.mjs'

test('launcher 默认使用平台工具而非 Windows PowerShell', () => {
  assert.equal(linuxToolsWired({ platform: 'linux' }), true)
})
```

```js
// tests/launcher.test.mjs（新增）
test('index 的启动器子进程使用平台运行时与环境', async () => {
  // 通过 createLauncherSpawner 注入 spawnFn，断言 command 与 env.ELECTRON_RUN_AS_NODE
})
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/platform.test.mjs tests/launcher.test.mjs`
Expected: FAIL（`linuxToolsWired` 未导出 / 仍导入 Windows 工具）

- [ ] **Step 3: 实现**

```js
// src/launcher.mjs
import { createProcessTools } from './platform.mjs'
const DEFAULT_TOOLS = createProcessTools()
export function linuxToolsWired({ platform = process.platform } = {}) {
  const tools = createProcessTools({ platform })
  return tools.listProcesses === DEFAULT_TOOLS.listProcesses
    && tools.killTree === DEFAULT_TOOLS.killTree
}
// 所有函数默认参数：list = DEFAULT_TOOLS.listProcesses、kill = DEFAULT_TOOLS.killTree、
// ports = DEFAULT_TOOLS.listListeningPorts；内部谓词与 collectDescendants 改用 DEFAULT_TOOLS.*
```

```js
// src/web.mjs
import { createProcessTools } from './platform.mjs'
const DEFAULT_TOOLS = createProcessTools()
// stopWeb/startWeb 的 kill 默认值改为 DEFAULT_TOOLS.killTree
```

```js
// index.mjs
export function createLauncherSpawner({
  spawnFn = spawn, nodeBinary = 'node', cwd = LAUNCHER_CWD,
  env = process.env, log = () => {},
} = {}) {
  return (target) => {
    const child = spawnFn(nodeBinary, [LAUNCHER_CLI, target, '--force'], {
      detached: true, stdio: 'ignore', windowsHide: true, cwd, env,
    })
    // ...
  }
}
// apply() 中：
const paths = resolvePaths()
const spawnLauncher = createLauncherSpawner({
  nodeBinary: paths.jsRuntime ?? resolveNodeBinary(),
  env: { ...process.env, ...(paths.mode === 'source' ? {} : { ELECTRON_RUN_AS_NODE: '1' }) },
  log: logger.log,
})
```

- [ ] **Step 4: 运行测试**

Run: `npm test`
Expected: PASS（保留 4 个既有 Linux 宿主失败）

- [ ] **Step 5: 提交**

```bash
git add src/launcher.mjs src/web.mjs index.mjs tests/platform.test.mjs tests/launcher.test.mjs
git commit -m "fix: 接入平台进程工具与运行时"
```

### Task 12: 麒麟集成验收

**Files:**
- 无源码改动；产出验收记录（写入 `plans/` 或 PR 描述）。

**前置：** 插件目录权限可写；`deepseek-harness` 已构建（`dev_tools/build.sh`）。

- [ ] **Step 1: 源码模式安装（临时 HOME）**

```bash
cd /home/thtf/projects/DSH/dsh-shell-switch
rm -rf /tmp/dsh-it-home && mkdir -p /tmp/dsh-it-home
export HOME=/tmp/dsh-it-home DSH_HOME=/tmp/dsh-it-home/.dsh \
       DSH_SWITCH_SOURCE=/home/thtf/projects/DSH/deepseek-harness \
       DSH_SWITCH_NODE=/home/thtf/projects/DSH/deepseek-harness/dev_tools/.tools/node/bin/node
sh setup/install.sh
```

Expected：初始化 desktop profile、建立 `web → desktop` symlink、注册插件、生成 `dsh-start.sh` 与 `.desktop`、询问启动。回答 `n` 以便逐步检查。

- [ ] **Step 2: 检查产物与联接**

```bash
test -L "$DSH_HOME/profiles/web" && readlink "$DSH_HOME/profiles/web"
test -x "$DSH_HOME/launcher/dsh-start.sh"
grep -F 'web' ~/.local/share/applications/dsh-shell-switch.desktop
```

- [ ] **Step 3: 菜单命令链路（非交互 CLI）**

```bash
"$DSH_SWITCH_NODE" src/cli.mjs web --force
"$DSH_SWITCH_NODE" src/cli.mjs status --json
"$DSH_SWITCH_NODE" src/cli.mjs stop
"$DSH_SWITCH_NODE" src/cli.mjs restart --force
"$DSH_SWITCH_NODE" src/cli.mjs stop
```

Expected：启动打印 token 地址并通过配置通道通知；status 含 URL；stop 释放端口；restart 在无运行时启动 WEB。

- [ ] **Step 4: 自启注册/卸载**

```bash
"$DSH_SWITCH_NODE" src/cli.mjs autostart on
test -f "$HOME/.config/autostart/dsh-shell-switch-web.desktop"
"$DSH_SWITCH_NODE" src/cli.mjs autostart off
test ! -f "$HOME/.config/autostart/dsh-shell-switch-web.desktop"
```

- [ ] **Step 5: deb 模式安装（使用已解包的 linux-unpacked 作为 DSH_APP）**

```bash
rm -rf /tmp/dsh-it-home-deb && mkdir -p /tmp/dsh-it-home-deb
export HOME=/tmp/dsh-it-home-deb DSH_HOME=/tmp/dsh-it-home-deb/.dsh \
       DSH_APP=/home/thtf/projects/DSH/deepseek-harness/apps/desktop/.desktop-build/targets/linux-x64/unsigned-artifacts/linux-unpacked/deepseek-harness
unset DSH_SWITCH_SOURCE DSH_SWITCH_NODE
sh setup/install.sh   # 回答 n
"$DSH_HOME/launcher/dsh-start.sh" status && "$DSH_HOME/launcher/dsh-start.sh" web --force
```

Expected：`resolvePaths` 选择 `deb` 模式；启动器以 Electron-as-Node 运行 `cli.mjs`。

- [ ] **Step 6: 清理与记录**

```bash
rm -rf /tmp/dsh-it-home /tmp/dsh-it-home-deb
```

将命令输出与结论记录到验收说明（如 `plans/2026-12-12-integration-results.md`）。

---

## 自查记录

- 规格覆盖：安装生成（Task 10/11）、菜单 8 项（Task 9）、Linux 联接与无窗口初始化（Task 5/6）、Linux 运行时/进程/通知（Task 1-4）、自启（Task 8）、启动器脚本（Task 7）、错误处理（分布在各任务与向导）、测试（各任务 + Task 12）。
- 占位符检查：无 TBD/TODO；每个代码步骤均给出实现或明确的实现要点。
- 类型一致性：`resolvePaths` 新增字段在 Task 1 定义，Task 3/6/9 使用同名；`ensureDesktopProfile`、`registerAutoStart`、`writeLauncherScript` 的签名在任务间一致。
