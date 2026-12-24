import * as win from './procs.mjs'
import * as linux from './procs-linux.mjs'

/**
 * 按平台返回进程/端口工具集，签名与 Windows 实现对齐。
 * collectDescendants 是纯函数，两种平台共用 Windows 模块的实现。
 */
export function createProcessTools({ platform = process.platform } = {}) {
  if (platform === 'linux') {
    return {
      listProcesses: linux.listProcessesLinux,
      killTree: linux.killTreeLinux,
      listListeningPorts: linux.listListeningPortsLinux,
      isWebHost: linux.isWebHostLinux,
      isDesktopHost: linux.isDesktopHostLinux,
      isElectronShell: linux.isElectronShellLinux,
      isRelayProcess: linux.isRelayProcessLinux,
      collectDescendants: win.collectDescendants,
    }
  }
  return {
    listProcesses: win.listProcesses,
    killTree: win.killTree,
    listListeningPorts: win.listListeningPorts,
    isWebHost: win.isWebHost,
    isDesktopHost: win.isDesktopHost,
    isElectronShell: win.isElectronShell,
    isRelayProcess: win.isRelayProcess,
    collectDescendants: win.collectDescendants,
  }
}
