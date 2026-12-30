# dsh-shell-tools

> 当前版本：**V1.4.3** · 支持 Windows 10/11 与 Linux（银河麒麟 V10）· [The Unlicense](LICENSE)
> 仓库、插件包名、插件 ID 与桌面/自启入口均已改为 `dsh-shell-tools`；命令行入口为 `dsh-tools`（`dsh-ask` 保留）。旧版安装需卸载后重新安装。

DSH 的桌面客户端和网页端，是运行在同一个服务上的两套不同的壳。本项目让你可以方便地在两者之间切换，并且**共享同一套 profile 与资源**——于是你可以随时在桌面上干完活、切到浏览器里继续（进而实现远程操控）。

仓库：<https://github.com/tanjingdong/dsh-shell-tools>

## 它解决什么问题

DSH 的桌面客户端和 Web 版默认各用一套 profile，插件、设置、会话不共享；两者也不能同时稳定运行。手动切换要关进程、改目录、重启，还容易留下卡死的单实例窗口。

这个插件做了三件事：

1. 把 `%USERPROFILE%\.dsh\profiles\web`（Linux 为 `~/.dsh/profiles/web`）变成指向 `profiles\desktop` 的**联接**（Windows 目录联接 / Linux 符号链接），两个外壳从此读写同一份 profile；
2. 一个 launcher 负责"关旧壳 → 起新壳 → 确认真的起来了"，失败最多重试 3 次，并且**不会**在失败后自动拉起另一个外壳；
3. 一个侧栏按钮 + 配置页，把切换、上报方式、局域网发布都放进界面里。

## 环境要求

- Windows 10/11，已安装 DeepSeek Harness 桌面版（默认在 `%LOCALAPPDATA%\Programs\DeepSeek Harness`）；
- Linux（目标平台为银河麒麟 V10；deb 模式与源码模式均已完成验收），满足以下任一条件：
  - **deb 模式**：安装 DeepSeek Harness deb，应用位于 `/opt/deepseek-harness/deepseek-harness`（装在别处用 `DSH_APP` 覆盖）；
  - **源码模式**：设置 `DSH_TOOLS_SOURCE` 指向 DSH 源码仓库根目录，且仓库已构建（`apps/cli/src/bin.ts` 存在）；
- Node.js 可选：Windows 与 Linux deb 模式都使用 DSH 自带运行时；**源码模式需要 Node.js ≥ 20.11**（可用 `DSH_TOOLS_NODE` 指定）。
- 若 DSH 装在自定义 `DSH_APP` 位置且 PATH 中没有 `node`，请先导出 `DSH_TOOLS_NODE` 指向一个可用的运行时：
  安装脚本能自动探测的默认运行时只有 `/opt/deepseek-harness/deepseek-harness`。

## Windows 安装（新设备）

前置条件：

- Windows 10/11；
- 已装好 DeepSeek Harness **桌面版**（安装器会无窗口初始化 `%USERPROFILE%\.dsh\profiles\desktop`，**不需要**先启动一次）；
- **不需要安装 Node.js**：脚本会用 DSH 自带的运行时执行。

### 第 1 步：下载

打开 <https://github.com/tanjingdong/dsh-shell-tools/releases/latest>，在 **Assets** 里点 **Source code (zip)**。
不要选 `tar.gz`——Windows 自带解压不认这个格式。

如果 Windows 提示"文件来自其他计算机，可能被阻止"，先右键那个 zip → 属性 → 勾选**解除锁定**，再解压。

### 第 2 步：解压到固定位置

解压后会得到一个 `dsh-shell-tools-<版本号>` 这样的目录。把它放到一个以后不会随手删的地方，例如：

```
%USERPROFILE%\dsh-shell-tools
```

也就是 `C:\Users\你的用户名\dsh-shell-tools`。

**这个目录就是插件的安装位置，以后不能移动、改名或删除**——插件是以 `link:` 方式注册到 profile 的，路径一变插件就失效。

### 第 3 步：双击 `install.cmd`

`install.cmd` 只做一件事：找一个能跑 JavaScript 的运行时（PATH 里的 `node`，没有就用 DeepSeek Harness 自带的），
然后把实际工作交给 `setup\wizard.mjs`。**全程没有 PowerShell**。

