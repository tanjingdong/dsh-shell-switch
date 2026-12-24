import { createHash, randomUUID } from 'node:crypto'

export const CACHE_KEY_VERSION = 1

function normalizeUser(user, platform) {
  const value = String(user ?? '')
  return platform === 'win32' ? value.toLowerCase() : value
}

function normalizeExe(exe, platform) {
  const value = String(exe ?? '')
  return platform === 'win32' ? value.replaceAll('/', '\\').toLowerCase() : value
}

function canonicalSource(identity, platform) {
  const args = platform === 'win32'
    ? { kind: 'commandLine', value: String(identity.commandLine ?? '') }
    : (Array.isArray(identity.argv) && identity.argv.length > 0
        ? { kind: 'argv', value: identity.argv.map((part) => String(part)) }
        : { kind: 'commandLine', value: String(identity.commandLine ?? '') })
  return {
    user: normalizeUser(identity.user, platform),
    exe: normalizeExe(identity.exe, platform),
    args,
  }
}

function canonicalFields(fields) {
  return fields
    .map((field) => ({
      name: field.name,
      type: field.type,
      required: field.required === true,
      min: field.min ?? null,
      max: field.max ?? null,
      maxLength: field.maxLength ?? null,
      pattern: field.pattern ?? null,
      options: field.type === 'select'
        ? [...new Set((field.options ?? []).map((option) => String(option.value)))].sort()
        : null,
    }))
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
}

export function buildCacheKey({ identity, description, fields, platform = process.platform } = {}) {
  if (!identity || identity.verified !== true) return null
  if (typeof description !== 'string') return null
  if (!Array.isArray(fields)) return null
  const payload = {
    version: CACHE_KEY_VERSION,
    source: canonicalSource(identity, platform),
    description,
    fields: canonicalFields(fields),
  }
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

export function createChannelCache({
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
    description: entry.description,
    fields: entry.displayFields.map((field) => ({ ...field })),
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
    entry.values = null
    return true
  }

  function prune() {
    const current = now()
    for (const entry of [...entries.values()]) {
      if (current >= entry.expiresAt || entry.remainingUses <= 0) removeEntry(entry)
    }
  }

  function consume(key) {
    const entry = entries.get(key)
    if (!entry) return { hit: false }
    const current = now()
    if (current >= entry.expiresAt || entry.remainingUses <= 0) {
      removeEntry(entry)
      return { hit: false }
    }
    entry.remainingUses -= 1
    entry.lastUsedAt = current
    const values = { ...entry.values }
    if (entry.remainingUses <= 0) removeEntry(entry)
    return { hit: true, values }
  }

  function store({ key, source, description, displayFields, values, ttlMinutes, maxUses }) {
    prune()
    const existing = entries.get(key)
    if (existing) removeEntry(existing)

    const id = newId()
    const createdAt = now()
    const ttlMs = ttlMinutes * 60_000
    const entry = {
      id,
      key,
      source: {
        user: String(source?.user ?? ''),
        exe: String(source?.exe ?? ''),
        commandLine: String(source?.commandLine ?? ''),
      },
      description: String(description ?? ''),
      displayFields: (displayFields ?? []).map((field) => ({
        name: String(field.name ?? ''),
        type: String(field.type ?? ''),
        required: field.required === true,
        label: String(field.label ?? ''),
      })),
      values: { ...(values ?? {}) },
      createdAt,
      expiresAt: createdAt + ttlMs,
      ttlMinutes,
      maxUses,
      remainingUses: maxUses,
      lastUsedAt: null,
      timer: null,
    }
    const timer = setTimeoutFn(() => {
      const current = entries.get(key)
      if (current && current.id === id) removeEntry(current)
    }, ttlMs)
    timer?.unref?.()
    entry.timer = timer
    entries.set(key, entry)
    byId.set(entry.id, entry)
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
    if (!entry) return false
    return removeEntry(entry)
  }

  function dispose() {
    for (const entry of [...entries.values()]) removeEntry(entry)
    entries.clear()
    byId.clear()
  }

  return { consume, store, list, remove, dispose }
}
