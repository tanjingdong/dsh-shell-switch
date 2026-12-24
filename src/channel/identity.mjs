import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'

const unknown = () => ({ verified: false, pid: 0, ppid: 0, user: '', exe: '', commandLine: '' })

function linuxRun(args) {
  return new Promise((resolve) => {
    execFile('ss', args, { maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      resolve({ stdout: stdout ?? '', error })
    })
  })
}

function windowsRun(args) {
  return new Promise((resolve) => {
    execFile('powershell.exe', args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      resolve({ stdout: stdout ?? '', error })
    })
  })
}

export function parseSsPeerPid(output, { serverPort, clientPort }) {
  for (const raw of String(output ?? '').split('\n')) {
    const line = raw.trim()
    if (line === '') continue
    const match = /^(\S+)\s+\d+\s+\d+\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line)
    if (!match) continue
    const [, , local, peer, rest] = match
    if (!local.endsWith(`:${clientPort}`) || !peer.endsWith(`:${serverPort}`)) continue
    const pid = /pid=(\d+)/.exec(rest)
    if (pid) return Number(pid[1])
  }
  return null
}

export function startedAtFrom(statText, systemStatText) {
  try {
    const close = String(statText).lastIndexOf(')')
    if (close < 0) return null
    const ticks = Number(String(statText).slice(close + 2).trim().split(/\s+/)[19])
    const btime = Number(/^btime\s+(\d+)/m.exec(String(systemStatText))?.[1])
    if (!Number.isFinite(ticks) || !Number.isFinite(btime)) return null
    const started = new Date((btime + ticks / 100) * 1000)
    return Number.isNaN(started.getTime()) ? null : started.toISOString()
  } catch {
    return null
  }
}

export async function resolveLinuxCaller({
  serverPort, clientPort,
  run = linuxRun,
  readFile = (file) => fs.readFile(file, 'utf8'),
  readlink = fs.readlink,
  hostUid = typeof process.getuid === 'function' ? process.getuid() : null,
  hostUser = os.userInfo().username,
} = {}) {
  const result = await run(['-tnpH'])
  if (result?.error) return unknown()
  const output = typeof result === 'string' ? result : result?.stdout ?? ''
  const pid = parseSsPeerPid(output, { serverPort, clientPort })
  if (!pid) return unknown()
  try {
    const [cmdlineRaw, exe, status, cwd, stat, systemStat] = await Promise.all([
      readFile(`/proc/${pid}/cmdline`),
      readlink(`/proc/${pid}/exe`),
      readFile(`/proc/${pid}/status`),
      readlink(`/proc/${pid}/cwd`).catch(() => ''),
      readFile(`/proc/${pid}/stat`).catch(() => ''),
      readFile('/proc/stat').catch(() => ''),
    ])
    const argv = String(cmdlineRaw).split('\0').filter(Boolean)
    const uid = Number(/^Uid:\s+(\d+)/m.exec(String(status))?.[1] ?? -1)
    const ppid = Number(/^PPid:\s+(\d+)/m.exec(String(status))?.[1] ?? 0)
    if (uid < 0 || (hostUid !== null && uid !== hostUid)) {
      return { ...unknown(), pid, ppid, uid, user: '', exe: String(exe ?? ''), commandLine: argv.join(' ') }
    }
    return {
      pid, ppid, uid, user: hostUser, exe: String(exe ?? ''), argv,
      commandLine: argv.join(' '), cwd: String(cwd ?? ''),
      startedAt: startedAtFrom(stat, systemStat),
      verified: true,
    }
  } catch {
    return { ...unknown(), pid }
  }
}

function windowsQuery(serverPort, clientPort) {
  return '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); '
    + `$c = Get-NetTCPConnection -State Established -LocalAddress '127.0.0.1' -LocalPort ${clientPort} `
    + `-RemoteAddress '127.0.0.1' -RemotePort ${serverPort} -ErrorAction SilentlyContinue | Select-Object -First 1; `
    + 'if ($null -eq $c) { exit 1 }; '
    + '$p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"; '
    + 'if ($null -eq $p) { exit 2 }; '
    + '$o = Invoke-CimMethod -InputObject $p -MethodName GetOwner; '
    + '[pscustomobject]@{ pid = [int]$p.ProcessId; ppid = [int]$p.ParentProcessId; '
    + 'exe = [string]$p.ExecutablePath; commandLine = [string]$p.CommandLine; '
    + 'user = [string]$o.User; startedAt = [string]$p.CreationDate } | ConvertTo-Json -Compress'
}

export async function resolveWindowsCaller({
  serverPort, clientPort, run = windowsRun, hostUser = os.userInfo().username,
} = {}) {
  const result = await run(['-NoProfile', '-Command', windowsQuery(serverPort, clientPort)])
  if (result?.error) return unknown()
  const text = (typeof result === 'string' ? result : result?.stdout ?? '').replace(/^\uFEFF/, '').trim()
  if (text === '') return unknown()
  try {
    const row = JSON.parse(text)
    const pid = Number(row.pid)
    if (!Number.isInteger(pid) || pid <= 0) return unknown()
    const rawUser = String(row.user ?? '')
    const user = rawUser.includes('\\') ? rawUser.slice(rawUser.lastIndexOf('\\') + 1) : rawUser
    return {
      pid, ppid: Number(row.ppid ?? 0), user, exe: String(row.exe ?? ''),
      commandLine: String(row.commandLine ?? ''),
      startedAt: row.startedAt ? String(row.startedAt) : null,
      verified: user.toLowerCase() === String(hostUser).toLowerCase(),
    }
  } catch {
    return unknown()
  }
}

export function createIdentityResolver({ platform = process.platform, ...options } = {}) {
  return (ports) => (platform === 'win32'
    ? resolveWindowsCaller({ ...ports, ...options })
    : resolveLinuxCaller({ ...ports, ...options }))
}
