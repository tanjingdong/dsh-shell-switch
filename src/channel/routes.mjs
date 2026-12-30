import { createHash } from 'node:crypto'

export const CHANNEL_ROUTE_PATHS = [
  '/dsh-tools/channel/state',
  '/dsh-tools/channel/answer',
  '/dsh-tools/channel/cancel',
  '/dsh-tools/channel/config',
  '/dsh-tools/channel/recent',
  '/dsh-tools/channel/cache',
  '/dsh-tools/channel/cache/delete',
  '/dsh-tools/channel/temporary-authorizations',
  '/dsh-tools/channel/temporary-authorizations/delete',
]

const json = (status, payload) => ({ status, body: JSON.stringify(payload) })
const isOwner = (peer) => peer?.principal?.kind === 'owner'
const MAX_BODY_BYTES = 128 * 1024

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value)
}

function stateEtag(payload) {
  const stable = {
    ...payload,
    requests: (payload.requests || []).map((request) => {
      if (!request || typeof request !== 'object' || Array.isArray(request)) return request
      const { remainingMs: _remainingMs, ...rest } = request
      return rest
    }),
  }
  return `"${createHash('sha256').update(stableStringify(stable)).digest('base64url')}"`
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return undefined
  const target = name.toLowerCase()
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) return headers[key]
  }
  return undefined
}

function etagMatches(header, etag) {
  if (header === undefined) return false
  const normalize = (value) => String(value).trim().replace(/^W\//, '')
  const values = Array.isArray(header) ? header : [header]
  return values.some((value) => String(value).split(',').some((candidate) => {
    const trimmed = candidate.trim()
    return trimmed === '*' || normalize(trimmed) === normalize(etag)
  }))
}

export function createChannelRoutes({
  getBroker, getConfig, saveConfig, getRecent,
  getCacheEntries = () => [], removeCacheEntry = () => false,
  getTemporaryAuthorizations = () => [],
  removeTemporaryAuthorization = () => false,
}) {
  return {
    async handle(method, url, headers = {}, peer = null, body = '') {
      try {
        if (!isOwner(peer)) return json(403, { error: 'forbidden' })
        const path = String(url ?? '').split('?')[0]
        if (method === 'GET' && path === '/dsh-tools/channel/state') {
          const broker = getBroker()
          const config = getConfig()
          const payload = {
            ready: Boolean(broker),
            requests: broker ? broker.state().requests : [],
            config: {
              autoOpen: config.autoOpen,
              defaultTimeoutMs: config.defaultTimeoutMs,
              maxTimeoutMs: config.maxTimeoutMs,
            },
          }
          const etag = stateEtag(payload)
          if (etagMatches(headerValue(headers, 'if-none-match'), etag)) {
            return { status: 304, body: '', etag }
          }
          return { ...json(200, payload), etag }
        }
        if (method === 'GET' && path === '/dsh-tools/channel/temporary-authorizations') {
          const entries = await getTemporaryAuthorizations()
          return json(200, { entries: Array.isArray(entries) ? entries : [] })
        }
        if (method === 'POST' && path === '/dsh-tools/channel/temporary-authorizations/delete') {
          const parsed = parseBody(body)
          if (parsed === null || typeof parsed.id !== 'string' || parsed.id === '') {
            return json(400, { error: 'bad-temporary-authorization-delete' })
          }
          const removed = await removeTemporaryAuthorization(parsed.id)
          return removed ? json(200, { ok: true }) : json(404, { error: 'not-found' })
        }
        if (method === 'GET' && path === '/dsh-tools/channel/cache') {
          const entries = await getCacheEntries()
          return json(200, { entries: Array.isArray(entries) ? entries : [] })
        }
        if (method === 'POST' && path === '/dsh-tools/channel/cache/delete') {
          const parsed = parseBody(body)
          if (parsed === null || typeof parsed.id !== 'string' || parsed.id === '') {
            return json(400, { error: 'bad-cache-delete' })
          }
          const removed = await removeCacheEntry(parsed.id)
          return removed ? json(200, { ok: true }) : json(404, { error: 'not-found' })
        }
        if (method === 'GET' && path === '/dsh-tools/channel/config') {
          return json(200, { config: getConfig() })
        }
        if (method === 'GET' && path === '/dsh-tools/channel/recent') {
          return json(200, { recent: await getRecent() })
        }
        if (method === 'POST' && path === '/dsh-tools/channel/config') {
          const parsed = parseBody(body)
          if (parsed === null) return json(400, { errors: ['请求体不是合法 JSON'] })
          const saved = await saveConfig(parsed)
          return saved.ok
            ? json(200, { config: saved.config })
            : json(400, { errors: saved.errors ?? ['保存失败'] })
        }
        if (method === 'POST' && (path === '/dsh-tools/channel/answer' || path === '/dsh-tools/channel/cancel')) {
          const parsed = parseBody(body)
          if (parsed === null) return json(400, { error: 'bad-json' })
          const broker = getBroker()
          if (!broker) return json(503, { error: 'channel-not-ready' })
          if (path.endsWith('/answer')) {
            if (typeof parsed?.id !== 'string' || !parsed.values || typeof parsed.values !== 'object' || Array.isArray(parsed.values)) {
              return json(400, { error: 'bad-answer' })
            }
            const result = broker.answer(parsed.id, parsed.values, parsed.cache, {
              allowOnce: parsed.allowOnce,
              authorize: parsed.authorize,
            })
            return result.ok ? json(200, { ok: true }) : json(400, { ok: false, error: result.error ?? 'answer-failed' })
          }
          if (typeof parsed?.id !== 'string') return json(400, { error: 'bad-cancel' })
          const result = broker.cancel(parsed.id)
          return result.ok ? json(200, { ok: true }) : json(400, { ok: false, error: result.error ?? 'cancel-failed' })
        }
        return json(404, { error: 'not-found' })
      } catch {
        return json(500, { error: 'handler-error' })
      }
    },
  }
}

function parseBody(body) {
  try {
    if (typeof body !== 'string' || body.trim() === '') return null
    const parsed = JSON.parse(body)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function mountChannelRoutes(host, routes) {
  const server = host?.webServer
  if (!server || typeof server.register !== 'function' || typeof host.effect !== 'function') return false
  const handler = (req, res, peer) => {
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk) => {
      if (tooLarge) return
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk)
      size += buffer.length
      if (size > MAX_BODY_BYTES) {
        tooLarge = true
        chunks.length = 0
        req.destroy()
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (tooLarge) return
      const body = Buffer.concat(chunks).toString('utf8')
      Promise.resolve(routes.handle(req.method, req.url, req.headers, peer, body))
        .then((result) => {
          if (res.writableEnded || res.destroyed) return
          res.statusCode = result.status
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.setHeader('cache-control', 'no-store')
          if (result.etag) res.setHeader('etag', result.etag)
          if (result.status === 304) res.end()
          else res.end(result.body)
        })
        .catch(() => {
          if (res.writableEnded || res.destroyed) return
          res.statusCode = 500
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.setHeader('cache-control', 'no-store')
          res.end(JSON.stringify({ error: 'handler-error' }))
        })
    })
    req.on('error', () => {
      if (res.writableEnded || res.destroyed) return
      res.statusCode = 500
      res.end(JSON.stringify({ error: 'request-error' }))
    })
  }
  for (const path of CHANNEL_ROUTE_PATHS) {
    host.effect(() => server.register({ kind: 'exact', path, handler }))
  }
  return true
}