它会依次做这些事，每一步都打印结果：

1. 找到 DeepSeek Harness（装在别处就设环境变量 `DSH_APP` 指向 `DeepSeek Harness.exe`）；
2. 初始化 `profiles\desktop`（不存在时无窗口创建，已存在则跳过）；
3. 如果检测到外壳正在运行，问你要不要停止它（回答 `y` 停止，直接回车则取消、什么也不改）；
4. 建立 profile 联接（`web` → `desktop`，原目录自动备份为 `web.bak-<时间戳>`）；
5. 把插件装进 desktop profile，并用 `--profile web --dump-config` 验证；
6. 在桌面创建「DSH 外壳工具」快捷方式（指向生成的启动器 `%USERPROFILE%\.dsh\launcher\dsh-start.cmd`，双击进菜单）；
7. 完成后按任意回车关闭窗口。

一切正常时会看到：

```
已初始化 desktop profile。
已建立联接并验证；原目录备份为 web.bak-<时间戳>
插件已安装进 desktop profile。
已生成启动器：C:\Users\<你>\.dsh\launcher\dsh-start.cmd
已创建菜单入口。
现在启动 WEB 吗？(Y/n)

安装完成：
  DSH 位置：C:\Users\<你>\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe
  插件目录：C:\Users\<你>\dsh-shell-tools
  启动器：C:\Users\<你>\.dsh\launcher\dsh-start.cmd
  入口：桌面快捷方式 C:\Users\<你>\Desktop\DSH 外壳工具.lnk
  联接：已建立（备份：C:\Users\<你>\.dsh\profiles\web.bak-<时间戳>）
  WEB 已启动（地址见上方 CLI 输出）。
```

### 第 4 步：启动并确认

```powershell
.\dsh-tools.cmd client
```

桌面客户端起来后，**侧栏底部会出现「⇄」按钮**。进「插件 → dsh-shell-tools → 配置」可以设置上报方式、勾选要发布的网卡、创建桌面快捷方式。

### 卸载

双击同一个目录里的 **`uninstall.cmd`**：它会移除插件、删掉本插件创建的那个桌面快捷方式
（只在快捷方式仍指向本插件启动器时才删除；同名但指向别处的会保留），
并询问是否把 `web` 回滚成之前的备份。插件目录本身可以直接删除。

### 升级

把新版本的 zip 解压后**覆盖**这个目录里的文件，重启一次外壳即可（路径不变，`link:` 不用重装）。若新版本改动了插件入口，再双击一次 `install.cmd`。

> 联接是**全局改动**：`profiles\web` 从此指向 `profiles\desktop`。回滚见文末「回滚」。

## Linux 安装与使用

Linux 与 Windows 走同一套向导和启动器，只是入口脚本不同。所有写操作都在用户目录，**不需要 sudo**。

### 安装

```sh
sh setup/install.sh
```

`install.sh` 只负责挑一个能运行 `setup/wizard.mjs` 的运行时，按以下优先级选择：

1. `DSH_TOOLS_NODE` 指定的可执行文件；
2. `/opt/deepseek-harness/deepseek-harness`（DSH 自带运行时，自动设置 `ELECTRON_RUN_AS_NODE=1`）；
3. PATH 中的 `node`。

向导内部定位 DSH 的顺序（deb 优先，其次源码）：

1. **deb 模式**：`DSH_APP`（默认 `/opt/deepseek-harness/deepseek-harness`）存在时使用；CLI 通过 `ELECTRON_RUN_AS_NODE=1 <应用> --expose-internals <app.asar>/.../cli.js` 执行；
2. **源码模式**：deb 不存在，且 `DSH_TOOLS_SOURCE` 指向的仓库含 `apps/cli/src/bin.ts` 时，用 `<node 或 DSH_TOOLS_NODE> --import tsx/esm apps/cli/src/bin.ts` 执行；
3. 两者都不存在时仍按 deb 处理，安装时报告找不到 DSH。

