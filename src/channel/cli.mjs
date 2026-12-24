#!/usr/bin/env node
import fs from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import readline from 'node:readline'
import { pathToFileURL } from 'node:url'
import { resolvePaths } from '../paths.mjs'
import { channelEndpointFile } from './paths.mjs'

const USAGE = '用法：dsh-ask --request <request.json>\n或从标准输入第一行读取请求 JSON；后续 NDJSON 行作为 output/progress 转发。\n'

function endpointFile(env) {
  return env.DSH_CHANNEL_ENDPOINT || channelEndpointFile(resolvePaths(env))
}

async function readEndpoint(env) {
  const raw = await fs.readFile(endpointFile(env), 'utf8')
  const endpoint = JSON.parse(raw)
  if (endpoint?.version !== 1 || !Number.isInteger(endpoint.port) || typeof endpoint.token !== 'string' || endpoint.token === '') {
    throw new Error('endpoint-invalid')
  }
  return endpoint
}

function canonicalRequest(text) {
  try { return JSON.stringify(JSON.parse(text)) } catch { return null }
}

function lineReader(stream) {
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity })
  const iterator = rl[Symbol.asyncIterator]()
  return {
    next: () => iterator.next(),
    close: () => {
      try { rl.close() } catch { /* 忽略 */ }
      try { stream.destroy?.() } catch { /* 忽略 */ }
    },
  }
}

export async function runCli({
  argv = process.argv.slice(2), env = process.env,
  stdin = process.stdin, stdout = process.stdout, stderr = process.stderr,
} = {}) {
  let requestFile = null
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--request') {
      requestFile = argv[index + 1] ?? null
      index += 1
      continue
    }
    if (argv[index] === '--help' || argv[index] === '-h') {
      stdout.write(USAGE)
      return 0
    }
    stderr.write(`未知参数：${argv[index]}\n${USAGE}`)
    return 2
  }
  if (argv.includes('--request') && requestFile === null) {
    stderr.write('--request 需要一个文件路径\n')
    return 2
  }

  const lines = lineReader(stdin)
  let requestLine
  if (requestFile !== null) {
    const text = await fs.readFile(requestFile, 'utf8')
    requestLine = canonicalRequest(text)
  } else {
    let next
    do { next = await lines.next() } while (!next.done && next.value.trim() === '')
    requestLine = next.done ? null : canonicalRequest(next.value)
  }
  if (requestLine === null) {
    stderr.write('缺少合法的请求 JSON\n')
    lines.close()
    return 2
  }

  let endpoint
  try {
    endpoint = await readEndpoint(env)
  } catch {
    stderr.write('DSH 未运行或安全交互通道未启动\n')
    lines.close()
    return 2
  }

  return await new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port: endpoint.port })
    let done = false
    let buffer = ''
    const finish = (code) => {
      if (done) return
      done = true
      try { socket.destroy() } catch { /* 忽略 */ }
      lines.close()
      resolve(code)
    }
    const forwardInput = async () => {
      try {
        for (;;) {
          const next = await lines.next()
          if (next.done) break
          const line = next.value.trim()
          if (line === '') continue
          if (socket.destroyed) break
          socket.write(line + '\n')
        }
      } catch { /* 忽略 */ }
    }
    socket.setEncoding('utf8')
    socket.on('connect', () => {
      socket.write(JSON.stringify({ type: 'hello', version: 1, token: endpoint.token }) + '\n')
      socket.write(requestLine + '\n')
      if (!(requestFile !== null && stdin.isTTY)) void forwardInput()
    })
    socket.on('data', (chunk) => {
      buffer += chunk
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        if (line.trim() === '') continue
        let message
        try { message = JSON.parse(line) } catch { continue }
        if (message?.type === 'result') {
          stdout.write(JSON.stringify(message) + '\n')
          finish(message.status === 'submitted' || message.status === 'cached' ? 0 : 1)
          return
        }
      }
    })
    socket.on('error', () => {
      if (!done) {
        stderr.write('无法连接到 DSH 安全交互通道\n')
        finish(2)
      }
    })
    socket.on('close', () => {
      if (!done) {
        stderr.write('安全交互通道连接已关闭\n')
        finish(2)
      }
    })
  })
}

const isMain = process.argv[1] !== undefined && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
if (isMain) {
  runCli().then((code) => { process.exitCode = code }).catch((error) => {
    process.stderr.write(`${String(error?.message ?? error)}\n`)
    process.exitCode = 2
  })
}
