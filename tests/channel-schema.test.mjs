import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateRequestShape, validateValues, validateOutputBlock, validateProgress, validateCacheOption, validateAuthorizationOption } from '../src/channel/schema.mjs'

const base = {
  type: 'request', version: 1, title: '连接主机',
  description: '连接主机',
  fields: [
    { name: 'host', type: 'text', label: '主机', required: true, pattern: '^[a-z0-9.]+$' },
    { name: 'port', type: 'number', label: '端口', default: 22, min: 1, max: 65535 },
    { name: 'password', type: 'secret', label: '密码', required: true },
    { name: 'auth', type: 'select', label: '认证', options: [{ value: 'key', label: '密钥' }, { value: 'password', label: '密码' }], default: 'key' },
    { name: 'remember', type: 'boolean', label: '记住' },
    { name: 'note', type: 'textarea', label: '备注', maxLength: 20 },
  ],
}

test('合法请求规范化默认值与超时', () => {
  const result = validateRequestShape({ ...base }, { defaultTimeoutMs: 120000, maxTimeoutMs: 600000 })
  assert.equal(result.ok, true)
  assert.equal(result.request.timeoutMs, 120000)
  assert.equal(result.request.fields.find((field) => field.name === 'remember').default, false)
  assert.equal(result.request.fields.find((field) => field.name === 'port').default, 22)
})

