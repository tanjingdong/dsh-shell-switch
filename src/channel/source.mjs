import { createHash } from 'node:crypto'

export const SOURCE_KEY_VERSION = 1

function normalizeUser(user, platform) {
  const value = String(user ?? '')
  return platform === 'win32' ? value.toLowerCase() : value
}

function normalizeExe(exe, platform) {
  const value = String(exe ?? '')
  return platform === 'win32' ? value.replaceAll('/', '\\').toLowerCase() : value
}

export function canonicalSource(identity, platform = process.platform) {
  const args = platform === 'win32'
    ? { kind: 'commandLine', value: String(identity?.commandLine ?? '') }
    : (Array.isArray(identity?.argv) && identity.argv.length > 0
        ? { kind: 'argv', value: identity.argv.map((part) => String(part)) }
        : { kind: 'commandLine', value: String(identity?.commandLine ?? '') })
  return {
    user: normalizeUser(identity?.user, platform),
    exe: normalizeExe(identity?.exe, platform),
    args,
  }
}

export function publicSource(identity) {
  return {
    user: String(identity?.user ?? ''),
    exe: String(identity?.exe ?? ''),
    commandLine: String(identity?.commandLine ?? ''),
  }
}

export function buildSourceKey({ identity, platform = process.platform } = {}) {
  if (!identity || identity.verified !== true) return null
  const payload = {
    version: SOURCE_KEY_VERSION,
    source: canonicalSource(identity, platform),
  }
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}
