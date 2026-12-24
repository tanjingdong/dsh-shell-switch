import net from 'node:net'
import { timingSafeEqual } from 'node:crypto'
import { createIdentityResolver } from './identity.mjs'
import { createChannelToken, writeChannelEndpoint, removeChannelEndpoint } from './endpoint.mjs'
import { validateRequestShape, validateOutputBlock, validateProgress } from './schema.mjs'

// 必须明显大于 schema 的 MAX_IMAGE_DATA_URL（2.2 MB）加上 JSON 外层封装
const MAX_LINE = 4 * 1024 * 1024

function tokenMatches(expected, provided) {
  const left = Buffer.from(String(expected))
  const right = Buffer.from(String(provided ?? ''))
  return left.length === right.length && timingSafeEqual(left, right)
}

export function createChannelServer({
  paths, broker, getConfig, identityResolver = createIdentityResolver(),
  token = createChannelToken(), host = '127.0.0.1', port = 0,
  handshakeTimeoutMs = 10000, maxConnections = 64,
} = {}) {
  let server = null
  const sockets = new Set()
  const handshakeTimers = new Set()

  async function start() {
    if (server) return { host, port: server.address().port }
    server = net.createServer((socket) => handleConnection(socket))
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, host, () => { server.off('error', reject); resolve() })
    })
    server.unref?.()
    const address = server.address()
    await writeChannelEndpoint(paths, { port: address.port, token })
    return { host, port: address.port }
  }

  function handleConnection(socket) {
    if (sockets.size >= maxConnections) {
      try { socket.destroy() } catch { /* 忽略 */ }
      return
    }
    sockets.add(socket)
    let buffer = ''
    let phase = 'hello'
    let requestId = null
    let closed = false
    let chain = Promise.resolve()
    let handshakeTimer = null
    const clearHandshakeTimer = () => {
      if (!handshakeTimer) return
      clearTimeout(handshakeTimer)
      handshakeTimers.delete(handshakeTimer)
      handshakeTimer = null
    }
    if (handshakeTimeoutMs > 0) {
      handshakeTimer = setTimeout(() => {
        const current = handshakeTimer
        handshakeTimer = null
        if (current) handshakeTimers.delete(current)
        try { socket.destroy() } catch { /* 忽略 */ }
      }, handshakeTimeoutMs)
      handshakeTimers.add(handshakeTimer)
      handshakeTimer.unref?.()
    }
    const connection = {
      send(message) {
        if (!socket.destroyed) socket.write(JSON.stringify(message) + '\n')
      },
      close() {
        try { socket.end() } catch { /* 已关闭 */ }
      },
    }
    const reject = (status, error) => {
      try { connection.send({ type: 'result', status, ...(error ? { error } : {}) }) } catch { /* 忽略 */ }
      connection.close()
    }
    const handleLine = async (line) => {
      let message
      try { message = JSON.parse(line) } catch { reject('bad-request', 'bad-json'); return }
      if (!message || typeof message !== 'object' || Array.isArray(message)) { reject('bad-request', 'bad-message'); return }
      if (phase === 'hello') {
        if (message.type !== 'hello' || message.version !== 1 || !tokenMatches(token, message.token)) {
          reject('denied', 'bad-token')
          return
        }
        phase = 'request'
        return
      }
      if (phase === 'request') {
        if (message.type !== 'request') { reject('bad-request', 'expected-request'); return }
        const config = getConfig()
        const checked = validateRequestShape(message, {
          defaultTimeoutMs: config.defaultTimeoutMs, maxTimeoutMs: config.maxTimeoutMs,
        })
        if (!checked.ok) { reject('bad-request', checked.error); return }
        let identity
        try { identity = await identityResolver({ serverPort: socket.localPort, clientPort: socket.remotePort }) } catch { identity = { verified: false } }
        if (closed) { phase = 'done'; return }
        phase = 'active'
        const accepted = broker.accept({ identity, request: checked.request, connection })
        if (accepted.ok) {
          clearHandshakeTimer()
          if (accepted.cached) {
            phase = 'done'
            return
          }
          requestId = accepted.id
          if (closed) {
            phase = 'done'
            broker.connectionClosed(accepted.id)
          }
        } else {
          phase = 'done'
        }
        return
      }
      if (phase !== 'active') return
      if (message.type === 'output') {
        const checked = validateOutputBlock(message.block)
        if (checked.ok && checked.block) broker.output(requestId, checked.block)
        return
      }
      if (message.type === 'progress') {
        const checked = validateProgress(message)
        if (checked.ok) broker.progress(requestId, checked.progress)
      }
    }
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      buffer += chunk
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        if (line.length > MAX_LINE) { socket.destroy(); return }
        if (line.trim() !== '') {
          chain = chain.then(() => handleLine(line)).catch(() => {
            try { connection.send({ type: 'result', status: 'failed' }) } catch { /* 已断开 */ }
            connection.close()
          })
        }
      }
      if (buffer.length > MAX_LINE) socket.destroy()
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      closed = true
      clearHandshakeTimer()
      sockets.delete(socket)
      if (requestId) broker.connectionClosed(requestId)
    })
  }

  async function dispose() {
    for (const timer of handshakeTimers) clearTimeout(timer)
    handshakeTimers.clear()
    for (const socket of sockets) { try { socket.destroy() } catch { /* 忽略 */ } }
    sockets.clear()
    await removeChannelEndpoint(paths)
    if (!server) return
    const closing = server
    server = null
    await new Promise((resolve) => closing.close(() => resolve()))
  }

  return { start, dispose, port: () => server?.address()?.port ?? null }
}
