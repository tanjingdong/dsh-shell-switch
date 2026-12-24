import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createAuditLog } from '../src/channel/audit.mjs'

test('审计只保存调用方与结果元数据，并按上限保留最近记录', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-audit-'))
  try {
    const file = path.join(home, 'channel-audit.jsonl')
    const config = { audit: { enabled: true, maxEntries: 2, retentionDays: 7 } }
    let clock = Date.parse('2026-12-24T00:00:00.000Z')
    const audit = createAuditLog({ file, getConfig: () => config, now: () => new Date(clock) })
    await audit.record({ id: 'a', outcome: 'submitted', title: 'one' })
    clock += 1000
    await audit.record({ id: 'b', outcome: 'denied', title: 'two' })
    clock += 1000
    await audit.record({ id: 'c', outcome: 'cancelled', title: 'three' })
    const entries = await audit.list()
    assert.deepEqual(entries.map((entry) => entry.id), ['c', 'b'])
    const text = await fs.readFile(file, 'utf8')
    assert.equal(text.includes('secret-value'), false)
    assert.deepEqual(Object.keys(entries[0]).includes('values'), false)
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('审计投影允许的元数据字段并丢弃未知字段与调用方时间戳', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-audit-'))
  try {
    const file = path.join(home, 'channel-audit.jsonl')
    const config = { audit: { enabled: true, maxEntries: 10, retentionDays: 7 } }
    const clock = Date.parse('2026-12-24T00:00:00.000Z')
    const audit = createAuditLog({ file, getConfig: () => config, now: () => new Date(clock) })
    await audit.record({
      id: 'req-1',
      title: '部署',
      fieldNames: ['password', 'token'],
      outcome: 'submitted',
      blocked: false,
      durationMs: 42,
      at: '1999-01-01T00:00:00.000Z',
      values: ['secret-value'],
      secret: 'secret-value',
      output: [{ text: 'secret-value' }],
      caller: {
        pid: 7, ppid: 1, user: 'u', exe: '/bin/tool', commandLine: '/bin/tool',
        cwd: '/tmp', startedAt: null, verified: true,
        secret: 'secret-value', values: ['secret-value'],
      },
    })
    const entries = await audit.list()
    assert.equal(entries.length, 1)
    const [entry] = entries
    assert.deepEqual(entry, {
      id: 'req-1',
      title: '部署',
      fieldNames: ['password', 'token'],
      outcome: 'submitted',
      blocked: false,
      durationMs: 42,
      caller: {
        pid: 7, ppid: 1, user: 'u', exe: '/bin/tool', commandLine: '/bin/tool',
        cwd: '/tmp', startedAt: null, verified: true,
      },
      at: '2026-12-24T00:00:00.000Z',
    })
    const text = await fs.readFile(file, 'utf8')
    assert.equal(text.includes('secret-value'), false)
    assert.equal(text.includes('"values"'), false)
    assert.equal(text.includes('"secret"'), false)
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('审计丢弃类型不合法的字段和对象型敏感值', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-channel-audit-'))
  try {
    const file = path.join(home, 'channel-audit.jsonl')
    const config = { audit: { enabled: true, maxEntries: 10, retentionDays: 7 } }
    const clock = Date.parse('2026-12-24T00:00:00.000Z')
    const audit = createAuditLog({ file, getConfig: () => config, now: () => new Date(clock) })
    await audit.record({
      id: 'req-2',
      title: { text: 'secret-value' },
      outcome: ['secret-value'],
      fieldNames: ['ok', { name: 'secret-value' }],
      blocked: 'yes',
      durationMs: Number.POSITIVE_INFINITY,
      caller: {
        exe: { path: 'secret-value' },
        user: ['secret-value'],
        pid: { value: 7 },
        verified: { value: 'secret-value' },
      },
    })
    const entries = await audit.list()
    assert.equal(entries.length, 1)
    assert.deepEqual(entries[0], {
      id: 'req-2',
      caller: {},
      at: '2026-12-24T00:00:00.000Z',
    })
    const text = await fs.readFile(file, 'utf8')
    assert.equal(text.includes('secret-value'), false)
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
})