向导会：初始化 `~/.dsh/profiles/desktop`（**不需要**先手动启动一次）、把 `~/.dsh/profiles/web` 做成指向 `desktop` 的符号链接（原目录备份为 `web.bak-<时间戳>`）、安装插件并用 `--dump-config` 验证、生成启动器 `~/.dsh/launcher/dsh-start.sh`、写入应用菜单与桌面入口 `dsh-shell-tools.desktop`，最后询问是否立即启动 WEB。

### 菜单

双击应用菜单或桌面上的「DeepSeek Harness」，或运行：

```sh
~/.dsh/launcher/dsh-start.sh
```

无参数默认进入 8 项菜单。**每次显示菜单前都会先显示当前状态**（外壳、PID、端口与带 token 的地址；没有外壳运行时显示「没有外壳在运行」），执行动作后自动回到菜单并刷新状态；状态读取失败只提示原因，不会退出菜单：

```
当前：web（PID 12345）（端口 3080）
地址：http://127.0.0.1:3080/?token=...

DSH 外壳工具

  1) 启动 GUI
  2) 启动 WEB 服务
  3) 查看当前运行状态
  4) 停止当前服务
  5) 重启当前服务
  6) 注册开机自启（WEB）
  7) 卸载开机自启（WEB）
  8) 退出

选择 [1-8]：
```

也可以在命令行直接执行 `client` / `web` / `status` / `stop` / `restart` / `autostart on|off` / `launcher generate`。

### 开机自启

菜单第 6 项（或 `dsh-start.sh autostart on`）写入 XDG 自启项：

```
~/.config/autostart/dsh-shell-tools-web.desktop
```

内容为 `Exec=<启动器> web`、`Terminal=false`，即开机后走**正常的 WEB 启动流程**（探测端口、按配置上报地址），不是不报地址的静默模式。第 7 项（或 `autostart off`）删除该文件。

### 启动器与入口

- 启动器：`~/.dsh/launcher/dsh-start.sh`，内嵌插件目录、模式与运行时，安装时生成；
- 应用菜单：`~/.local/share/applications/dsh-shell-tools.desktop`；
- 桌面图标：`XDG_DESKTOP_DIR`（未设置时问 `xdg-user-dir DESKTOP`，再取不到时 `~/Desktop`）下的同名 `.desktop`；
- 启动器丢失或需要重建时：

```sh
sh setup/install.sh
```

（或 `node src/cli.mjs launcher generate`，需 DSH 可用。）

### 覆盖变量

| 变量 | 作用 |
|---|---|
| `DSH_TOOLS_NODE` | 指定 Node 运行时（`install.sh` 的首选，源码模式使用） |
| `DSH_TOOLS_SOURCE` | 源码仓库根目录，启用源码模式 |
| `DSH_APP` | DSH 应用可执行文件路径，默认 `/opt/deepseek-harness/deepseek-harness` |

### 卸载

```sh
sh setup/uninstall.sh
```

移除插件、菜单入口、启动器与自启项，并询问是否把 `web` 回滚成备份；插件目录本身可以直接删除。

## 使用

```powershell
dsh-tools              # 无参数：菜单
dsh-tools client       # 启动桌面客户端（确认 host 与监听端口都出现才算成功）
dsh-tools web          # 启动浏览器 Web（固定优先 3080，被占用才在 3081–3099 取空闲端口）
dsh-tools status       # 当前谁在跑（有地址时一并打印）
dsh-tools stop         # 停止当前外壳
dsh-tools stop --now   # 立即结束，不等待优雅退出
```

也可以双击桌面快捷方式（配置页里可以一键创建），跑完后窗口会等你按任意键再关闭。

Linux 下把上面的 `dsh-tools` 换成启动器脚本，参数完全相同：

```sh
~/.dsh/launcher/dsh-start.sh client
~/.dsh/launcher/dsh-start.sh status
```

## 配置

侧栏 → **插件** → `dsh-shell-tools` → **配置**。配置存在
`%USERPROFILE%\.dsh\launcher\report-config.json`（Linux 为 `~/.dsh/launcher/report-config.json`），**保存即生效**。

### 切换成功后的上报（四个通道，各自独立开关）

