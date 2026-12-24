import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import { channelDir, channelEndpointFile } from './paths.mjs'

export const createChannelToken = () => randomBytes(32).toString('hex')

export async function writeChannelEndpoint(paths, { port, token, pid = process.pid }) {
  const dir = channelDir(paths)
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  try { await fs.chmod(dir, 0o700) } catch { /* Windows 不支持时忽略 */ }
  const file = channelEndpointFile(paths)
  const endpoint = { version: 1, host: '127.0.0.1', port, token, pid }
  await fs.writeFile(file, JSON.stringify(endpoint) + '\n', { mode: 0o600 })
  try { await fs.chmod(file, 0o600) } catch { /* Windows 不支持时忽略 */ }
  return endpoint
}

export async function readChannelEndpoint(paths) {
  const endpoint = JSON.parse(await fs.readFile(channelEndpointFile(paths), 'utf8'))
  if (endpoint?.version !== 1 || !Number.isInteger(endpoint.port) || typeof endpoint.token !== 'string'
    || endpoint.token === '') {
    throw new Error('endpoint-invalid')
  }
  return endpoint
}

export async function removeChannelEndpoint(paths) {
  try { await fs.unlink(channelEndpointFile(paths)) } catch { /* 已删除 */ }
}
