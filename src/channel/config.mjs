import fs from 'node:fs/promises'
import path from 'node:path'

export const DEFAULT_CHANNEL_CONFIG = {
  whitelist: { enabled: true, entries: [] },
  defaultTimeoutMs: 120000,
  maxTimeoutMs: 600000,
  maxPending: 8,
  autoOpen: true,
  audit: { enabled: true, maxEntries: 200, retentionDays: 7 },
}

const intOr = (value, fallback) => (Number.isInteger(value) ? value : fallback)
const cloneDefaults = () => structuredClone(DEFAULT_CHANNEL_CONFIG)

export function normalizeChannelConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const whitelist = source.whitelist && typeof source.whitelist === 'object' ? source.whitelist : {}
  const audit = source.audit && typeof source.audit === 'object' ? source.audit : {}
  const entries = Array.isArray(whitelist.entries)
    ? whitelist.entries.filter((entry) => entry && typeof entry === 'object').map((entry) => ({
        id: String(entry.id ?? ''),
        name: String(entry.name ?? ''),
        exe: String(entry.exe ?? '').trim(),
        argsContains: String(entry.argsContains ?? ''),
        enabled: entry.enabled !== false,
        note: String(entry.note ?? ''),
      }))
    : []
  return {
    whitelist: { enabled: whitelist.enabled !== false, entries },
    defaultTimeoutMs: intOr(source.defaultTimeoutMs, DEFAULT_CHANNEL_CONFIG.defaultTimeoutMs),
    maxTimeoutMs: intOr(source.maxTimeoutMs, DEFAULT_CHANNEL_CONFIG.maxTimeoutMs),
    maxPending: intOr(source.maxPending, DEFAULT_CHANNEL_CONFIG.maxPending),
    autoOpen: source.autoOpen !== false,
    audit: {
      enabled: audit.enabled !== false,
      maxEntries: intOr(audit.maxEntries, DEFAULT_CHANNEL_CONFIG.audit.maxEntries),
      retentionDays: intOr(audit.retentionDays, DEFAULT_CHANNEL_CONFIG.audit.retentionDays),
    },
  }
}

export function validateChannelConfig(config) {
  const problems = []
  if (!config || typeof config !== 'object') return ['配置必须是对象']
  if (!Number.isInteger(config.defaultTimeoutMs) || config.defaultTimeoutMs < 1000) problems.push('默认超时必须是至少 1000ms 的整数')
  if (!Number.isInteger(config.maxTimeoutMs) || config.maxTimeoutMs < 1000) problems.push('最大超时必须是至少 1000ms 的整数')
  if (config.defaultTimeoutMs > config.maxTimeoutMs) problems.push('默认超时不能大于最大超时')
  if (!Number.isInteger(config.maxPending) || config.maxPending < 1 || config.maxPending > 64) problems.push('最大待处理数必须是 1..64 的整数')
  if (!Number.isInteger(config.audit?.maxEntries) || config.audit.maxEntries < 1 || config.audit.maxEntries > 10000) problems.push('审计保留条数必须是 1..10000 的整数')
  if (!Number.isInteger(config.audit?.retentionDays) || config.audit.retentionDays < 1) problems.push('审计保留天数必须是正整数')
  const ids = new Set()
  for (const [index, entry] of (config.whitelist?.entries ?? []).entries()) {
    const at = `白名单第 ${index + 1} 项`
    if (!entry.id || ids.has(entry.id)) problems.push(`${at}的 id 缺失或重复`)
    ids.add(entry.id)
    if (!entry.name.trim()) problems.push(`${at}缺少名称`)
    if (!entry.exe.trim()) problems.push(`${at}缺少可执行文件路径`)
    else if (!path.isAbsolute(entry.exe)) problems.push(`${at}的可执行文件路径必须是绝对路径`)
  }
  return problems
}

export async function readChannelConfig(file) {
  try {
    return normalizeChannelConfig(JSON.parse(await fs.readFile(file, 'utf8')))
  } catch (error) {
    if (error?.code === 'ENOENT') return cloneDefaults()
    throw error
  }
}

export async function writeChannelConfig(file, config) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 })
  return config
}

export function matchesWhitelist(config, caller, platform = process.platform) {
  const whitelist = config?.whitelist
  if (!whitelist || typeof whitelist !== 'object' || Array.isArray(whitelist)) return false
  if (whitelist.enabled === false) return true
  if (whitelist.enabled !== true || !Array.isArray(whitelist.entries)) return false
  if (!caller?.verified) return false
  const exe = String(caller.exe ?? '')
  if (exe === '') return false
  const commandLine = String(caller.commandLine ?? '')
  const samePath = (left, right) => (platform === 'win32'
    ? left.replaceAll('/', '\\').toLowerCase() === right.replaceAll('/', '\\').toLowerCase()
    : left === right)
  return whitelist.entries.some((entry) => entry && typeof entry === 'object'
    && entry.enabled
    && typeof entry.exe === 'string'
    && samePath(entry.exe, exe)
    && (entry.argsContains == null || entry.argsContains === ''
      || (typeof entry.argsContains === 'string' && commandLine.includes(entry.argsContains))))
}
