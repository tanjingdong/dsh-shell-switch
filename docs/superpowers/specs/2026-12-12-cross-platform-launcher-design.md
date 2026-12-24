# dsh-shell-switch 跨平台启动器设计

- 日期：2026-12-12
- 状态：已评审、已实现（1.1.0）
- 版本目标：1.1.0
- 涉及平台：Windows 10/11、银河麒麟 V10（Debian 系 Linux）

## 1. 背景与目标

`dsh-shell-switch` 目前仅支持 Windows：通过 profile 联接让桌面客户端与 Web 外壳共享同一份 profile，并提供 launcher、relay、通知上报与配置页。

本次为插件增加**启动器生成**能力，并把插件本身移植到 Linux，使两个平台行为一致：

1. 安装时自动生成一个"启动器脚本"（Windows 为 `.cmd`，Linux 为 `.sh`）；
2. 启动器以菜单方式提供日常操作（启动、状态、停止、重启、开机自启管理）；
3. 启动器是薄封装：只负责定位运行时与插件目录，实际逻辑复用 Node 侧 launcher；
4. 通知通道、网络发布地址等行为配置**只**来自插件配置（`~/.dsh/launcher/report-config.json`），启动器内嵌参数只负责"找到运行时和插件"；
5. Linux 端同样建立 `web → desktop` 的 profile 联接，保持与 Windows 一致的能力。

## 2. 非目标

- 不修改 DSH 本体或上游插件。
- 不在 Web 配置页新增"生成启动器"按钮；生成入口是安装器，另提供 CLI 重建命令用于修复。
- 不引入需要 root 的安装步骤；deb 只负责安装 DSH 本体，插件、启动器、自启都在用户目录。
- 不做静默/后台启动模式；开机自启执行完整启动流程，通知照常触发。
- 菜单不包含打开/复制地址、查看日志、编辑配置、外壳切换、网络发布开关等项；这些属于插件配置或状态展示的范畴。

## 3. 决策记录

| 主题 | 决策 |
|---|---|
| 平台范围 | 跨平台；DSH 解析顺序：Linux deb 优先，其次显式设置 `DSH_SWITCH_SOURCE` 的源码目录（不做自动探测） |
| 脚本形态 | 薄封装 + 机器参数内嵌；行为配置以插件配置为唯一来源，内嵌值仅兜底定位 |
| 目标表达 | 单脚本：无参数进菜单；`web` / `client` 参数直接启动 |
| 菜单项 | 8 项：启动 GUI、启动 WEB、查看状态、停止、重启、注册自启（WEB）、卸载自启（WEB）、退出 |
| 开机自启 | 正常启动流程（不静默），通知按配置触发 |
| 生成时机 | 安装时自动生成；CLI 提供重建命令 |
| 安装收尾 | 询问 `现在启动 WEB 吗？(Y/n)`，默认启动 |
| Linux 联接 | 必须做；desktop profile 由安装器调用应用自带初始化逻辑无窗口创建 |
| Windows 初始化 | 同样改为无窗口初始化，不再要求用户先启动过一次桌面客户端 |
| profile 联接实现 | 共享"备份 → 联接 → 验证 → 回滚"；Windows junction，Linux symlink |

## 4. 架构

### 4.1 模块边界

| 模块 | 职责 |
|---|---|
| 共享核心（尽量复用现有代码） | launcher 编排（start/stop/restart/status）、菜单、state、日志、token URL 提取、HTTP 就绪探测、relay、webhook 上报 |
| `src/paths.mjs` | 跨平台路径解析；固定 win32 / POSIX 语义，平台可注入 |
| `src/platform.mjs` | 按宿主平台选择进程工具，导出统一接口（list/kill/ports/识别函数） |
| `src/procs.mjs` | Windows 进程与端口实现：PowerShell 查询、taskkill、关键进程保护 |
| `src/procs-linux.mjs` | Linux 进程与端口实现：`/proc/*/cmdline`、`ss -ltnp`、信号结束 |
| `src/menu-entry.mjs` | Linux 菜单项 `.desktop` 与 Windows 桌面快捷方式 |
| `src/launcher-script.mjs` | 双平台启动器脚本渲染、自检代码片段、写文件与权限 |
| `src/desktop-profile.mjs` | `ensureDesktopProfile()`：调用 DSH 应用自带 `initProfile` 无窗口初始化 desktop profile |
| `src/autostart.mjs` | 自启项的注册/卸载/状态查询（Linux XDG / Windows 启动文件夹） |
| `src/cli.mjs` | 命令与菜单：新增 `restart`、`autostart on/off`、`launcher generate`，菜单循环 |
| `setup/wizard.mjs` | 跨平台安装/卸载向导（调用上述模块） |
| `setup/install.sh` / `setup/uninstall.sh` | Linux 薄入口：找运行时后执行 wizard |

