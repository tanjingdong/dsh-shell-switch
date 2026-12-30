import { randomUUID } from 'node:crypto'
import { buildSourceKey, publicSource } from './source.mjs'

export function createChannelAuthorizations({
  platform = process.platform,
  now = () => Date.now(),
  newId = () => randomUUID(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
} = {}) {
  const entries = new Map()
  const byId = new Map()
  const iso = (ms) => new Date(ms).toISOString()

  const publicEntry = (entry) => ({
    id: entry.id,
    source: { ...entry.source },
    createdAt: iso(entry.createdAt),
    expiresAt: iso(entry.expiresAt),
    ttlMinutes: entry.ttlMinutes,
    maxUses: entry.maxUses,
    remainingUses: entry.remainingUses,
    lastUsedAt: entry.lastUsedAt === null ? null : iso(entry.lastUsedAt),
  })

  function removeEntry(entry) {
    if (!entry) return false
    if (entries.get(entry.key) === entry) entries.delete(entry.key)
    if (byId.get(entry.id) === entry) byId.delete(entry.id)
    if (entry.timer) {
      clearTimeoutFn(entry.timer)
      entry.timer = null
    }
    return true
  }

  function lookup(identity) {
    const key = buildSourceKey({ identity, platform })
    if (!key) return { entry: null, current: 0 }
    const entry = entries.get(key)
    if (!entry) return { entry: null, current: 0 }
    const current = now()
    if (current >= entry.expiresAt || entry.remainingUses <= 0) {
      removeEntry(entry)
      return { entry: null, current }
    }
    return { entry, current }
  }

  function prune() {
    const current = now()
    for (const entry of [...entries.values()]) {
      if (current >= entry.expiresAt || entry.remainingUses <= 0) removeEntry(entry)
    }
  }

  function match(identity) {
    return Boolean(lookup(identity).entry)
  }

  function consume(identity) {
    const { entry, current } = lookup(identity)
    if (!entry) return { hit: false }
    entry.remainingUses -= 1
    entry.lastUsedAt = current
    if (entry.remainingUses <= 0) removeEntry(entry)
    return { hit: true }
  }

  function grant({ identity, ttlMinutes, maxUses }) {
    const key = buildSourceKey({ identity, platform })
    if (!key) return null
    prune()
    const existing = entries.get(key)
    if (existing) removeEntry(existing)
    const id = newId()
    const createdAt = now()
    const ttlMs = ttlMinutes * 60_000
    const entry = {
      id, key, source: publicSource(identity), createdAt, expiresAt: createdAt + ttlMs,
      ttlMinutes, maxUses, remainingUses: maxUses, lastUsedAt: null, timer: null,
    }
    const timer = setTimeoutFn(() => {
      const current = entries.get(key)
      if (current && current.id === id) removeEntry(current)
    }, ttlMs)
    timer?.unref?.()
    entry.timer = timer
    entries.set(key, entry)
    byId.set(id, entry)
    return publicEntry(entry)
  }

  function list() {
    prune()
    return [...entries.values()]
      .sort((left, right) => right.createdAt - left.createdAt)
      .map(publicEntry)
  }

  function remove(id) {
    prune()
    const entry = byId.get(id)
    return entry ? removeEntry(entry) : false
  }

  function dispose() {
    for (const entry of [...entries.values()]) removeEntry(entry)
    entries.clear()
    byId.clear()
  }

  return { match, consume, grant, list, remove, dispose }
}