| 通道 | 默认 | 说明 |
|---|---|---|
| 打开本地浏览器 | 开 | 打开带 token 的地址；关掉后启动器不再自己开浏览器 |
| 复制到剪贴板 | 开 | 把同一个地址放进剪贴板 |
| 弹窗 | 开 | 桌面弹窗显示地址 |
| 发送到网络 | 关 | 自填 API 地址 + JSON 模板，`POST`、5 秒超时、不重试 |

默认 JSON 模板保持不变：

```json
{"text":"DSH 外壳已切换到 {target}：{url}"}
```

模板占位符：

| 占位符 | 值 |
|---|---|
| `{url}` | 带 token 的完整地址 |
| `{token}` | 仅 token |
| `{port}` | 端口 |
| `{target}` | `web` 或 `client` |
| `{time}` | ISO 时间 |
| `{IP_addresses}` | 监听的网卡地址列表（IPv4，多个用英文逗号分隔；仅回环或未选网卡时为 `127.0.0.1`，切到桌面客户端时为空串） |

未知的 `{...}` 原样保留，替换后必须仍是合法 JSON。切到桌面客户端时没有浏览器地址，`{url}` 与 `{token}` 为空串。

企业微信机器人示例：

```json
{"msgtype":"text","text":{"content":"DSH 外壳已启动：{target}\n地址：{url}\n网卡：{IP_addresses}\n时间：{time}"}}
```

「发送测试」会用示例地址（包括示例 IP 地址列表）渲染模板并真实发送一次。

### 网络发布

- **首次启动自动发布**：`report-config.json` 尚不存在时，WEB 首次启动会自动发布到当前所有非回环 IPv4 网卡（包括 VPN 网卡，如 `100.100.0.4`），并把这组地址写入配置，同时打印中文安全提示；
- **之后尊重配置**：配置已存在（哪怕是显式的空列表）就不再自动添加，用户可在 Web 配置页收窄或清空；
- **本机网卡**：页面现场探测本机 IPv4 网卡，勾选即发布（relay 把网页端口转发到这些地址）；
- **手动添加地址**：给此刻没连上的网卡（VPN 断线等）预留；
- **只绑定回环**：勾上后不启动 relay，只有 `127.0.0.1` 能访问；
- `{IP_addresses}` 上报的正是这次 Web 实际发布的网卡地址列表；没有发布网卡时为 `127.0.0.1`。

DSH 不允许监听 `0.0.0.0`，配置页也不接受：DSH 始终只绑定 `127.0.0.1`，由 relay 把端口发布到配置的每个地址。

安全提示：该服务具备终端与文件能力，请只在可信网络发布；首次启动后请到 Web 配置页确认并收窄发布列表。

## DSH 前后端安全交互通道

本机进程可以通过 `dsh-ask` 向 DSH Web 前端请求输入，或向前端展示 token、图片（例如调用方自行生成的二维码位图）、进度等输出。输入值只返回发起请求的进程或经用户授权的内存缓存，不进入会话记录、工具结果或模型上下文。

外部调用方（看不到插件源码的开发者/Agent）的独立契约见 [docs/contract/interaction-channel-v1.md](docs/contract/interaction-channel-v1.md)。

1. 在插件配置页打开“安全交互通道”。白名单中的调用方请求直接进入卡片；白名单外的请求也会展示，用户需要勾选“允许本次”或“临时授权此调用方”后才能提交。临时授权只存在于 Host 进程内存中，按用户、可执行文件和完整参数匹配，可设置有效期和次数；设置页“临时授权”分区可查看和删除。白名单显式关闭时所有调用方不需要“允许本次”，但未验证调用方仍不能临时授权或缓存。
2. 脚本调用：`dsh-ask --request request.json`。
3. 请求格式示例：`{"type":"request","version":1,"title":"连接主机","description":"连接生产主机","fields":[{"name":"password","type":"secret","label":"密码","required":true}]}`；字段类型支持 `text` / `secret` / `number` / `select` / `boolean` / `textarea`。`description` 必填，长度为 1–2000 个字符；`description` 按原文参与缓存键（不做裁剪或换行归一化），缓存命中要求同来源、同字段结构、同请求说明。本地端点文件为 `~/.dsh/launcher/channel/endpoint.json`（Windows 在 `%USERPROFILE%\.dsh\launcher\channel\endpoint.json`）。
4. 远程 Web shell 通过 DSH Web 的认证访问时同样可用；远程访问建议启用 HTTPS/TLS。
5. 缓存授权：请求卡片仅在身份已验证且请求包含字段时显示“允许复用本次输入（包含敏感字段）”；默认不勾选，勾选后默认复用 15 分钟、最多 50 次，可分别设为 1–1440 分钟和 1–200 次。临时授权与缓存独立勾选、共用卡片上的有效期/次数输入，但分别计数。缓存只存在于 Host 内存中，不写磁盘、不进入日志、审计或会话；命中时直接返回 `status: "cached"` 并关闭调用方连接，不显示卡片，也不接收后续输出/进度；缓存命中仍要求调用方在白名单或临时授权内，每次命中都会重新校验身份与授权。插件设置页的“缓存答复”分区只显示元数据，可手动刷新和删除。`dsh-ask` 收到 `status: "cached"` 的结果时会打印结果并以退出码 0 结束。