### 4.2 适配接口（每个平台实现）

```
resolvePaths(env)          // 所有路径
listProcesses()            // 进程列表 {pid, ppid, argv}
killTree(pid, opts)        // 结束进程
listListeningPorts(pid)    // 该进程监听的端口
spawnWebHost(args, logFile)// 启动 web host（detached）
spawnGui()                 // 启动桌面客户端
notify.openBrowser(url)    // 打开浏览器
notify.copyClipboard(url)  // 复制到剪贴板
notify.showDialog(url)     // 弹窗
autostart.register(scriptPath) / unregister() / status()
shortcut.createMenuEntry(scriptPath) // 菜单项/桌面快捷方式
profile.initDesktop(profilesDir)     // 无窗口初始化 desktop profile
```

### 4.3 数据流

- 安装：`install.sh/cmd` → wizard → 解析 DSH → ensureDesktopProfile → 备份并联接 → 注册插件 → 生成启动器 → 建入口 → 自检 → 询问启动 → 启动链。
- 启动：启动器 → 解析内嵌参数 → 自检 → `cli.mjs menu|web|client` → launcher 读 `report-config.json` → 启动 host → 就绪 → 提取 token → 通知。
- 自启：登录 → 自启项执行 `启动器 web` → 与手动"启动 WEB"完全同一条链路。

## 5. 安装与首次运行

### 5.1 入口

- Windows：`install.cmd` —— 依次尝试 `DSH_SWITCH_NODE`、DeepSeek Harness.exe（`ELECTRON_RUN_AS_NODE=1`）、PATH 中的 `node`，然后执行 `setup/wizard.mjs`。
- Linux：`install.sh` —— 依次尝试 `DSH_SWITCH_NODE`、`/opt/deepseek-harness/deepseek-harness`（`ELECTRON_RUN_AS_NODE=1`）、PATH 中的 `node`，然后执行 `setup/wizard.mjs`。
- 卸载对称：`uninstall.cmd` / `uninstall.sh`。

### 5.2 向导步骤（两平台一致）

1. 解析 DSH：
   - Linux deb：`/opt/deepseek-harness/deepseek-harness` 与 `resources/app.asar`；
   - Linux 源码：仅当显式设置 `DSH_SWITCH_SOURCE` 且仓库含 `apps/cli/src/bin.ts` 时启用；
   - Windows：沿用 `%LOCALAPPDATA%\Programs\DeepSeek Harness`。
2. `ensureDesktopProfile()`：若 `profiles/desktop/package.json` 不存在，调用应用自带模块初始化：
   - 模块：`<asar>/dsh/node_modules/@deepseek-ai/dsh-app-boot` 与 `dsh-official-bundles`；
   - bundle 列表：`[...PROFILE_TEMPLATES.web.bundles, '@deepseek-ai/dsh-desktop-host']`；
   - 源码模式：经 `node --import tsx/esm` 从工作区导入同两个模块；
   - 失败：中止安装，提示"请先启动一次桌面版，然后重跑安装器"（不建联接、不注册）。
3. cutover：`profiles/web` 已存在则备份为 `web.bak-<时间戳>`，然后建立 `web → desktop` 联接（Windows junction / Linux symlink）并验证解析结果。
4. 注册插件：`dsh plugin --profile desktop add link:<插件绝对目录>`，失败时打印 dsh 给出的诊断路径。
5. 生成启动器与入口（见第 6 节）。
6. 打印安装摘要：DSH 位置、插件位置、启动器路径、入口路径、联接状态。
7. 询问 `现在启动 WEB 吗？(Y/n)`，默认启动；启动失败不影响"安装已完成"的结论。

### 5.3 产物位置

| 产物 | 位置 |
|---|---|
| 启动器脚本 | `~/.dsh/launcher/dsh-start.sh`（0755）/ `%USERPROFILE%\.dsh\launcher\dsh-start.cmd` |
| Linux 菜单项 | `~/.local/share/applications/dsh-shell-switch.desktop` |
| Linux 桌面图标 | `xdg-user-dir DESKTOP`（无则 `~/Desktop`）下的同一 `.desktop` |
| Windows 快捷方式 | 桌面 `.lnk`，指向启动器脚本（菜单模式） |
| 日志 | `~/.dsh/launcher/logs/`（沿用） |

## 6. 启动器脚本

### 6.1 模板与内嵌参数

```bash
# ===== 机器相关参数（安装时生成，可手工修改；行为配置见 ~/.dsh/launcher/report-config.json）=====
PLUGIN_DIR="/home/user/dsh-shell-switch"
DSH_MODE="deb"                                   # deb | source
JS_RUNTIME="/opt/deepseek-harness/deepseek-harness"  # 需配合 ELECTRON_RUN_AS_NODE=1；或 node 路径
DSH_SOURCE_ROOT=""                               # source 模式的仓库目录
# ==================================================================================
```