test('省略按钮文案时请求不注入默认标签，提供时校验并保留', () => {
  const omitted = validateRequestShape({ type: 'request', version: 1, title: 'T', description: '测试', fields: [] })
  assert.equal(omitted.ok, true)
  assert.equal(Object.prototype.hasOwnProperty.call(omitted.request, 'submitLabel'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(omitted.request, 'cancelLabel'), false)

  const provided = validateRequestShape({
    type: 'request', version: 1, title: 'T', description: '测试', fields: [], submitLabel: 'Launch', cancelLabel: 'Abort',
  })
  assert.equal(provided.ok, true)
  assert.equal(provided.request.submitLabel, 'Launch')
  assert.equal(provided.request.cancelLabel, 'Abort')

  assert.equal(validateRequestShape({ type: 'request', version: 1, title: 'T', description: '测试', fields: [], submitLabel: '' }).ok, false)
  assert.equal(validateRequestShape({ type: 'request', version: 1, title: 'T', description: '测试', fields: [], cancelLabel: 5 }).ok, false)
})

test('秘密字段不接受默认值，未知字段被拒绝', () => {
  const withSecretDefault = { ...base, fields: [{ name: 'password', type: 'secret', label: '密码', default: 'x' }] }
  assert.equal(validateRequestShape(withSecretDefault).ok, false)
  assert.equal(validateRequestShape({ ...base, extra: true }).ok, false)
  assert.equal(validateRequestShape({ ...base, version: 2 }).ok, false)
})

test('答案校验拒绝缺失、越界、错误类型和多余字段，且错误信息不回显值', () => {
  const request = validateRequestShape(base).request
  assert.equal(validateValues(request, { host: 'db.local', password: 's3cret' }).ok, true)
  assert.equal(validateValues(request, { host: 'db.local', password: '' }).ok, false)
  assert.equal(validateValues(request, { host: 'BAD', password: 'x' }).ok, false)
  assert.equal(validateValues(request, { host: 'db.local', password: 'x', port: 70000 }).ok, false)
  assert.equal(validateValues(request, { host: 'db.local', password: 'x', port: '22' }).ok, false)
  const extra = validateValues(request, { host: 'db.local', password: 'x', unknown: 'y' })
  assert.equal(extra.ok, false)
  assert.equal(String(extra.error).includes('s3cret'), false)
})

test('显式 null 答案不套用默认值，必填字段为 null 失败', () => {
  const request = validateRequestShape(base).request
  const result = validateValues(request, { host: 'db.local', password: 'x', port: null, auth: null })
  assert.equal(result.ok, true)
  assert.equal(Object.prototype.hasOwnProperty.call(result.values, 'port'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(result.values, 'auth'), false)
  assert.equal(result.values.host, 'db.local')

  const missingRequired = validateValues(request, { host: null, password: 'x' })
  assert.equal(missingRequired.ok, false)
  assert.equal(missingRequired.error, '主机 必填')
})

test('输出块支持 text/token/link/image（常见图片格式），未知 kind 忽略', () => {
  assert.deepEqual(validateOutputBlock({ kind: 'text', text: 'hello' }), { ok: true, block: { kind: 'text', text: 'hello' } })
  assert.equal(validateOutputBlock({ kind: 'link', url: 'file:///etc/passwd' }).ok, false)
  assert.equal(validateOutputBlock({ kind: 'image', dataUrl: 'data:image/svg+xml;base64,AAAA' }).ok, false)
  assert.equal(validateOutputBlock({ kind: 'image', dataUrl: 'data:image/png;base64,AAAA' }).ok, true)
  assert.equal(validateOutputBlock({ kind: 'image', dataUrl: 'data:image/jpeg;base64,AAAA' }).ok, true)
  assert.equal(validateOutputBlock({ kind: 'image', dataUrl: 'data:image/webp;base64,AAAA' }).ok, true)
  assert.equal(validateOutputBlock({ kind: 'image', dataUrl: 'data:image/gif;base64,AAAA' }).ok, true)
  assert.deepEqual(validateOutputBlock({ kind: 'unknown-future' }), { ok: true, block: null })
})

test('进度校验百分比与标签', () => {
  assert.deepEqual(validateProgress({ label: '部署', percent: 42 }), { ok: true, progress: { label: '部署', percent: 42 } })
  assert.equal(validateProgress({ percent: 120 }).ok, false)
  assert.equal(validateProgress({}).ok, false)
})

test('未知输出 kind 即使 label 非法也被忽略', () => {
  assert.deepEqual(validateOutputBlock({ kind: 'unknown-future', label: 'x'.repeat(101) }), { ok: true, block: null })
  assert.deepEqual(validateOutputBlock({ kind: 'unknown-future', label: 42 }), { ok: true, block: null })
})

test('pattern 拒绝可能导致回溯的正则，同时保留安全正则', () => {
  const shape = (pattern) => ({ ...base, fields: [{ name: 'host', type: 'text', label: '主机', pattern }] })
  const unsafe = [
    '(a+)+$',
    '(a|aa)+',
    '(?:a+)+',
    '(a{1,2})+',
    '^(a)\\1$',
    '^(?=a)a$',
    '^(?<=a)a$',
  ]
  for (const pattern of unsafe) {
    const result = validateRequestShape(shape(pattern))
    assert.equal(result.ok, false, pattern)
    assert.equal(result.error, 'pattern 不安全')
    assert.equal(Object.prototype.hasOwnProperty.call(result, 'request'), false)
  }
  const safe = [
    '^[a-z.]+$',
    '^[a-z0-9.]+$',
    '^(?:ab)+$',
    '^(a\\|b)+$',
    '^([+])+$',
    '^[(?=]+$',
  ]
  for (const pattern of safe) {
    const result = validateRequestShape(shape(pattern))
    assert.equal(result.ok, true, pattern)
    assert.equal(result.request.fields[0].pattern, pattern)
  }
})

test('答案校验不会执行人工构造的不安全 pattern', () => {
  const field = { name: 'host', type: 'text', label: '主机', required: false, pattern: '(a+)+$' }
  const result = validateValues({ fields: [field] }, { host: 'aaaa' })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'pattern 不安全')
})

test('description 必填并按原文保留', () => {
  assert.equal(validateRequestShape({ ...base, description: undefined }).ok, false)
  assert.equal(validateRequestShape({ ...base, description: '' }).ok, false)
  assert.equal(validateRequestShape({ ...base, description: 'x'.repeat(2001) }).ok, false)
  const raw = '  连接\r\n主机  '
  const checked = validateRequestShape({ ...base, description: raw })
  assert.equal(checked.ok, true)
  assert.equal(checked.request.description, raw)
})

test('cache 选项只接受 1..1440 分钟与 1..200 次整数', () => {
  assert.deepEqual(validateCacheOption({ ttlMinutes: 15, maxUses: 50 }), { ok: true, cache: { ttlMinutes: 15, maxUses: 50 } })
  assert.deepEqual(validateCacheOption({ ttlMinutes: 1440, maxUses: 200 }), { ok: true, cache: { ttlMinutes: 1440, maxUses: 200 } })
  assert.equal(validateRequestShape({ ...base, cache: { ttlMinutes: 15, maxUses: 50 } }).ok, false)
  for (const bad of [
    null, [], 'x', {},
    { ttlMinutes: 0, maxUses: 50 },
    { ttlMinutes: 1441, maxUses: 50 },
    { ttlMinutes: 15, maxUses: 0 },
    { ttlMinutes: 15, maxUses: 201 },
    { ttlMinutes: 1.5, maxUses: 50 },
    { ttlMinutes: 15, maxUses: 50, extra: true },
  ]) {
    assert.equal(validateCacheOption(bad).ok, false, JSON.stringify(bad))
  }
})

test('authorize 选项与 cache 选项使用相同的范围和属性限制', () => {
  assert.deepEqual(validateAuthorizationOption({ ttlMinutes: 15, maxUses: 50 }), {
    ok: true, authorization: { ttlMinutes: 15, maxUses: 50 },
  })
  for (const raw of [
    null, [], {}, { ttlMinutes: 0, maxUses: 50 }, { ttlMinutes: 1441, maxUses: 50 },
    { ttlMinutes: 15, maxUses: 0 }, { ttlMinutes: 15, maxUses: 201 },
    { ttlMinutes: 15, maxUses: 50, extra: true }, { ttlMinutes: 1.5, maxUses: 50 },
  ]) {
    assert.equal(validateAuthorizationOption(raw).ok, false, JSON.stringify(raw))
  }
})
