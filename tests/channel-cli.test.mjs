import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { Readable } from 'node:stream'
import { runCli } from '../src/channel/cli.mjs'
import { writeChannelEndpoint } from '../src/channel/endpoint.mjs'

const request = {
  type: 'request', version: 1, title: '连接主机', description: '连接主机',
  fields: [{ name: 'password', type: 'secret', label: '密码', required: true }],
}

async function startServer(onMessage) {
  const server = net.createServer((socket) => {
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      buffer += chunk
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        if (line.trim() !== '') onMessage(socket, JSON.parse(line))
      }
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

test('CLI 发送 hello 与请求并打印 submitted 结果', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-cli-'))
  const seen = []
  const server = await startServer((socket, message) => {
    seen.push(message)
    if (message.type === 'request') {
      socket.write(JSON.stringify({ type: 'accepted', requestId: 'r1' }) + '\n')
      socket.write(JSON.stringify({ type: 'result', status: 'submitted', values: { password: 'pw' } }) + '\n')
    }
  })
  try {
    const paths = { launcherDir: path.join(home, 'launcher') }
    await writeChannelEndpoint(paths, { port: server.port, token: 'tok' })
    const requestFile = path.join(home, 'request.json')
    await fs.writeFile(requestFile, JSON.stringify(request))
    const stdout = []
    const stderr = []
    const code = await runCli({
      argv: ['--request', requestFile], env: { DSH_HOME: home },
      stdin: Readable.from([]),
      stdout: { write: (chunk) => stdout.push(String(chunk)) },
      stderr: { write: (chunk) => stderr.push(String(chunk)) },
    })
    assert.equal(code, 0)
    assert.deepEqual(JSON.parse(stdout.join('')), { type: 'result', status: 'submitted', values: { password: 'pw' } })
    assert.equal(seen[0].type, 'hello')
    assert.equal(seen[0].token, 'tok')
    assert.equal(seen[1].title, '连接主机')
    assert.deepEqual(stderr, [])
  } finally {
    await server.close()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('CLI 把标准输入后续行转发为 output/progress，非 submitted 返回 1', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-cli-'))
  const seen = []
  const server = await startServer((socket, message) => {
    seen.push(message)
    if (message.type === 'request') {
      socket.write(JSON.stringify({ type: 'accepted', requestId: 'r1' }) + '\n')
    }
    if (message.type === 'progress') {
      socket.write(JSON.stringify({ type: 'result', status: 'cancelled' }) + '\n')
    }
  })
  try {
    await writeChannelEndpoint({ launcherDir: path.join(home, 'launcher') }, { port: server.port, token: 'tok' })
    const requestFile = path.join(home, 'request.json')
    await fs.writeFile(requestFile, JSON.stringify(request))
    const stdout = []
    const code = await runCli({
      argv: ['--request', requestFile], env: { DSH_HOME: home },
      stdin: Readable.from([JSON.stringify({ type: 'progress', label: '部署', percent: 10 }) + '\n']),
      stdout: { write: (chunk) => stdout.push(String(chunk)) },
      stderr: { write: () => {} },
    })
    assert.equal(code, 1)
    assert.deepEqual(JSON.parse(stdout.join('')), { type: 'result', status: 'cancelled' })
    const forwarded = seen.find((message) => message.type === 'progress')
    assert.equal(forwarded.percent, 10)
  } finally {
    await server.close()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('CLI 在未找到端点时返回 2', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-cli-'))
  const requestFile = path.join(home, 'request.json')
  await fs.writeFile(requestFile, JSON.stringify(request))
  const errors = []
  try {
    const code = await runCli({
      argv: ['--request', requestFile], env: { DSH_HOME: home },
      stdin: Readable.from([]),
      stdout: { write: () => {} },
      stderr: { write: (chunk) => errors.push(String(chunk)) },
    })
    assert.equal(code, 2)
    assert.ok(errors.join('').includes('DSH'))
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('CLI 将 cached 视为成功并退出 0', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-cli-'))
  const server = await startServer((socket, message) => {
    if (message.type === 'request') {
      socket.write(JSON.stringify({
        type: 'result', status: 'cached', values: { password: 'pw' },
      }) + '\n')
    }
  })
  try {
    await writeChannelEndpoint({ launcherDir: path.join(home, 'launcher') }, { port: server.port, token: 'tok' })
    const requestFile = path.join(home, 'request.json')
    await fs.writeFile(requestFile, JSON.stringify(request))
    const stdout = []
    const code = await runCli({
      argv: ['--request', requestFile], env: { DSH_HOME: home },
      stdin: Readable.from([]),
      stdout: { write: (chunk) => stdout.push(String(chunk)) },
      stderr: { write: () => {} },
    })
    assert.equal(code, 0)
    assert.deepEqual(JSON.parse(stdout.join('')), {
      type: 'result', status: 'cached', values: { password: 'pw' },
    })
  } finally {
    await server.close()
    await fs.rm(home, { recursive: true, force: true })
  }
})