## 日志与排查

全部在 `%USERPROFILE%\.dsh\launcher\logs\`（Linux 为 `~/.dsh/launcher/logs/`）：

| 文件 | 内容 |
|---|---|
| `<时间戳>.log` | launcher 每次运行的输出；失败时终端会打印本次路径 |
| `web-host-<端口>.log` | Web host 自己的 stdout/stderr（含 token 地址），每次启动覆盖 |
| `url-dialog.log` / `url-clipboard.log` | Windows 下弹窗与剪贴板 PowerShell 的输出；Linux 使用 `xdg-open`、`wl-copy`/`xclip`/`xsel`、`zenity`/`kdialog`，失败信息写入运行日志 |

常见问题：

- **配置页 `读取配置失败（403）`**：你正通过局域网地址访问，而宿主是旧版本（旧代码只允许回环 `Host`）。重启外壳即可；新版允许回环与私网 IPv4，仍然拒绝公网域名（防 DNS rebinding）。
- **配置页 404**：宿主没加载到新路由，同样是旧进程——重启外壳。
- **切到已在运行的外壳"没反应"**：面板会明确提示「当前已经是 X，不需要切换」。
- **`client-not-ready`**：桌面客户端没在 20 秒内出现 host 与监听端口，多半是上一个实例没退干净；`dsh-tools stop --now` 后重试。
- **快捷方式双击后窗口一闪而过**：请用配置页创建的快捷方式（它指向 `dsh-tools-menu.cmd`），它会在结束时等你按键。

## 安全

- 带 token 的地址等同于本次登录凭证。**发送到网络**会把它交给对方，默认关闭；只填你信任的接口。
- 插件的 HTTP 路由只接受回环与私网 IPv4 的 `Host`，公网域名一律拒绝。
- `cutover` 改的是全局 profile 布局，会影响你其它 DSH 用法——务必读一遍上面的说明。

## 回滚

```powershell
node setup\cutover.mjs --revert "C:\Users\<你>\.dsh\profiles\web.bak-<时间戳>"
```

Linux：

```sh
node setup/cutover.mjs --revert ~/.dsh/profiles/web.bak-<时间戳>
```

没有 PATH `node` 时，把 `node` 换成 `DSH_TOOLS_NODE` 指向的运行时，或用
`ELECTRON_RUN_AS_NODE=1 /opt/deepseek-harness/deepseek-harness` 代替。

移除插件（两个外壳都关着）：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
$exe = "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe"
$cli = "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js"
& $exe --expose-internals $cli plugin --profile desktop remove dsh-shell-tools
```

## 开发

```powershell
npm test        # node --test；CI 在 windows-latest 的 Node 20 / 22 / 24 上运行
```

结构：`index.mjs`（插件宿主半侧：路由、上报接线）、`client.js`（浏览器半侧：侧栏面板 + 配置页）、
`src/`（launcher、relay、进程、配置、上报等纯 Node 模块）、`setup/`（环境切换与安装）、`tests/`。

版本变更见 [CHANGELOG.md](CHANGELOG.md)。

## 许可证

[The Unlicense](LICENSE)——公有领域，作者谭靖东。可自由使用、修改、再发布，无需署名。