Windows 模板为等价 `.cmd`，变量替换为 `set "PLUGIN_DIR=..."` 形式。路径允许空格，生成器负责引号/转义。

### 6.2 行为

- 无参数 → `menu`（菜单循环；8 退出后，Windows 入口 `pause` 等待按键）。
- `web` / `client` → 直接执行，用于自启项与快捷方式。
- 运行前自检：`JS_RUNTIME` 可执行、`PLUGIN_DIR/src/cli.mjs` 存在、`report-config.json` 可读（缺失按默认）；任一失败 → 中文提示"请重跑安装器"，Windows 下等待按键。
- 重建：在插件目录用当前 JS 运行时执行 `src/cli.mjs launcher generate`（安装器内部同一条实现）。

### 6.3 桌面入口

- Linux 菜单项 `.desktop`：`Terminal=true`（菜单需要交互终端），`Exec=<启动器>`。
- Linux 自启项 `.desktop`：`Terminal=false`，`Exec=<启动器> web`。
- Windows 快捷方式：目标为启动器脚本（无参数=菜单）；自启项为启动文件夹快捷方式，带 `web` 参数，窗口最小化。

## 7. 菜单与 CLI

### 7.1 菜单（循环）

```
1. 启动 GUI           -> client
2. 启动 WEB 服务       -> web
3. 查看当前运行状态    -> status（外壳、PID、端口、token 地址）
4. 停止当前服务        -> stop
5. 重启当前服务        -> restart（在跑：停止后同目标启动；没跑：启动 WEB）
6. 注册开机自启（WEB） -> autostart on
7. 卸载开机自启（WEB） -> autostart off
8. 退出
```

### 7.2 CLI 命令

`menu`（默认）、`client`、`web`、`status`、`stop`、`restart`、`autostart on|off`、`launcher generate`。
现有 `--force`、`--now`、`--json` 语义保持不变。

## 8. 平台适配细节

### 8.1 路径（paths）

| 项 | Windows | Linux |
|---|---|---|
| home | `%USERPROFILE%\.dsh`（或 `DSH_HOME`） | `~/.dsh`（或 `DSH_HOME`） |
| DSH 程序 | `%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe` | `/opt/deepseek-harness/deepseek-harness` 或源码目录 |
| CLI 入口 | `<asar>/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js` | 同左（deb）；源码为 `<repo>/apps/cli/src/bin.ts` |
| profile 目录 | `~/.dsh/profiles` | 同左 |

### 8.2 进程与端口

- Windows：沿用 PowerShell 查询。
- Linux：遍历 `/proc/*/cmdline` 获取 argv 与 ppid；用 `ss -ltnp` 解析监听端口并按 pid 关联。
- 识别规则：web host = 命令行含 `dsh-desktop-host/lib/cli.js` 且含 `web`（deb），或含 `apps/cli/src/bin.ts` 且含 `web`（源码）；GUI = Electron 可执行文件且无 `ELECTRON_RUN_AS_NODE`。
- 进程查询失败时报错并拒绝切换，不猜测。

### 8.3 启动 Web host 与 GUI

- Linux deb：`ELECTRON_RUN_AS_NODE=1 /opt/deepseek-harness/deepseek-harness --expose-internals <asar>/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js web --host <绑定IP> --port <端口> --no-open --trusted-host <地址:端口>...`，detached，stdout/stderr 写入 `logs/web-host-<端口>.log`。
- Linux 源码：`<node> --import tsx/esm <repo>/apps/cli/src/bin.ts web ...`，工作目录为仓库根；要求仓库已构建（`dev_tools/build.sh`）。
- Windows：保持现有 `DeepSeek Harness.exe --expose-internals ...`。
- GUI：启动 DSH 桌面程序；Linux 上启动前检查 `DISPLAY` 与程序存在，缺失时输出中文提示并返回菜单。
- 就绪判定：探测绑定地址的 HTTP `/`；token 从日志提取，15 秒超时；失败时结束本次启动的 host 与 relay。

### 8.4 通知通道

| 通道 | Windows | Linux（按序探测，缺失则记日志跳过） |
|---|---|---|
| 打开浏览器 | `cmd /c start` | `xdg-open` |
| 复制到剪贴板 | PowerShell | `wl-copy` / `xclip` / `xsel` |
| 弹窗 | PowerShell + WinForms | `zenity` / `kdialog` |
| 网络上报 | HTTP POST | HTTP POST（不变） |

### 8.5 开机自启

| 平台 | 实现 |
|---|---|
| Linux | 写/删 `~/.config/autostart/dsh-shell-switch-web.desktop`（`Exec=<启动器> web`，`X-GNOME-Autostart-enabled=true`） |
| Windows | 写/删启动文件夹 `.lnk`（指向启动器，参数 `web`，窗口最小化） |

