import fs from 'node:fs/promises'
import path from 'node:path'

async function lstatSafe(target) {
  try {
    return await fs.lstat(target)
  } catch {
    return null
  }
}

function normalize(value, platform = process.platform) {
  const text = String(value ?? '').replaceAll('\\', '/')
  return platform === 'win32' ? text.toLowerCase() : text
}

/** Where a junction/symlink really points, or null when it is not one. */
async function linkTarget(target) {
  try {
    const raw = await fs.readlink(target)
    return path.resolve(path.dirname(target), raw)
  } catch {
    return null
  }
}

function defaultStamp() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/**
 * Prove the cutover landed: `web` must be a link that resolves to `desktop`.
 * A link to anywhere else is a broken cutover, not a finished one.
 */
export async function verifyCutover({ profilesDir, platform = process.platform }) {
  const web = path.join(profilesDir, 'web')
  const desktop = path.join(profilesDir, 'desktop')
  const target = await linkTarget(web)
  if (!target) throw new Error(`web 不是联接：${web}`)
  if (normalize(target, platform) !== normalize(path.resolve(desktop), platform)) {
    throw new Error(`web 联接到了 ${target}，应指向 ${desktop}`)
  }
  return true
}

/** Decide what the cutover must do without changing anything. */
export async function planCutover({ profilesDir, now = defaultStamp(), platform = process.platform }) {
  const web = path.join(profilesDir, 'web')
  const desktop = path.join(profilesDir, 'desktop')
  if (!(await lstatSafe(desktop))) throw new Error(`desktop profile 不存在：${desktop}`)
  const stat = await lstatSafe(web)
  if (stat && stat.isSymbolicLink()) {
    const target = await linkTarget(web)
    if (target && normalize(target, platform) === normalize(path.resolve(desktop), platform)) {
      return { steps: [], backupPath: null }
    }
    return {
      steps: ['rename-backup', 'create-link'],
      backupPath: path.join(profilesDir, `web.bak-${now}`),
    }
  }
  if (stat) {
    return {
      steps: ['rename-backup', 'create-link'],
      backupPath: path.join(profilesDir, `web.bak-${now}`),
    }
  }
  return { steps: ['create-link'], backupPath: null }
}

/**
 * Make `profiles/web` a link to `profiles/desktop`（Windows 用 junction，
 * Linux 用符号链接）. Idempotent, refuses while a shell holds the profiles,
 * and verifies the result before returning.
 */
export async function applyCutover({
  profilesDir, now, detect = async () => null, platform = process.platform, symlink = fs.symlink,
}) {
  const plan = await planCutover({ profilesDir, now, platform })
  if (plan.steps.length === 0) return plan
  const current = await detect()
  if (current !== null) {
    throw new Error('请先关闭桌面客户端与 Web 外壳，再建立联接')
  }
  const web = path.join(profilesDir, 'web')
  // 只有 rename 成功后才算“已有备份”；rename 自身失败时 web 仍是原目录，
  // 绝不能删除它去还原一个不存在的备份。
  let backedUp = false
  try {
    if (plan.steps.includes('rename-backup')) {
      await fs.rename(web, plan.backupPath)
      backedUp = true
    }
    await symlink(path.join(profilesDir, 'desktop'), web, platform === 'win32' ? 'junction' : 'dir')
    await verifyCutover({ profilesDir, platform })
  } catch (error) {
    // 失败时不能让 web 处于“已备份、未联接”的状态：把备份放回原位。
    if (backedUp) {
      try {
        await fs.rm(web, { force: true, recursive: true })
        await fs.rename(plan.backupPath, web)
      } catch (restoreError) {
        throw new Error(
          `建立 profile 联接失败：${error?.message ?? error}；`
          + `还原备份也失败：${restoreError?.message ?? restoreError}`,
        )
      }
    }
    throw new Error(
      `建立 profile 联接失败：${error?.message ?? error}`
      + (backedUp ? '（已还原原来的 web 目录）' : ''),
    )
  }
  return plan
}

/** Undo the cutover using the backup recorded by a previous run. */
export async function revertCutover({ profilesDir, backupPath }) {
  const web = path.join(profilesDir, 'web')
  await fs.rm(web, { force: true })
  if (backupPath) await fs.rename(backupPath, web)
}

/** `--revert <backup>` is the manual rollback entry point. */
export function parseCutoverArgs(argv = []) {
  let revert = null
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--revert') {
      revert = argv[index + 1] ?? null
      index += 1
      if (!revert) throw new Error('--revert 需要一个备份目录')
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }
  return { revert }
}

if (process.argv[1]?.endsWith('cutover.mjs')) {
  const { resolvePaths } = await import('../src/paths.mjs')
  const { detectCurrent } = await import('../src/launcher.mjs')
  const { profilesDir } = resolvePaths()
  try {
    const { revert } = parseCutoverArgs(process.argv.slice(2))
    if (revert) {
      await revertCutover({ profilesDir, backupPath: revert })
      process.stdout.write(`已回滚到 ${revert}\n`)
    } else {
      const plan = await applyCutover({
        profilesDir,
        detect: () => detectCurrent({ paths: resolvePaths() }),
      })
      process.stdout.write(plan.steps.length === 0
        ? 'web 已经是联接，无需改动\n'
        : `已建立联接并验证；原目录备份为 ${plan.backupPath ?? '(无)'}\n`)
    }
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exit(1)
  }
}
