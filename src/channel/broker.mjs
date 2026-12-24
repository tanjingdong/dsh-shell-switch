import { randomUUID } from 'node:crypto'
import os from 'node:os'
import { matchesWhitelist } from './config.mjs'
import { validateValues } from './schema.mjs'

export function createBroker({
  getConfig, audit = null, now = () => Date.now(), newId = () => randomUUID(),
  setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, doneRetentionMs = 15000,
} = {}) {
  const entries = new Map()
  const iso = (ms) => new Date(ms).toISOString()
  const callerOf = (identity) => ({
    pid: identity?.pid ?? 0, ppid: identity?.ppid ?? 0, user: identity?.user ?? '',
    exe: identity?.exe ?? '', commandLine: identity?.commandLine ?? '',
    cwd: identity?.cwd ?? '', startedAt: identity?.startedAt ?? null,
    verified: identity?.verified === true,
  })
  const auditEntry = (id, request, identity, outcome, blocked, durationMs) => {
    if (!audit) return
    void audit.record({
      id, title: request.title, fieldNames: request.fields.map((field) => field.name),
      caller: callerOf(identity), outcome, blocked, durationMs,
    })
  }
  function publicEntry(entry) {
    return {
      id: entry.id, status: entry.status, title: entry.request.title, description: entry.request.description,
      ...(entry.request.submitLabel === undefined ? {} : { submitLabel: entry.request.submitLabel }),
      ...(entry.request.cancelLabel === undefined ? {} : { cancelLabel: entry.request.cancelLabel }),
      fields: entry.request.fields.map((field) => ({ ...field })),
      output: entry.outputs.map((block) => ({ ...block })),
      progress: entry.progress ? { ...entry.progress } : null,
      host: os.hostname(),
      caller: callerOf(entry.identity),
      createdAt: iso(entry.createdAt), expiresAt: iso(entry.expiresAt),
      remainingMs: Math.max(0, entry.expiresAt - now()),
    }
  }
  function finish(entry, status, values) {
    if (entry.finished) return
    entry.finished = true
    entry.status = status
    if (entry.timer) { clearTimeoutFn(entry.timer); entry.timer = null }
    try {
      entry.connection.send({ type: 'result', status, ...(status === 'submitted' ? { values } : {}) })
    } catch { /* 调用方已断开 */ }
    if (status !== 'submitted') {
      try { entry.connection.close() } catch { /* 已断开 */ }
    }
    auditEntry(entry.id, entry.request, entry.identity, status, false, now() - entry.createdAt)
    entry.cleanupTimer = setTimeoutFn(() => {
      entries.delete(entry.id)
      try { entry.connection.close() } catch { /* 已断开 */ }
    }, doneRetentionMs)
    entry.cleanupTimer?.unref?.()
  }
  function accept({ identity, request, connection }) {
    const config = getConfig()
    const id = newId()
    const createdAt = now()
    if (!matchesWhitelist(config, identity)) {
      auditEntry(id, request, identity, 'denied', true, 0)
      try { connection.send({ type: 'result', status: 'denied' }); connection.close() } catch { /* 已断开 */ }
      return { ok: false, status: 'denied' }
    }
    const pending = [...entries.values()].filter((entry) => !entry.finished).length
    if (pending >= config.maxPending) {
      auditEntry(id, request, identity, 'too-many-requests', true, 0)
      try { connection.send({ type: 'result', status: 'too-many-requests' }); connection.close() } catch { /* 已断开 */ }
      return { ok: false, status: 'too-many-requests' }
    }
    const entry = {
      id, identity, request, connection, status: 'queued',
      outputs: request.output.map((block) => ({ ...block })), progress: null,
      createdAt, expiresAt: createdAt + request.timeoutMs, finished: false,
      timer: null, cleanupTimer: null,
    }
    entries.set(id, entry)
    entry.timer = setTimeoutFn(() => finish(entry, 'timeout'), request.timeoutMs)
    entry.timer?.unref?.()
    try { connection.send({ type: 'accepted', requestId: id, expiresAt: iso(entry.expiresAt) }) } catch { /* 已断开 */ }
    return { ok: true, id }
  }
  function answer(id, rawValues) {
    const entry = entries.get(id)
    if (!entry) return { ok: false, error: '请求不存在或已结束' }
    if (entry.finished) return { ok: false, error: '请求已结束' }
    const checked = validateValues(entry.request, rawValues)
    if (!checked.ok) return { ok: false, error: checked.error }
    finish(entry, 'submitted', checked.values)
    return { ok: true }
  }
  function cancel(id) {
    const entry = entries.get(id)
    if (!entry) return { ok: false, error: '请求不存在或已结束' }
    if (entry.finished) return { ok: false, error: '请求已结束' }
    finish(entry, 'cancelled')
    return { ok: true }
  }
  function output(id, block) {
    const entry = entries.get(id)
    if (!entry || entry.status === 'cancelled' || entry.status === 'timeout') return false
    if (!block || typeof block !== 'object' || typeof block.kind !== 'string') return false
    entry.outputs.push({ ...block })
    return true
  }
  function progress(id, data) {
    const entry = entries.get(id)
    if (!entry || entry.status === 'cancelled' || entry.status === 'timeout') return false
    entry.progress = { ...(data ?? {}) }
    return true
  }
  function connectionClosed(id) {
    const entry = entries.get(id)
    if (!entry) return
    if (!entry.finished) finish(entry, 'cancelled')
  }
  function state() {
    return {
      requests: [...entries.values()]
        .sort((left, right) => left.createdAt - right.createdAt)
        .map(publicEntry),
    }
  }
  function dispose() {
    for (const entry of entries.values()) {
      if (entry.timer) clearTimeoutFn(entry.timer)
      if (entry.cleanupTimer) clearTimeoutFn(entry.cleanupTimer)
      if (!entry.finished) {
        try { entry.connection.send({ type: 'result', status: 'cancelled' }) } catch { /* 已断开 */ }
        try { entry.connection.close() } catch { /* 已断开 */ }
      }
    }
    entries.clear()
  }
  return { accept, answer, cancel, output, progress, connectionClosed, state, dispose }
}
