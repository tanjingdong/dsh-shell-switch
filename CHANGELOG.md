# Changelog

本项目遵循[语义化版本](https://semver.org/lang/zh-CN/)。

## 1.4.3 — 2026-12-30

### 新增

- 安全交互通道增加临时授权：所有请求都会展示；未授权请求可勾选“允许本次”或“临时授权此调用方”，临时授权仅存 Host 内存、按完整启动来源匹配、支持有效期/次数，并在设置页“临时授权”分区查看和删除。
- “临时授权”和“缓存输入”可分别勾选，共用卡片上的有效期/次数输入，但分别计数；缓存命中仍要求调用方在白名单或临时授权内。

### 修复

- 修复安全交互通道配置读取失败后保存按钮被永久禁用、无法补加白名单的问题；增加“重试读取”和明确使用默认配置继续的恢复路径。
- 修复 Windows 启动器把绝对路径运行时交给 `where` 检测导致启动器误报运行时不存在的问题。

### 变更

- 软件、契约版本更新为 `V1.4.3`；协议版本保持 `1`。

## 1.4.2 — 2026-12-29

### 变更

- 优化插件设置页的布局与交互体验；同步修正网络通知占位符说明与实际不一致的问题。
- 版本号更新为 `1.4.2`。

## 1.4.1 — 2026-12-26

### 变更

- 版本号更新为 `1.4.1`；`package.json`、`VERSION`、README 当前版本与
  `tests/setup-scripts.test.mjs` 的版本断言同步更新。
- 仓库、插件包名/插件 ID、桌面与自启入口统一更名为 `dsh-shell-tools`；命令行入口改为 `dsh-tools`（`dsh-ask` 保留），路由前缀改为 `/dsh-tools`，相关环境变量同步改为 `DSH_TOOLS_*`。旧版插件安装需先卸载再安装。

### 文档

- 新增外部调用方契约 `docs/contract/interaction-channel-v1.md`（契约版本 V1.4.1，与软件版本同步；协议版本仍为 1），定义端点发现、NDJSON 协议、结果状态、缓存语义、安全责任与黑盒验收清单。

## 1.4.0 — 2026-12-25

### 新增

- **安全交互通道缓存**：用户在请求卡片上单次授权后，Host 在内存中保留本次输入（含敏感字段）供同来源、同字段结构、同请求说明的后续请求直接使用；支持 1–1440 分钟有效期的 `ttlMinutes` 与 1–200 次复用上限的 `maxUses`，默认 15 分钟 / 50 次。命中时返回 `status: "cached"` 并关闭连接，不显示卡片、不占用待处理名额，只写入一条 `outcome: "cached"` 最近请求记录；身份、白名单每次重新校验。设置页新增“缓存答复”分区，只显示元数据并支持刷新、删除。

### 变更

- 版本号更新为 `1.4.0`；`package.json`、`VERSION`、README 当前版本与
  `tests/setup-scripts.test.mjs` 的版本断言同步更新。
- 安全交互通道请求的 `description` 改为必填（1–2000 字符），按原文参与缓存键。
- `dsh-ask` 对 `status: "cached"` 的结果沿用成功退出码 0。

## 1.3.0 — 2026-12-25

### 新增

- **前后端安全交互通道**：本机进程可通过 `dsh-ask` 向 DSH Web 前端请求输入，或向前端输出 token、图片、链接与进度；
  输入值只返回发起请求的进程，不进入会话记录、工具结果、模型上下文、插件日志或审计。
  在插件配置页的“安全交互通道”分区可配置默认开启的白名单（初始列表为空，可关闭白名单允许本机进程），
  卡片会展示调用方进程信息与已验证标识；被白名单拦截的请求返回 `denied`，只在“最近请求”中记录。
  本机调用走 `127.0.0.1` 回环 TCP 与用户私有令牌端点文件（0600），浏览器不能直接访问；
  远程 Web shell 经 DSH Web 认证访问时同样可用，远程访问建议启用 HTTPS/TLS。

### 变更

- 版本号更新为 `1.3.0`；`package.json`、`VERSION`、README 当前版本与
  `tests/setup-scripts.test.mjs` 的版本断言同步更新。

## 1.2.0 — 2026-12-24

### 新增

- **上报模板变量 `{IP_addresses}`**：在「发送到网络」的 JSON 模板中可输出本次 Web 发布的网卡 IPv4 地址列表，
  多个地址用英文逗号分隔；仅回环或未选网卡时输出 `127.0.0.1`，切到桌面客户端时输出空串。
  配置页占位符说明同步补充，「发送测试」用示例地址渲染；初始默认模板保持不变。
- **菜单自动显示状态**：无参数菜单每次提示前自动显示当前外壳、PID、端口与带 token 地址，
  动作执行完回到菜单时刷新；状态读取失败只提示原因，不阻断后续操作。保留循环菜单与 `8) 退出`。

### 变更

- `package.json` 版本升至 `1.2.0`；README 重写并补充上述功能说明；`.gitignore` 补齐依赖、日志、
  覆盖率、编辑器与本地临时文件规则。
- `tests/setup-scripts.test.mjs` 的版本断言同步更新为 `1.2.0`。

## 1.1.0 — 2026-12-13

### 新增

- **跨平台启动器**：安装时生成启动器脚本——Linux 为 `~/.dsh/launcher/dsh-start.sh`，Windows 为
  `%USERPROFILE%\.dsh\launcher\dsh-start.cmd`。脚本内嵌插件目录、运行模式与运行时；`launcher generate` 可随时重建。
  无参数默认进入 8 项菜单：启动 GUI、启动 WEB、状态、停止、重启、注册自启、卸载自启、退出。
- **Linux 支持**（银河麒麟 V10）：
  - **安装入口**：`setup/install.sh` / `setup/uninstall.sh`，按 `DSH_TOOLS_NODE` →
    `/opt/deepseek-harness/deepseek-harness`（自动 `ELECTRON_RUN_AS_NODE=1`）→ PATH `node`
    的顺序选择运行时，实际工作交给 `setup/wizard.mjs`；
  - **deb / 源码双模式**：`DSH_APP`（默认 `/opt/deepseek-harness/deepseek-harness`）存在时走 deb；
    否则用 `DSH_TOOLS_SOURCE` 指向已构建的源码仓库，`DSH_TOOLS_NODE` 可指定 Node；
  - **profile 联接**：Linux 使用目录符号链接（Windows 保持 junction），桌面 profile 无需先手动启动即可初始化；
  - **菜单入口**：写入 `~/.local/share/applications/dsh-shell-tools.desktop` 与桌面目录；
  - **开机自启**：XDG autostart（`~/.config/autostart/dsh-shell-tools-web.desktop`），
    `Exec=<启动器> web`、`Terminal=false`，开机后走正常 WEB 启动流程；
  - **Linux 适配**：`/proc` 进程探测与 `ss` 端口解析、`xdg-open` 打开浏览器、`wl-copy`/`xclip`/`xsel`
    剪贴板、`zenity`/`kdialog` 弹窗。
- **首次启动自动发布**：WEB 首次启动（尚无 `report-config.json`）时自动发布到所有非回环 IPv4 网卡
  （含 VPN 网卡）并写入配置，同时打印中文安全提示；之后每次启动尊重配置，可在 Web 配置页收窄。
- **Windows 桌面路径修正**：菜单入口通过 PowerShell 以 UTF-8 查询真实桌面目录，兼容中文路径与 OneDrive 重定向。

### 变更

- `package.json`：`os` 改为 `["win32", "linux"]`，版本升至 `1.1.0`；
  `engines.node` 提升到 `>=20.11`（代码使用 `import.meta.dirname`）。
- Windows 现有行为与入口（`install.cmd` / `uninstall.cmd`）保持不变。

### 修复

- Windows 卸载只在桌面快捷方式仍指向本插件启动器时才删除；同名但指向别处的快捷方式保留。
- Linux 停止流程始终先发 `SIGTERM`；`--now`/`--force` 只在进程仍存活时升级为 `SIGKILL`，
  超时仍未结束会如实报告，而不是假装已停止。
- Linux 启动 GUI 前检查 `DISPLAY` 与可执行文件；缺失时给出中文提示并返回菜单，不再直接退出菜单循环。
- 安装器建立 profile 联接失败时自动把 `web.bak-<时间戳>` 还原为 `web`，避免留下“已备份、未联接”的状态。
- `stop` 会清掉状态里过期的端口与 token 地址；`status` 显示 PID，但停止后不再展示旧进程信息。

## 1.0.1 — 2026-11-25

### 新增

- **一键安装**：解压后双击 `install.cmd` 即可。脚本自动定位 DeepSeek Harness、检查 profile、
  检测正在运行的外壳并询问是否停止、建立联接、安装插件并验证、**在桌面创建启动器快捷方式**；
  **不需要安装 Node.js**，没装 node 时会使用 DSH 自带的运行时。
- **一键卸载**：双击 `uninstall.cmd`，移除插件、删掉本插件创建的桌面快捷方式
  （只在快捷方式仍指向本插件启动器时删除；同名但指向别处的会保留），并询问是否把 `web` 回滚成备份。
- `dsh-tools status --json`：给脚本用的机器可读输出。

### 说明

- 装配逻辑全部在 `setup/wizard.mjs`（普通 JavaScript），`install.cmd` / `uninstall.cmd`
  只负责挑运行时。最初的 PowerShell 版本已删除：Windows PowerShell 5.1 不等待 GUI 子进程，
  导致输出与退出码为空，且 `Test-Path` 看不进 `app.asar` 内部。

## 1.0.0 — 2026-11-08

首个公开版本。

### 功能

- **外壳切换**：`client` / `web` 双向切换，`status` 查看当前外壳与地址，`stop` 停止（`--now` 立即）。
- **共享 profile**：`profiles/web` 变成指向 `profiles/desktop` 的目录联接，两个外壳读写同一份插件、设置与会话；提供 `--revert` 回滚入口。
- **可靠性**：启动失败最多重试 3 次；每次尝试前重探端口；就绪探测同时要求 TCP 与 HTTP；客户端需确认 host 与监听端口都出现才算成功；结束外壳时按 pid 逐个处理并保护自身，永不触碰关键系统进程。
- **局域网发布**：独立 relay 进程把网页端口发布到勾选的本机网卡；「只绑定回环」可完全关闭发布；失败地址定期重试。
- **上报通道**（各自独立开关）：打开本地浏览器、复制到剪贴板、弹窗、发送到网络（自填 API 地址 + JSON 模板，占位符 `{url}` `{token}` `{port}` `{target}` `{time}`）。
- **配置页**：插件页 → `dsh-shell-tools` → 配置；现场探测本机网卡；保存即生效；「发送测试」可先验证接口。
- **桌面快捷方式**：一键在桌面创建启动器快捷方式，双击进入无参数菜单，结束时等待按键。
- **日志**：launcher、Web host、弹窗/剪贴板各自的日志文件，失败时终端直接给出路径。

### 已知限制

- 仅 Windows。
- 依赖 DSH 的内部插件约定（`plugins.row.config` 槽位、`webServer.register`），DSH 升级后可能需要同步调整。
- 结束桌面客户端时最多等待 10 秒优雅退出（可能有未保存内容）。
