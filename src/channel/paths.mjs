import path from 'node:path'

export const channelDir = (paths) => path.join(paths.launcherDir, 'channel')
export const channelConfigFile = (paths) => path.join(paths.launcherDir, 'channel-config.json')
export const channelAuditFile = (paths) => path.join(paths.launcherDir, 'channel-audit.jsonl')
export const channelEndpointFile = (paths) => path.join(channelDir(paths), 'endpoint.json')
