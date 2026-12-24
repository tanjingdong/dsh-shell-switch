import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyToClipboardLinux, detectTool, openBrowserLinux, showDialogLinux } from '../src/notify-linux.mjs'
import { reportSwitch } from '../src/report.mjs'

test('按优先级挑命令', () => {
  assert.equal(detectTool(['wl-copy', 'xclip'], { whichFn: (n) => n === 'xclip' }), 'xclip')
  assert.equal(detectTool(['zenity'], { whichFn: () => false }), null)
})

test('openBrowser 使用 xdg-open', () => {
  const calls = []
  openBrowserLinux({ url: 'http://h', whichFn: () => true, spawnProcess: (c, a) => { calls.push([c, a]); return { unref() {} } } })
  assert.deepEqual(calls[0], ['xdg-open', ['http://h']])
})

test('缺少工具时抛出可读错误', () => {
  assert.throws(() => showDialogLinux({ url: 'u', whichFn: () => false }), (e) => e.code === 'notify-unavailable')
})

test('一个通道失败不影响 webhook', async () => {
  const sent = []
  const logs = []
  await reportSwitch({
    config: { report: { browser: true, clipboard: true, dialog: true, webhook: true }, webhook: { url: 'http://x', template: '{"url":"{url}"}' } },
    info: { url: 'u', token: 't', port: 1, target: 'web' },
    open: () => { throw new Error('无浏览器') },
    copy: () => { throw new Error('无剪贴板') },
    dialog: () => { throw new Error('无弹窗') },
    send: async (args) => { sent.push(args); return { ok: true } },
    log: (line) => logs.push(line),
  })
  assert.equal(sent.length, 1)
  assert.equal(logs.length, 3)
})
