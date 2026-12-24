import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, lstat, readFile, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  applyCutover, parseCutoverArgs, planCutover, revertCutover, verifyCutover,
} from '../setup/cutover.mjs'

async function profileRoot() {
  const root = await mkdtemp(join(tmpdir(), 'dshcut-'))
  await mkdir(join(root, 'desktop'))
  return root
}

test('cutover renames a real dir to a backup and creates a junction', async () => {
  const root = await profileRoot()
  await mkdir(join(root, 'web'))
  await writeFile(join(root, 'web', 'package.json'), '{}')
  const { backupPath } = await applyCutover({
    profilesDir: root, now: '20261107-120000', platform: 'win32',
  })
  assert.equal(backupPath, join(root, 'web.bak-20261107-120000'))
  assert.equal((await lstat(join(root, 'web'))).isSymbolicLink(), true)
})

test('cutover is idempotent when web is already a junction', async () => {
  const root = await profileRoot()
  await applyCutover({ profilesDir: root, now: 'x' })
  const again = await applyCutover({ profilesDir: root, now: 'y' })
  assert.equal(again.backupPath, null)
  assert.deepEqual((await planCutover({ profilesDir: root, now: 'z' })).steps, [])
})

test('cutover repairs a junction that points somewhere else', async () => {
  const root = await profileRoot()
  await mkdir(join(root, 'other'))
  await symlink(join(root, 'other'), join(root, 'web'), 'junction')
  assert.deepEqual((await planCutover({ profilesDir: root, now: 'x' })).steps, ['rename-backup', 'create-link'])
  await assert.rejects(verifyCutover({ profilesDir: root }), /应指向/)
})

test('a repair ends with a verified junction to desktop', async () => {
  const root = await profileRoot()
  await mkdir(join(root, 'other'))
  await symlink(join(root, 'other'), join(root, 'web'), 'junction')
  const plan = await applyCutover({ profilesDir: root, now: 'fix' })
  assert.equal(plan.backupPath, join(root, 'web.bak-fix'))
  assert.equal(await verifyCutover({ profilesDir: root }), true)
})

test('cutover refuses to touch profiles while a shell is open', async () => {
  const root = await profileRoot()
  await mkdir(join(root, 'web'))
  await assert.rejects(
    applyCutover({ profilesDir: root, now: 'x', detect: async () => 'client' }),
    /先关闭/,
  )
  assert.equal((await lstat(join(root, 'web'))).isSymbolicLink(), false)
})

test('revertCutover restores the directory that was backed up', async () => {
  const root = await profileRoot()
  await mkdir(join(root, 'web'))
  await writeFile(join(root, 'web', 'package.json'), '{"kept":true}')
  const { backupPath } = await applyCutover({ profilesDir: root, now: 'r' })
  await revertCutover({ profilesDir: root, backupPath })
  assert.equal((await lstat(join(root, 'web'))).isSymbolicLink(), false)
  assert.match(await readFile(join(root, 'web', 'package.json'), 'utf8'), /kept/)
})

test('parseCutoverArgs reads the revert backup path', () => {
  assert.deepEqual(parseCutoverArgs([]), { revert: null })
  assert.deepEqual(parseCutoverArgs(['--revert', 'C:\\backup']), { revert: 'C:\\backup' })
  assert.throws(() => parseCutoverArgs(['--nope']), /未知参数/)
})

test('applyCutover 建立联接失败时还原备份目录', async () => {
  const root = await profileRoot()
  await mkdir(join(root, 'web'))
  await writeFile(join(root, 'web', 'package.json'), '{"kept":true}')
  await assert.rejects(
    applyCutover({
      profilesDir: root,
      now: 'fail',
      platform: 'linux',
      symlink: async () => { throw new Error('symlink 被拒绝') },
    }),
    /建立 profile 联接失败.*symlink 被拒绝/,
  )
  const restored = await lstat(join(root, 'web'))
  assert.equal(restored.isDirectory(), true)
  assert.equal(restored.isSymbolicLink(), false)
  assert.match(await readFile(join(root, 'web', 'package.json'), 'utf8'), /kept/)
  await assert.rejects(lstat(join(root, 'web.bak-fail')))
})

test('applyCutover 备份改名失败时保留原 web 目录', async () => {
  const root = await profileRoot()
  await mkdir(join(root, 'web'))
  await writeFile(join(root, 'web', 'package.json'), '{"kept":true}')
  // 预先占用备份路径（非空目录），让 rename 失败；此时不能删除原 web。
  await mkdir(join(root, 'web.bak-blocked'))
  await writeFile(join(root, 'web.bak-blocked', 'x'), 'x')
  await assert.rejects(
    applyCutover({ profilesDir: root, now: 'blocked', platform: 'linux' }),
    (error) => /建立 profile 联接失败/.test(error.message) && !/已还原/.test(error.message),
  )
  const kept = await lstat(join(root, 'web'))
  assert.equal(kept.isDirectory(), true)
  assert.match(await readFile(join(root, 'web', 'package.json'), 'utf8'), /kept/)
})

test('Linux 用 symlink 建立并验证 web → desktop', { skip: process.platform === 'win32' }, async () => {
  const base = await mkdtemp(join(tmpdir(), 'cutover-'))
  const profilesDir = join(base, 'profiles')
  await mkdir(join(profilesDir, 'desktop'), { recursive: true })
  await mkdir(join(profilesDir, 'web'), { recursive: true })
  const plan = await applyCutover({ profilesDir, platform: 'linux', now: 'T' })
  assert.equal(plan.backupPath, join(profilesDir, 'web.bak-T'))
  assert.equal((await lstat(join(profilesDir, 'web'))).isSymbolicLink(), true)
  await verifyCutover({ profilesDir })
  await revertCutover({ profilesDir, backupPath: plan.backupPath })
  assert.equal((await lstat(join(profilesDir, 'web'))).isDirectory(), true)
})

test('applyCutover 按平台选择联接类型：Linux 为 dir，win32 为 junction', { skip: process.platform === 'win32' }, async () => {
  const calls = []
  const recordingSymlink = async (target, linkPath, type) => {
    calls.push(type)
    return symlink(target, linkPath, type)
  }
  const linuxRoot = await profileRoot()
  await mkdir(join(linuxRoot, 'web'))
  await applyCutover({
    profilesDir: linuxRoot, now: 'L', platform: 'linux', symlink: recordingSymlink,
  })
  assert.equal(calls.at(-1), 'dir')
  assert.equal((await lstat(join(linuxRoot, 'web'))).isSymbolicLink(), true)

  const winRoot = await profileRoot()
  await mkdir(join(winRoot, 'web'))
  await applyCutover({
    profilesDir: winRoot, now: 'W', platform: 'win32', symlink: recordingSymlink,
  })
  assert.equal(calls.at(-1), 'junction')
  assert.equal((await lstat(join(winRoot, 'web'))).isSymbolicLink(), true)
})

test('verifyCutover 路径比较：Linux 大小写敏感，win32 忽略大小写', { skip: process.platform === 'win32' }, async () => {
  const root = await profileRoot()
  await symlink(join(root, 'Desktop'), join(root, 'web'), 'dir')
  await assert.rejects(verifyCutover({ profilesDir: root, platform: 'linux' }), /应指向/)
  const caseInsensitiveHost = await lstat(join(root, 'Desktop')).then(() => true, () => false)
  if (caseInsensitiveHost) return
  assert.equal(await verifyCutover({ profilesDir: root, platform: 'win32' }), true)
})
