import fs from 'node:fs/promises'
import path from 'node:path'

const CALLER_FIELDS = ['pid', 'ppid', 'user', 'exe', 'commandLine', 'cwd', 'startedAt', 'verified']
const TOP_LEVEL_FIELDS = ['id', 'title', 'outcome']

const primitive = (value) => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return { include: true, value }
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? { include: true, value } : { include: false }
  }
  if (typeof value === 'bigint') return { include: true, value: String(value) }
  return { include: false }
}

const pickPrimitive = (target, key, value) => {
  const picked = primitive(value)
  if (picked.include) target[key] = picked.value
}

function projectAuditEntry(entry) {
  const source = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {}
  const projected = {}
  for (const key of TOP_LEVEL_FIELDS) pickPrimitive(projected, key, source[key])
  if (Array.isArray(source.fieldNames) && source.fieldNames.every((name) => typeof name === 'string')) {
    projected.fieldNames = [...source.fieldNames]
  }
  if (typeof source.blocked === 'boolean') projected.blocked = source.blocked
  if (typeof source.durationMs === 'number' && Number.isFinite(source.durationMs)) {
    projected.durationMs = source.durationMs
  }
  if (source.caller && typeof source.caller === 'object' && !Array.isArray(source.caller)) {
    const caller = {}
    for (const key of CALLER_FIELDS) pickPrimitive(caller, key, source.caller[key])
    projected.caller = caller
  }
  return projected
}

export function createAuditLog({
  file, getConfig, now = () => new Date(),
  readFile = (target) => fs.readFile(target, 'utf8'),
  writeFile = fs.writeFile, mkdir = fs.mkdir,
}) {
  let chain = Promise.resolve()

  async function readEntries() {
    try {
      const text = await readFile(file)
      return text.split('\n').filter(Boolean).map((line) => {
        try { return JSON.parse(line) } catch { return null }
      }).filter(Boolean)
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
  }

  function prune(entries) {
    const config = getConfig()
    const cutoff = now().getTime() - config.audit.retentionDays * 86400000
    return entries
      .filter((entry) => {
        const at = Date.parse(entry.at)
        return Number.isFinite(at) && at >= cutoff
      })
      .slice(-config.audit.maxEntries)
  }

  function record(entry) {
    chain = chain.then(async () => {
      if (!getConfig().audit.enabled) return
      const entries = await readEntries()
      const projected = projectAuditEntry(entry)
      projected.at = now().toISOString()
      entries.push(projected)
      const kept = prune(entries)
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, kept.map((item) => JSON.stringify(item)).join('\n') + (kept.length ? '\n' : ''), { mode: 0o600 })
    }).catch(() => {})
    return chain
  }

  async function list() {
    await chain
    return prune(await readEntries()).slice().reverse()
  }

  return { record, list }
}
