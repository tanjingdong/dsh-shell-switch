import { createAuditLog } from './audit.mjs'
import { createChannelAuthorizations } from './authorizations.mjs'
import { createBroker } from './broker.mjs'
import { createChannelCache } from './cache.mjs'
import { channelAuditFile, channelConfigFile } from './paths.mjs'
import { createChannelServer } from './server.mjs'
import { createChannelRoutes } from './routes.mjs'
import {
  DEFAULT_CHANNEL_CONFIG, normalizeChannelConfig, validateChannelConfig,
  readChannelConfig, writeChannelConfig,
} from './config.mjs'

export function createChannelHost({
  paths, logger = () => {}, identityResolver, serverFactory = createChannelServer,
} = {}) {
  let config = structuredClone(DEFAULT_CHANNEL_CONFIG)
  const configFile = channelConfigFile(paths)
  const audit = createAuditLog({ file: channelAuditFile(paths), getConfig: () => config })
  const cache = createChannelCache()
  const authorizations = createChannelAuthorizations()
  const broker = createBroker({ getConfig: () => config, audit, cache, authorizations })
  const server = serverFactory({ paths, broker, getConfig: () => config, identityResolver })
  const routes = createChannelRoutes({
    getBroker: () => broker,
    getConfig: () => config,
    saveConfig: async (raw) => {
      const next = normalizeChannelConfig(raw)
      const problems = validateChannelConfig(next)
      if (problems.length > 0) return { ok: false, errors: problems }
      await writeChannelConfig(configFile, next)
      config = next
      return { ok: true, config: next }
    },
    getRecent: () => audit.list(),
    getCacheEntries: () => cache.list(),
    removeCacheEntry: (id) => cache.remove(id),
    getTemporaryAuthorizations: () => authorizations.list(),
    removeTemporaryAuthorization: (id) => authorizations.remove(id),
  })
  let started = false
  async function start() {
    if (started) return
    started = true
    try {
      config = await readChannelConfig(configFile)
    } catch (error) {
      logger(`[channel] 读取配置失败，使用默认配置：${String(error?.message ?? error)}`)
    }
    await server.start()
  }
  async function dispose() {
    broker.dispose()
    cache.dispose()
    authorizations.dispose()
    try { await server.dispose() } catch { /* 已关闭 */ }
  }
  return { start, dispose, routes, broker, getConfig: () => config }
}
