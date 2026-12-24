import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  DEFAULT_REPORT_CONFIG, TEMPLATE_SAMPLE, collectPublishableAddresses, loadStartReportConfig,
  normalizeReportConfig, readReportConfig, renderTemplate, validateReportConfig,
  writeReportConfig,
} from '../src/report-config.mjs'

test('a missing or corrupt config file falls back to the defaults', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dshcfg-'))
  assert.deepEqual(await readReportConfig(join(root, 'nope.json')), DEFAULT_REPORT_CONFIG)
  await writeFile(join(root, 'bad.json'), '{oops')
  assert.deepEqual(await readReportConfig(join(root, 'bad.json')), DEFAULT_REPORT_CONFIG)
})

test('normalizeReportConfig keeps known keys and ignores junk', () => {
  const config = normalizeReportConfig({
    report: { clipboard: false, webhook: true },
    webhook: { url: '  http://x  ', template: '{"a":1}' },
    extra: true,
  })
  assert.deepEqual(config, {
    report: { browser: true, clipboard: false, dialog: true, webhook: true },
    webhook: { url: 'http://x', template: '{"a":1}' },
    network: { addresses: [], loopbackOnly: false },
  })
})

test('validation rejects a non-http url and a non-JSON template', () => {
  assert.deepEqual(validateReportConfig(normalizeReportConfig(DEFAULT_REPORT_CONFIG)), [])
  assert.match(
    validateReportConfig(normalizeReportConfig({ ...DEFAULT_REPORT_CONFIG, webhook: { url: 'ftp://x', template: '{}' } })).join(),
    /http/,
  )
  assert.match(
    validateReportConfig(normalizeReportConfig({ ...DEFAULT_REPORT_CONFIG, webhook: { url: '', template: '{oops' } })).join(),
    /JSON/,
  )
})

test('an unquoted number placeholder is still valid JSON after rendering', () => {
  const config = normalizeReportConfig({ webhook: { url: '', template: '{"n": {port}}' } })
  assert.deepEqual(validateReportConfig(config), [])
})

test('network defaults publish nothing, because interfaces are per-machine', () => {
  assert.deepEqual(DEFAULT_REPORT_CONFIG.network.addresses, [])
  assert.equal(DEFAULT_REPORT_CONFIG.network.loopbackOnly, false)
  assert.deepEqual(normalizeReportConfig({}).network.addresses, [])
})

test('the browser channel is on by default and only false turns it off', () => {
  assert.equal(DEFAULT_REPORT_CONFIG.report.browser, true)
  assert.equal(normalizeReportConfig({}).report.browser, true)
  assert.equal(normalizeReportConfig({ report: { browser: false } }).report.browser, false)
})

test('normalizeReportConfig trims and de-duplicates nothing, just cleans blanks', () => {
  const config = normalizeReportConfig({ network: { addresses: [' 10.0.0.1 ', '', '  '], loopbackOnly: true } })
  assert.deepEqual(config.network, { addresses: ['10.0.0.1'], loopbackOnly: true })
})

test('validation rejects 0.0.0.0 and anything that is not an IPv4 address', () => {
  const validate = (network) => validateReportConfig(normalizeReportConfig({ network })).join()
  assert.match(validate({ addresses: ['0.0.0.0'] }), /0\.0\.0\.0/)
  assert.match(validate({ addresses: ['not-an-ip'] }), /IPv4/)
  assert.deepEqual(validate({ addresses: [] }), '')
})

test('renderTemplate replaces only the known placeholders', () => {
  assert.equal(
    renderTemplate('{"u":"{url}","x":"{nope}"}', { url: 'http://h/?token=t' }),
    '{"u":"http://h/?token=t","x":"{nope}"}',
  )
  assert.equal(renderTemplate('{"u":"{url}"}', {}), '{"u":""}')
})

test('renderTemplate replaces {IP_addresses} with the comma-separated IP list', () => {
  assert.equal(
    renderTemplate('{"ips":"{IP_addresses}","x":"{nope}"}', { IP_addresses: '192.168.0.2,10.0.0.2' }),
    '{"ips":"192.168.0.2,10.0.0.2","x":"{nope}"}',
  )
})

test('the default message template stays unchanged', () => {
  assert.equal(
    DEFAULT_REPORT_CONFIG.webhook.template,
    '{"text":"DSH 外壳已切换到 {target}：{url}"}',
  )
})