自启执行完整启动流程；不静默、不抑制通知。

### 8.6 desktop profile 初始化

`src/desktop-profile.mjs` 统一实现，调用应用自带初始化模块；两个平台共用同一 bundle 列表。调用失败时返回可读错误，由向导降级提示。

## 9. 错误处理

| 阶段 | 情形 | 处理 |
|---|---|---|
| 安装 | 找不到 DSH | 中文报错并退出，不做任何改动 |
| 安装 | desktop profile 初始化失败 | 提示先启动一次桌面版后重跑；不建联接、不注册 |
| 安装 | 联接/验证失败 | 还原 `web.bak-<时间戳>` 为 `web`，报告原因 |
| 安装 | 插件注册失败 | 打印 dsh 诊断日志路径；联接保留以便重试 |
| 安装 | 启动器生成失败 | 安装仍视为成功，提示重跑安装器 |
| 运行 | 就绪超时 / token 缺失 | 清理本次进程与 relay，打印日志路径 |
| 运行 | 自检失败 | 中文提示重跑安装器，不打印堆栈 |
| 运行 | 通知工具缺失 | 记日志跳过，不影响启动 |
| 运行 | 进程查询失败 | 明确报错并拒绝切换 |

## 10. 兼容性与约束

- `package.json`：`os` 改为 `["win32","linux"]`；`files` 增加 `install.sh`、`uninstall.sh`。
- Windows 现有 `dsh-switch.cmd` / `dsh-switch-menu.cmd` 保留为开发与排障入口；现有测试套件必须全绿（重构涉及的测试随代码同步更新，不降低覆盖面）。
- 启动器内嵌绝对路径；插件目录移动后自检会失败并提示重跑安装器。
- Linux 联接依赖 DSH 应用内部模块；上游变更导致失败时走降级提示，不破坏已有 profile。
- deb 升级后重跑安装器即可重新校验/生成。
- token 地址等同于登录凭证：只发送到用户配置的通道；日志文件保持在用户目录。

## 11. 测试与验收

### 11.1 单元测试（扩展 `node --test`）

- 启动器脚本生成：Win/Linux golden 内容（空格路径、引号转义、自检片段）。
- `ensureDesktopProfile`：调用参数、失败降级（mock runner）。
- cutover：symlink 创建、备份、验证、回滚（临时目录真实执行）。
- 自启项：生成/删除/状态（mock fs）。
- 菜单渲染与 `restart` 语义。
- Linux procs 解析（`/proc/*/cmdline`、`ss` 输出 fixtures）、paths 探测优先级（deb > source）。
- 通知适配器工具探测（mock `existsSync`）。

### 11.2 集成验收（本机麒麟，使用临时 DSH_HOME 与插件副本；已完成：源码 + deb 模式）

1. 运行安装器：检查 desktop profile 初始化、`web → desktop` 联接、插件注册、启动器与 `.desktop` 产物。
2. 启动器菜单：启动 WEB → 查看状态 → 停止 → 重启。
3. 注册/卸载自启：检查 `~/.config/autostart` 文件增删（不重启系统）。
4. deb 模式与源码模式各执行一遍。

### 11.3 Windows

本机无法执行；以单元测试覆盖 + 现有手动验收 runbook。

## 12. 交付物

- 代码：`src/platform.mjs`、`src/procs.mjs`、`src/procs-linux.mjs`、`src/menu-entry.mjs`、`src/launcher-script.mjs`、`src/desktop-profile.mjs`、`src/autostart.mjs`、`setup/install.sh`、`setup/uninstall.sh`、`setup/wizard.mjs` 改造、`src/cli.mjs` 菜单扩展、`src/paths.mjs`/`src/web.mjs` 适配拆分。
- 文档：README（Linux 安装与使用）、CHANGELOG（1.1.0）、本设计文档。
- 版本：`1.1.0`。

## 13. 风险与后续

- **应用内部模块依赖**：`ensureDesktopProfile` 复用未公开导出的初始化逻辑；上游调整时需要同步适配（有降级路径）。
- **link: 依赖的 os 字段**：pnpm 可能拒绝在 Linux 安装 `os` 仅含 win32 的包；实现时先更新 `os`，并在集成验收中确认。
- **桌面环境差异**：通知工具（zenity/kdialog、剪贴板工具）在麒麟上的可用性不同；缺失时按设计跳过并记录。
- **Electron-as-Node 执行 ESM**：菜单与 launcher 为 `.mjs`，需在集成验收中确认 deb 运行时可直接执行（已完成：麒麟上 deb 模式验收通过，ESM 启动器可直接运行）。
- 后续可扩展：配置页提供"重建启动器"按钮；headless 启动目标；多实例端口策略统一。
