import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSsPeerPid, resolveLinuxCaller, resolveWindowsCaller, createIdentityResolver } from '../src/channel/identity.mjs'

const ssOutput = 'ESTAB 0 0 127.0.0.1:33514 127.0.0.1:41747 users:(("MainThread",pid=2262410,fd=22))\n'

test('从 ss 输出解析客户端进程 PID', () => {
  assert.equal(parseSsPeerPid(ssOutput, { serverPort: 41747, clientPort: 33514 }), 2262410)
  assert.equal(parseSsPeerPid(ssOutput, { serverPort: 41747, clientPort: 33515 }), null)
  assert.equal(parseSsPeerPid('', { serverPort: 41747, clientPort: 33514 }), null)
})

test('Linux 身份解析读取 /proc 并验证当前用户', async () => {
  const files = {
    '/proc/123/cmdline': 'python3\0/srv/deploy.py\0',
    '/proc/123/status': 'Name:\tpython3\nUid:\t1000\t1000\t1000\t1000\nPPid:\t42\n',
    '/proc/123/stat': '123 (python3) S 42 1 1 0 -1 4194304 0 0 0 0 0 0 0 0 20 0 1 0 250 0 0\n',
    '/proc/stat': 'cpu 1 2 3\nbtime 1700000000\n',
  }
  const links = { '/proc/123/exe': '/usr/bin/python3', '/proc/123/cwd': '/srv' }
  const identity = await resolveLinuxCaller({
    serverPort: 41747, clientPort: 33514, hostUid: 1000, hostUser: 'thtf',
    run: async () => ({ stdout: 'ESTAB 0 0 127.0.0.1:33514 127.0.0.1:41747 users:(("python3",pid=123,fd=4))\n' }),
    readFile: async (file) => files[file],
    readlink: async (file) => links[file],
  })
  assert.equal(identity.verified, true)
  assert.equal(identity.pid, 123)
  assert.equal(identity.ppid, 42)
  assert.equal(identity.exe, '/usr/bin/python3')
  assert.equal(identity.commandLine, 'python3 /srv/deploy.py')
  assert.equal(identity.cwd, '/srv')
  assert.match(identity.startedAt, /^\d{4}-\d{2}-\d{2}T/)
})

test('找不到连接或用户不匹配时返回未验证身份', async () => {
  const missing = await resolveLinuxCaller({
    serverPort: 1, clientPort: 2, run: async () => ({ stdout: '' }),
  })
  assert.equal(missing.verified, false)
  const wrongUser = await resolveLinuxCaller({
    serverPort: 1, clientPort: 2, hostUid: 0, hostUser: 'root',
    run: async () => ({ stdout: 'ESTAB 0 0 127.0.0.1:2 127.0.0.1:1 users:(("sh",pid=9,fd=3))\n' }),
    readFile: async (file) => (file.endsWith('status') ? 'Uid:\t1000\t1000\t1000\t1000\nPPid:\t1\n' : ''),
    readlink: async () => '/bin/sh',
  })
  assert.equal(wrongUser.verified, false)
})

test('Windows 身份解析验证用户名并解析 PowerShell JSON', async () => {
  const identity = await resolveWindowsCaller({
    serverPort: 1, clientPort: 2, hostUser: 'thtf',
    run: async () => ({
      stdout: JSON.stringify({
        pid: 55, ppid: 4, exe: 'C:\\Python\\python.exe',
        commandLine: 'python.exe C:\\deploy.py', user: 'HOST\\thtf',
        startedAt: '2026-12-24T00:00:00.000Z',
      }),
    }),
  })
  assert.equal(identity.verified, true)
  assert.equal(identity.pid, 55)
  assert.equal(identity.user, 'thtf')
})

test('identity resolver 按平台选择实现', async () => {
  const resolver = createIdentityResolver({
    platform: 'win32', hostUser: 'thtf',
    run: async () => ({ stdout: '{"pid":1,"ppid":0,"exe":"C:\\\\a.exe","commandLine":"a.exe","user":"PC\\\\thtf"}' }),
  })
  const identity = await resolver({ serverPort: 1, clientPort: 2 })
  assert.equal(identity.verified, true)
})