test('the template sample renders {IP_addresses} as a JSON string', () => {
  assert.equal(
    renderTemplate('{"ips":"{IP_addresses}"}', TEMPLATE_SAMPLE),
    '{"ips":"192.168.0.2,10.0.0.2"}',
  )
})

test('collectPublishableAddresses 跳过内部网卡与 IPv6，去重并保持顺序', () => {
  const interfaces = {
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    wt0: [
      { address: '100.100.0.4', family: 'IPv4', internal: false },
      { address: 'fe80::1', family: 'IPv6', internal: false },
    ],
    eth0: [{ address: '10.0.0.2', family: 4, internal: false }],
    eth1: [{ address: '10.0.0.2', family: 'IPv4', internal: false }],
    down: null,
  }
  assert.deepEqual(collectPublishableAddresses(interfaces), ['100.100.0.4', '10.0.0.2'])
  assert.deepEqual(collectPublishableAddresses(undefined), [])
  assert.deepEqual(collectPublishableAddresses({}), [])
})

test('首次启动（文件不存在）写回全部可发布网卡并标记 firstRun', async () => {
  const writes = []
  const result = await loadStartReportConfig('/x/report-config.json', {
    exists: () => false,
    interfaces: () => ({
      lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
      eth0: [{ address: '10.0.0.2', family: 'IPv4', internal: false }],
    }),
    read: async () => { throw new Error('首次启动不应读文件') },
    write: async (file, config) => { writes.push([file, config]); return config },
  })
  assert.equal(result.firstRun, true)
  assert.deepEqual(result.config.network.addresses, ['10.0.0.2'])
  assert.equal(writes.length, 1)
  assert.equal(writes[0][0], '/x/report-config.json')
  assert.deepEqual(writes[0][1].network.addresses, ['10.0.0.2'])
})

test('文件已存在时只读取，不回写也不探测网卡', async () => {
  const existing = normalizeReportConfig({ network: { addresses: ['10.1.1.1'] } })
  let writes = 0
  const result = await loadStartReportConfig('/x/report-config.json', {
    exists: () => true,
    interfaces: () => { throw new Error('不应探测网卡') },
    read: async () => existing,
    write: async () => { writes += 1 },
  })
  assert.equal(result.firstRun, false)
  assert.deepEqual(result.config, existing)
  assert.equal(writes, 0)
})

test('已存在的显式空列表保持为空，不会自动补发', async () => {
  const empty = normalizeReportConfig({ network: { addresses: [] } })
  let writes = 0
  const result = await loadStartReportConfig('/x/report-config.json', {
    exists: () => true,
    interfaces: () => ({ eth0: [{ address: '10.0.0.2', family: 'IPv4', internal: false }] }),
    read: async () => empty,
    write: async () => { writes += 1 },
  })
  assert.equal(result.firstRun, false)
  assert.deepEqual(result.config.network.addresses, [])
  assert.equal(writes, 0)
})

test('loopbackOnly 配置既不自动发布也不回写', async () => {
  const loopback = normalizeReportConfig({ network: { loopbackOnly: true } })
  let writes = 0
  const result = await loadStartReportConfig('/x/report-config.json', {
    exists: () => true,
    interfaces: () => ({ eth0: [{ address: '10.0.0.2', family: 'IPv4', internal: false }] }),
    read: async () => loopback,
    write: async () => { writes += 1 },
  })
  assert.equal(result.config.network.loopbackOnly, true)
  assert.deepEqual(result.config.network.addresses, [])
  assert.equal(writes, 0)
})

test('首次启动没有可发布网卡时写回空列表', async () => {
  const writes = []
  const result = await loadStartReportConfig('/x/report-config.json', {
    exists: () => false,
    interfaces: () => ({ lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] }),
    read: async () => normalizeReportConfig(null),
    write: async (file, config) => { writes.push(config); return config },
  })
  assert.equal(result.firstRun, true)
  assert.deepEqual(result.config.network.addresses, [])
  assert.equal(writes.length, 1)
})

test('the file is written atomically and round-trips', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dshcfg-'))
  const file = join(root, 'report-config.json')
  await writeReportConfig(file, {
    report: { clipboard: false, dialog: true, webhook: false },
    webhook: { url: 'http://example.test/hook', template: '{"text":"{target}"}' },
  })
  const read = await readReportConfig(file)
  assert.equal(read.report.clipboard, false)
  assert.equal(read.webhook.url, 'http://example.test/hook')
  assert.match(await readFile(file, 'utf8'), /example\.test/)
})
