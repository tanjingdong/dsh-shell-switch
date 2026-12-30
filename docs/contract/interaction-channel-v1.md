# dsh-shell-tools 安全交互通道调用契约 V1.4.3

| 项目 | 值 |
|---|---|
| 契约版本 | V1.4.3 |
| 适用软件版本 | `dsh-shell-tools` V1.4.3 |
| 协议版本 | 1（端点与请求消息中的 `version`） |
| 状态 | 当前有效 |
| 更新日期 | 2026-12-30 |
| 读者 | 需要编写调用方代码、但看不到插件源码的开发者或 Agent |

> 契约版本与软件版本同步，不另设独立文档版本；文件名中的 `v1` 表示协议版本 1。

本文用 `MUST` / `MUST NOT` / `SHOULD` / `SHOULD NOT` / `MAY` 表示规范性强度，含义遵循 RFC 2119。所有 JSON 字段名、消息类型和状态值必须使用本文的英文原文，不要翻译。本文中的条款编号 `CH-x.y` 可用于实现、代码审查和黑盒验收时的引用。

本契约是黑盒契约：调用方不需要、也不应该依赖插件源码、内部模块、私有文件或 DSH 前端路由。阅读完本文即可实现调用方。

## 目录

1. [范围与不承诺内容](#1-范围与不承诺内容)
2. [术语与角色](#2-术语与角色)
3. [公开调用面](#3-公开调用面)
4. [快速开始](#4-快速开始)
5. [端点发现与传输](#5-端点发现与传输)
6. [会话状态机与消息流程](#6-会话状态机与消息流程)
7. [请求规范](#7-请求规范)
8. [输出与进度](#8-输出与进度)
9. [结果、错误与重试](#9-结果错误与重试)
10. [缓存语义](#10-缓存语义)
11. [安全责任](#11-安全责任)
12. [附录：`dsh-ask` CLI](#12-附录dsh-ask-cli)
13. [版本、兼容性与变更规则](#13-版本兼容性与变更规则)
14. [一致性验证清单](#14-一致性验证清单)

## 1. 范围与不承诺内容

**CH-1.1** 本契约定义本机进程作为调用方，如何通过 `dsh-shell-tools` 插件的安全交互通道向 DSH 前端请求用户输入或展示输出，以及如何接收最终结果。

**CH-1.2** 本契约覆盖：

- 本地端点的发现与连接；
- UTF-8 NDJSON 消息、请求/结果/输出/进度格式；
- 结果状态、错误语义和建议重试策略；
- 缓存授权及其对调用方可见的影响；
- 调用方必须遵守的敏感值保护责任。

**CH-1.3** 以下内容不属于调用方契约，调用方 MUST NOT 依赖：

- DSH Web 的 `/dsh-tools/...` 路由及任何前端内部接口；
- 卡片、设置页的 DOM、样式、文案或具体交互；
- 缓存哈希算法、内存数据结构、缓存文件、审计文件格式；
- 插件源码目录、模块名、内部版本号或函数签名；
- 服务端错误字符串的具体文字（只有 `status` 稳定）；
- DSH 的 Session、工具审批或 `ask_user_question` 协议。

**CH-1.4** 调用方 MUST 在能访问本地端点文件的同一台机器、同一 OS 用户下运行。本协议不提供远程调用方接口；远程 Web 用户回答请求属于 DSH 前端与 Host 之间的独立路径，不是调用方协议。

**CH-1.5** 安全交互通道不是无人值守接口。一次请求通常需要用户在 DSH 前端提交，或命中用户之前明确授权的缓存。调用方 MUST NOT 把“请求已发送”视为用户已同意执行任何操作。

## 2. 术语与角色

| 术语 | 含义 |
|---|---|
| 调用方（Caller） | 发起请求、接收结果的本机进程。调用方实现本契约。 |
| Host | `dsh-shell-tools` 插件在 DSH Host 侧运行的通道服务；负责验证、排队、鉴权和身份解析。 |
| 前端用户 | 在 DSH Web 前端看到卡片并填写/提交/取消的人。可以是通过本机或远程 Web 访问的已认证用户。 |
| 请求（Request） | 调用方发送的一次交互，包含标题、说明、字段、可选初始输出和超时。 |
| 待处理请求（Pending） | Host 已接受并排队或显示、尚未结束的请求。 |
| 结果（Result） | Host 通过连接发送的最终消息，含 `status`；只有 `submitted` 和 `cached` 含 `values`。 |
| 缓存（Cache） | 用户在前端卡片上明确授权后，Host 在内存中保存的、可供后续匹配请求复用的输入值。调用方不能直接写入或强制启用。 |
| 调用方身份（Caller Identity） | Host 通过操作系统等信息源获得的调用进程信息；用于白名单和缓存来源键。 |

## 3. 公开调用面

**CH-3.1** 调用方有两类公开入口：

1. **本地 TCP + NDJSON 协议（本契约的主契约）**：适用于任意语言、任意进程。调用方只需要端点文件路径和本文协议定义。
2. **`dsh-ask` CLI（附录中的便利封装）**：CLI 路径由插件安装位置决定，当前不保证在全局 `PATH` 中；部署方必须向调用方提供可执行文件路径或把其加入 `PATH`。CLI 的可执行文件位置不属于协议本身的稳定表面。

**CH-3.2** 调用方 MUST NOT 使用 DSH Web 主机路由（例如 `/dsh-tools/channel/*`）代替本契约。那些路由使用 DSH Web 的 owner 认证，面向插件前端，不是本机调用方接口。

**CH-3.3** 调用方 SHOULD 优先实现第 5–10 节的本地协议。若确实使用 CLI，调用方只需遵守第 12 节的 CLI 调用包装规则，不需要实现 TCP 细节；但 CLI 仍需读取端点并遵守相同的安全责任。

**CH-3.4** 当前插件以 `dsh-shell-tools` 作为包名/插件 ID。调用方不应自行生成或猜测插件目录路径；端点文件路径是发现通道的入口。

## 4. 快速开始

**CH-4.1** 典型正常流程：

```text
调用方                                   Host                       前端用户
  | ---- hello (version/token) -----------> |                            |
  | ---- request -------------------------> |                            |
  | <--- accepted (requestId/expiresAt) --- |                            |
  | ---- output / progress ---------------> | ---- 展示给用户 ---------> |
  |                                        | <--- 提交/取消/超时 -------- |
  | <--- result (submitted/cancelled/...) - |                            |
  | ---- close ---------------------------> |                            |
```

缓存命中流程：

```text
调用方                                   Host
  | ---- hello (version/token) -----------> |
  | ---- request -------------------------> |
  | <--- result (status: "cached", values) - |   （没有 accepted、没有卡片）
  | ---- close ---------------------------> |
```

**CH-4.2** 以下是最小 Node.js 调用方示例，仅供参考，不替代规范性条款。它不打印 `values`，也不处理输出/进度流；生产代码应按第 9、10、11 节处理结果和安全。

```js
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

export async function callChannel(request) {
  const home = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
  const endpointFile = process.env.DSH_CHANNEL_ENDPOINT
    ?? path.join(home, 'launcher', 'channel', 'endpoint.json')
  const endpoint = JSON.parse(await fs.readFile(endpointFile, 'utf8'))
  if (endpoint.version !== 1 || !Number.isInteger(endpoint.port)
      || typeof endpoint.token !== 'string' || endpoint.token === '') {
    throw new Error('channel-endpoint-invalid')
  }

  return await new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port: endpoint.port })
    let buffer = ''
    let settled = false
    const done = (error, result) => {
      if (settled) return
      settled = true
      socket.destroy()
      if (error) reject(error)
      else resolve(result)
    }
    socket.setEncoding('utf8')
    socket.on('connect', () => {
      socket.write(JSON.stringify({ type: 'hello', version: 1, token: endpoint.token }) + '\n')
      socket.write(JSON.stringify({
        type: 'request',
        version: 1,
        title: request.title,
        description: request.description,
        fields: request.fields ?? [],
        output: request.output ?? [],
        ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
        ...(request.submitLabel === undefined ? {} : { submitLabel: request.submitLabel }),
        ...(request.cancelLabel === undefined ? {} : { cancelLabel: request.cancelLabel }),
      }) + '\n')
    })
    socket.on('data', (chunk) => {
      buffer += chunk
      for (;;) {
        const newline = buffer.indexOf('\n')
        if (newline < 0) break
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (!line.trim()) continue
        let message
        try { message = JSON.parse(line) } catch { continue }
        if (message.type === 'result') done(null, message)
      }
    })
    socket.on('error', (error) => done(error))
    socket.on('close', () => done(new Error('channel-closed')))
  })
}
```

**CH-4.3** 调用方 MUST 检查 `result.status`；只有 `submitted` 和 `cached` 表示拿到了可使用的值。`cached` 可能在没有 `accepted` 的情况下直接到达。

## 5. 端点发现与传输

### 5.1 端点文件

**CH-5.1** 端点文件默认位置：

- Linux：`$DSH_HOME/launcher/channel/endpoint.json`，`DSH_HOME` 未设置时为 `~/.dsh`
- Windows：`%USERPROFILE%\.dsh\launcher\channel\endpoint.json`

**CH-5.2** 测试或部署覆盖：若环境变量 `DSH_CHANNEL_ENDPOINT` 已设置，调用方 MUST 优先读取该文件。CLI 也遵守这个覆盖。

**CH-5.3** 端点文件是一个 JSON 对象，当前包含：

```json
{
  "version": 1,
  "host": "127.0.0.1",
  "port": 43123,
  "token": "<随机令牌>",
  "pid": 12345
}
```

**CH-5.4** 调用方 MUST 验证 `version === 1`、`port` 为整数、`token` 为非空字符串。`host` 当前固定为 `127.0.0.1`；调用方 MUST 只连接 `127.0.0.1`，MUST NOT 把端点中的地址替换成其他主机。`pid` 仅作诊断信息。

**CH-5.5** 端点文件和其目录由 Host 以仅当前 OS 用户可读的权限写入（目录 0700、文件 0600）。令牌是 bearer secret：调用方 MUST NOT 写入日志、错误信息、命令行参数或持久化存储。

**CH-5.6** 端点文件不存在或无法解析，通常表示 DSH 未运行、通道未启用或尚未完成启动。调用方 MUST 把它报告为“通道不可用”，不能猜测端口、扫描端口或回退到旧的硬编码地址。

### 5.2 连接与帧格式

**CH-5.7** 传输为 TCP 回环连接，只连接 `127.0.0.1`；不提供 TLS，安全边界由同一 OS 用户权限和令牌文件权限提供。调用方 MUST NOT 将通道用于跨机通信。

**CH-5.8** 协议是 UTF-8 的换行分隔 JSON（NDJSON）。每个 JSON 消息占一行，以 `\n` 结束；解析方 MUST 忽略空行，并保留跨 TCP 分片缓冲。单行上限为 4 MiB；超过上限连接会被断开。

**CH-5.9** 握手超时当前为 10 秒；握手阶段未完成会被断开。服务端当前最多接受 64 个并发连接，超过的直接关闭；调用方 SHOULD 控制并发并在连接被关闭时按本地错误处理。

**CH-5.10** 一条连接只承载一个请求。连接建立后，调用方 MUST 先发送 `hello`，再发送 `request`；收到最终 `result` 后 SHOULD 关闭连接。调用方 MUST NOT 在同一连接上发送第二个请求。

**CH-5.11** 调用方没有单独的 `cancel` 消息。若要放弃尚未得到结果的请求，调用方关闭连接即可；Host 会把尚未完成的请求标记为取消。关闭连接不等于收到取消确认，调用方 MUST NOT 期待关闭后还能收到结果。

## 6. 会话状态机与消息流程

**CH-6.1** 调用方发送的消息类型：

| 消息 | 适用阶段 | 说明 |
|---|---|---|
| `hello` | 连接后的第一行 | 版本与令牌认证 |
| `request` | 握手后的第二行 | 一次完整交互请求 |
| `output` | 收到 `accepted` 后、结果前 | 追加输出块给前端展示 |
| `progress` | 收到 `accepted` 后、结果前 | 更新进度给前端展示 |

**CH-6.2** Host 发送的消息类型：

| 消息 | 说明 |
|---|---|
| `accepted` | Host 已接受请求并进入待处理队列；`{type:"accepted", requestId, expiresAt}` |
| `result` | 最终结果；`{type:"result", status, ...}`；可能是 `values`、`error` 或两者都无 |

Host 不会向调用方发送 `output` 或 `progress`；它们是调用方单向发送、由前端展示的展示事件，没有确认消息。

**CH-6.3** 主机处理顺序：

1. 读取 `hello`，验证 `type:"hello"`、`version:1` 和令牌；失败发送 `denied`（可带 `error:"bad-token"`）并关闭。
2. 读取 `request`，校验请求 schema；不合法发送 `result` 状态 `bad-request` 并关闭。
3. 解析调用方身份并计算 `authorization`：白名单被显式关闭或命中持久白名单时为 `whitelist`；否则身份已验证且命中 Host 内存临时授权时为 `temporary`；其余为 `none`。白名单未命中不再直接返回 `denied`。
4. 仅当 `authorization` 为 `whitelist` 或 `temporary` 且调用方身份已验证时检查输入缓存；命中发送 `result` 状态 `cached` 并关闭（**此路径没有 `accepted`**）；若 `authorization` 为 `temporary`，同时扣减 1 次临时授权次数。
5. 若当前待处理数量达到配置上限（默认 8，可配置 1–64），发送 `result` 状态 `too-many-requests` 并关闭；此路径不扣减临时授权次数。
6. 若 `authorization` 为 `temporary`，此时扣减 1 次临时授权次数；`none` 不扣减。发送 `accepted`，请求进入待处理队列。
7. 对 `authorization:"none"` 的请求，用户必须勾选“允许本次”或（仅身份已验证时）“临时授权此调用方”后才能提交；只勾选缓存输入不能代替授权；用户也可以取消或等待超时。等待期间调用方可发送 `output`/`progress`。
8. 发送最终 `result`：提交为 `submitted`（带 `values`），用户取消为 `cancelled`（不带 `values`），超时为 `timeout`（不带 `values`）。

**CH-6.4** 调用方 MUST 能处理 `result` 在任意时刻到达：`bad-request`、`denied`、`too-many-requests`、`cached` 都可能没有 `accepted`。**不要先阻塞等待 `accepted` 再读取行**，否则可能丢结果或死锁。

**CH-6.5** `accepted` 的 `requestId` 是本次待处理请求的标识（字符串）；`expiresAt` 是 ISO 8601 时间字符串。它们用于 Host 端关联和诊断，调用方不需要用它们来提交答案；调用方 MUST NOT 生成自己的 `requestId`。

## 7. 请求规范

### 7.1 顶层结构

**CH-7.1** 请求必须是 JSON 对象，包含 `type` 和 `version`，未知顶层字段会被拒绝（`bad-request`）。

| 字段 | 必填 | 类型与约束 |
|---|---|---|
| `type` | MUST | 固定字符串 `"request"` |
| `version` | MUST | 整数 `1` |
| `title` | MUST | 非空字符串，1–200 字符；显示给用户并记入请求元数据 |
| `description` | MUST | 非空字符串，1–2000 字符；**按原文保存**，不做 trim、换行归一化或大小写变换；参与缓存键 |
| `timeoutMs` | MAY | 整数，至少 1000；上限为 Host 配置的 `maxTimeoutMs`（默认 600000）；省略使用 Host 默认值（默认 120000） |
| `submitLabel` | MAY | 非空字符串，1–40 字符；省略使用前端默认文案 |
| `cancelLabel` | MAY | 非空字符串，1–40 字符；省略使用前端默认文案 |
| `fields` | MAY | 字段对象数组，最多 16 个；省略等于 `[]` |
| `output` | MAY | 初始输出块数组，最多 32 个；省略等于 `[]` |

**CH-7.2** `fields` 为空时形成输出/展示型请求：没有输入字段，用户可以关闭/确认；成功结果通常是 `submitted` 且 `values` 为空对象。此类请求不会显示或创建可供后续字段请求命中的缓存。

### 7.2 字段对象

**CH-7.3** 每个字段允许的键为：`name`、`type`、`label`、`description`、`placeholder`、`default`、`required`、`min`、`max`、`maxLength`、`pattern`、`options`。出现未知属性、重复 `name` 或超过 16 个字段时，整个请求返回 `bad-request`。

| 属性 | 必填 | 约束 |
|---|---|---|
| `name` | MUST | 字符串，匹配 `[A-Za-z_][A-Za-z0-9_.-]*`，最长 64；在请求内唯一 |
| `type` | MUST | `text` / `secret` / `number` / `select` / `boolean` / `textarea` |
| `label` | MUST | 非空字符串，最长 100 |
| `description` | MAY | 字符串，最长 500 |
| `placeholder` | MAY | 字符串，最长 100 |
| `required` | MAY | 布尔值；省略为 `false` |
| `default` | MAY | 必须是该字段类型的合法值；`secret` 不允许 `default`；省略时 `boolean` 默认 `false` |

各类型的额外约束：

| type | 值类型 | 允许的属性与限制 |
|---|---|---|
| `text` | string | `maxLength` 1–8192；`pattern` 最长 200，必须是 Host 接受的安全正则；可用 `default` |
| `secret` | string | `maxLength` 1–8192；**禁止 `default`**；禁止 `pattern`；值不会写日志/审计 |
| `number` | number | 有限数值；`min`/`max` 为有限数且 `min <= max`；可用 `default` |
| `select` | string | `options` 为 1–50 个对象；`value` 是非空字符串、最长 200、在选项内唯一；`label` 非空、最长 100；`description` 可选、最长 300；`default` 必须是某个选项的 `value` |
| `boolean` | boolean | 省略时默认 `false`；前端初始值为 `false` |
| `textarea` | string | `maxLength` 1–8192；禁止 `pattern`；可用 `default` |

**CH-7.4** 不适用于某类型的属性必须省略，例如 `number` 上的 `maxLength`、`text` 上的 `min`、`select` 以外的 `options` 都会导致 `bad-request`。

**CH-7.5** `pattern` 只对 `text` 生效。Host 会拒绝可能造成灾难性回溯的正则（包括反向引用、前后瞻、以及包含量词/选择分支的量词化分组）；调用方 SHOULD 使用简单、可预期的正则，并同时在前端/调用方做校验。

**CH-7.6** `default` 是前端表单的初始值，不是 Host 对最终 `values` 的强制回填。可选字段被用户留空时可能不出现在结果中；调用方 MUST 按可选语义处理，不要假设每个字段都一定存在。

**CH-7.7** `title`、`description`、字段 `label`、`placeholder`、字段 `description` 和 `default` 会展示给用户；不要把密码、令牌等秘密放进这些元数据，也不要把秘密放进 `output`。只有 `secret` 字段的最终输入值受本通道的敏感值保护，且仍需调用方自行保护。

## 8. 输出与进度

### 8.1 输出块

**CH-8.1** 输出块可以出现在请求的初始 `output` 数组中，也可以作为连接上的 `{"type":"output","block": ...}` 消息发送。

| kind | 字段 | 限制 |
|---|---|---|
| `text` | `text` | 非空字符串，最长 16384；可选 `label`（最长 100） |
| `token` | `value`；`hideByDefault`? | `value` 非空，最长 4096；`hideByDefault` 布尔值；可选 `label` |
| `link` | `url` | 仅 `http://` 或 `https://`，最长 2048；可选 `label` |
| `image` | `dataUrl`；`alt`? | 仅 `data:image/(png|jpeg|webp|gif);base64,...`，最长 2,200,000 字符；`alt` 最长 200；可选 `label` |

**CH-8.2** 初始 `output` 中的已知类型但字段非法会导致整个请求 `bad-request`。未知的 `kind` 会被忽略，不会导致请求失败。连接上的 `output` 事件包含未知或不合法内容时会被 Host 忽略；调用方 MUST NOT 假设它收到了确认或错误。

**CH-8.3** `output` 只用于向用户展示，不能改变请求状态、不能提交答案、不能替代结果。调用方 MUST NOT 依赖输出被用户实际看到。

### 8.2 进度

**CH-8.4** 进度消息格式：`{"type":"progress","label":"...","percent":50}`。

- `label` 可选，最长 100；
- `percent` 可选，有限数字，范围 0–100；
- 至少提供 `label` 或 `percent` 之一；
- 无效进度事件会被忽略，不会产生错误结果。

**CH-8.5** Host 当前把最新一条进度覆盖保存，而非累计历史。调用方 SHOULD 发送单调、可读的进度；在收到最终结果后停止发送 `output`/`progress`。

## 9. 结果、错误与重试

### 9.1 `result` 字段

**CH-9.1** 最终结果固定有 `type:"result"` 和 `status`。只有 `status` 为 `submitted` 或 `cached` 时才带 `values`。`error` 是可选的诊断字符串；错误文案不是稳定 API，调用方 MUST NOT 解析它的具体内容。

| status | 是否带 `values` | 含义 | 调用方动作 |
|---|---|---|---|
| `submitted` | 是 | 用户当前提交了输入 | 使用值；视为成功 |
| `cached` | 是 | 命中用户之前授权的缓存；可能没有 `accepted` 和卡片 | 使用值；视为成功；不要把它当成“用户刚确认” |
| `cancelled` | 否 | 用户取消/关闭卡片，或调用方在完成前断开 | 不自动立即重试；由调用方/用户决定是否重新发起 |
| `timeout` | 否 | 请求在 Host 端超时 | 不自动循环重试；需要重新征求用户 |
| `denied` | 否 | 握手失败（如令牌错误） | 不要盲目重试；检查端点与令牌 |
| `bad-request` | 否 | 请求格式/字段/超时等校验失败 | 修正请求后再发；不要原样重试 |
| `too-many-requests` | 否 | 待处理请求数达到上限 | 等待用户处理/取消其他请求后再试 |
| `failed` | 否 | Host 内部异常 | 不自动重试；记录脱敏诊断信息并按需重新发起 |

**CH-9.2** `denied` 仍只用于握手失败（例如令牌错误，可能带 `error:"bad-token"`），发生在请求处理之前；白名单未命中不再自动产生 `denied`，通过请求校验的合法请求会进入卡片等待用户处理。用户取消为 `cancelled`，请求超时为 `timeout`。`bad-request` 的 `error` 可能是 JSON 解析错误或字段校验错误。

**CH-9.3** `values` 的语义：

- 只返回请求中已定义字段的值，未知字段不会出现；
- 可选字段在用户留空时可能缺失；`boolean` 字段通常为 `false`；
- `default` 只是前端初始值，不保证 Host 一定回填；
- 值是用户输入，调用方 MUST 按不可信数据处理，并在使用前做业务校验/转义；
- 调用方 MUST NOT 把 `values` 写入日志、聊天上下文、错误、审计或持久化存储（业务上确实需要保存时由调用方自己的安全存储负责）。

**CH-9.4** 调用方 MUST NOT 把 `cancelled`/`timeout` 转成无限自动重试，否则可能反复打扰用户。重发前应确认用户是否需要再次交互；`bad-request` 必须先修请求；`too-many-requests` 应等待。

### 9.2 连接关闭与重试边界

**CH-9.5** 收到任意 `result` 后，调用方 SHOULD 关闭连接；Host 对非 `submitted` 结果可能主动关闭连接。不要对同一个连接复用第二个请求。

**CH-9.6** 网络错误、端点不存在、连接被拒绝、握手超时、对端在结果前关闭连接，都属于**本地/传输错误**，不是用户拒绝；调用方应向自身的调用者报告脱敏的失败原因。若重试，可能是新的用户交互或新的请求。

## 10. 缓存语义

**CH-10.1** 缓存完全由用户在前端请求卡片上选择授权。调用方：

- MUST NOT 在请求 JSON 中加入 `cache` 字段（未知字段会导致 `bad-request`）；
- 不能通过本协议直接创建、修改、删除缓存；
- 不能保证一定会出现卡片，因为 `cached` 可以绕过卡片和 `accepted` 直接返回；
- 不能通过请求字段强制禁用缓存；当前协议没有“本次必须重新询问”的请求级开关。

**CH-10.2** 收到 `status:"cached"` 时，调用方 MUST 按成功处理：`values` 是该用户此前授权的相同上下文缓存值。`cached` **不等于**刚才有用户交互，也不等于新的同意；调用方应把它视为“预授权的可复用结果”。

**CH-10.3** 缓存身份由 Host 计算，调用方可见的关键输入包括：

- 当前调用进程的来源：已验证的 OS 用户、可执行文件绝对路径，以及 Linux 的 `argv` 或 Windows 的 `commandLine`（按调用进程实际来源）；PID、父进程、`cwd`、启动时间不参与；
- `description` 的**原文**，不做 trim、换行或大小写归一化；
- 字段结构：字段的 `name`、`type`、`required`、`min`、`max`、`maxLength`、`pattern`，以及 `select` 选项的 `value` 集合（排序去重）。

不参与缓存身份的内容包括：`title`、字段 `label`、字段 `placeholder`、字段 `description`、字段 `default`、选项 `label`、字段声明顺序、`timeoutMs`、`submitLabel`、`cancelLabel`、初始 `output`。

**CH-10.4** 因为 `title`/字段标签/default 等不参与缓存身份，调用方 MUST 用 `description` 或字段结构区分业务上不能共享结果的上下文（例如环境、主机、操作类型）；不要只靠标题或默认值区分。`description` 会展示给用户并保存在 Host 的缓存元数据中，**不得包含秘密**。

**CH-10.5** 同一个调用方来源 + 相同说明 + 相同字段结构，在缓存有效期内可能直接得到 `cached`；如果 `description` 包含每次变化的随机值，缓存将无法命中（除非调用方确实希望每次都询问）。改变字段标签/default 等不影响缓存命中，改变字段约束或 select 选项值会改变身份。缓存命中前仍须检查调用方在白名单内或命中临时授权：`authorization` 为 `none` 时不会命中，只缓存输入不能绕过授权；临时授权命中且缓存命中时，临时授权次数和缓存命中次数都扣减。

**CH-10.6** 缓存条目受 TTL 和最大使用次数约束；TTL 从用户原始提交成功时开始，命中不延长 TTL；初始用户提交不消耗次数，只有命中消耗；过期、用尽、被用户删除或覆盖后，后续请求会重新进入卡片流程。缓存命中仍会重新检查调用方身份和当前授权：未验证或 `authorization` 为 `none` 不会命中，也不消耗缓存。

**CH-10.7** 某个请求命中缓存不会追溯完成其他已经 pending 的请求；每个请求仍需自己的结果。调用方不能依赖“缓存刚建立，另一个同键请求就会自动完成”。

## 11. 安全责任

**CH-11.1** **值隔离**：`values` 只返回发起请求的连接。调用方收到值后，必须自行保证不写入日志、stderr、聊天/模型上下文、错误信息、崩溃报告、版本控制或持久化缓存。

**CH-11.2** **不要把 `dsh-ask` 的 stdout 直接交给需要保密的 Agent 上下文**。如果编写调用方的 Agent 本身是 LLM 或会读取命令输出，应该让它编写一个本地程序：程序内部接收 `values` 并完成后续操作，只向 Agent 返回脱敏后的成功/失败状态；否则 `values` 会经 stdout 进入模型上下文，违背本通道的保护目的。测试和演示必须使用假密码/假令牌。

**CH-11.3** **元数据不保密**：`title`、`description`、字段标签/说明/占位符、`default`、`output`、进度文本会展示给用户，其中 `description` 还会出现在 Host 的缓存元数据中。调用方 MUST NOT 把秘密放在这些位置。

**CH-11.4** **输出不可信**：`output` 是调用方提供的展示内容，前端按纯文本/受控类型展示；调用方 MUST NOT 假设输出会执行脚本、加载远程资源或修改前端。也不要依赖输出作为协议控制消息。

**CH-11.5** **身份、白名单与临时授权**：调用方身份由 Host 通过操作系统信息来源判断，调用方自报的身份不可信。白名单由插件用户在 DSH 设置中配置；调用方不能通过请求字段绕过白名单或临时授权。白名单开启时，未命中白名单的合法请求不再返回 `denied`，而是进入卡片，由用户选择“允许本次”（仅本次，不建立后续权限）或（身份已验证时）“临时授权此调用方”后提交。临时授权按调用方的完整启动来源（用户、可执行文件和全部参数）绑定，只存在于 Host 进程内存中，不写入磁盘，不保存输入值，并受有效期和使用次数约束。白名单被显式关闭时，所有调用方都不需要“允许本次”，但未验证调用方仍不能建立或使用临时授权，也不能建立或命中缓存；缓存命中仍必须由 Host 验证身份。

**CH-11.6** **令牌保护**：端点文件中的 `token` 等同于连接凭据。调用方 MUST 仅在内存中使用它，MUST NOT 记录、回显或传入不需要它的子进程。不要把端点文件复制到其他目录或共享给其他 OS 用户。

**CH-11.7** **用户同意**：每次首次输入都需要用户参与；缓存只代表用户之前明确授权的复用，临时授权只复用用户对调用方的授权，不替代本次新输入的填写。调用方 MUST NOT 把通道结果解释为对任意后续操作的同意；尤其不要把用户填写的值用于与请求说明不一致的目的。

**CH-11.8** **不接触前端路由**：调用方 MUST NOT 尝试访问 DSH Web 的通道状态、答案、缓存或配置路由。调用方只使用本机端点/CLI。

## 12. 附录：`dsh-ask` CLI

**CH-12.1** `dsh-ask` 是协议的可选便利封装。可执行文件位于插件安装目录内（Linux/macOS 为 `dsh-ask`，Windows 为 `dsh-ask.cmd`）；当前不保证已加入全局 `PATH`。如果调用方使用 CLI，部署环境 MUST 提供该可执行文件的确定路径（或把它放入 `PATH`）；路径本身不属于稳定协议表面。

**CH-12.2** 调用形式：

```text
dsh-ask --request <request.json>
dsh-ask < request.ndjson
```

- `--request <file>`：文件内容必须是完整的请求 JSON（含 `type` 和 `version`）；
- 未指定 `--request` 时从标准输入读取第一个非空行作为请求 JSON；
- 标准输入的后续非空行会作为原始 NDJSON 消息转发给 Host（用于 `output`/`progress`）；`--request` 与非 TTY 标准输入组合时也可以转发后续行；
- 程序化调用时，发送完需要的行后关闭标准输入或让 CLI 在收到结果后结束。

**CH-12.3** CLI 行为：

- 标准输出只输出最终 `result` 的一行 JSON；不输出 `accepted`、`output` 或 `progress`；
- 本地参数错误、缺少/非法请求、端点不存在、无法连接等错误写入 stderr，退出码为 `2`；
- 收到最终结果时：`submitted` 和 `cached` 退出码为 `0`，其余结果状态退出码为 `1`；
- CLI 读取端点时同样优先尊重 `DSH_CHANNEL_ENDPOINT`。

**CH-12.4** 使用 CLI 的调用方仍需遵守第 11 节：CLI 会把 `submitted`/`cached` 的 `values` 写到 stdout。不要让不可信或 LLM 上下文直接读取该 stdout。

## 13. 版本、兼容性与变更规则

**CH-13.1** 当前协议版本为 `1`。端点文件、`hello` 和 `request` 都使用 `version: 1`；调用方 MUST 检查并使用版本 1。版本不支持时请求会失败（`bad-request` 或握手 `denied`），调用方应按本地错误处理。

**CH-13.2** 当前实现自 `dsh-shell-tools` V1.4.0 起要求 `description`，并可能返回 `status:"cached"`；自 V1.4.3 起，白名单未命中的合法请求不再自动返回 `denied`，而是进入卡片等待用户“允许本次”或临时授权。针对旧版本插件（V1.4.2 或更早）编写的调用方不能假定 V1.4.3 的授权等待与临时授权语义；本契约只承诺 V1.4.3 及以后。

**CH-13.3** 兼容规则：

- 请求中未知的顶层字段或字段属性会被拒绝；调用方 MUST 发送本文列出的字段；
- 请求初始 `output` 或 `output` 事件中的未知 `kind` 会被忽略；调用方不应依赖未知类型被显示；
- 调用方 MUST 把未知的 `result.status` 当作非成功结果处理，不要因为“状态未知”就使用其中可能存在的 `values`；
- 新增展示用输出类型、错误信息文本、前端 UI 布局可以视为非协议变更；改变结果状态含义、请求必填字段、缓存身份可见规则或端点/握手格式必须提升协议版本并更新本契约。

**CH-13.4** 本契约不设独立的文档版本；契约版本 MUST 与对应软件版本一致（当前为 V1.4.3），协议版本继续使用端点/消息中的 `version:1`。插件发布时如调用方可见行为发生变化，MUST 同步更新契约内容和契约版本；调用方不应该把源码或内部实现当作契约的补充。

## 14. 一致性验证清单

以下测试是黑盒验收的一部分；测试中只能使用假密码、假令牌和假文件。至少应覆盖：

| 编号 | 场景 | 期望 |
|---|---|---|
| CT-01 | 端点不存在 / 无法连接 | 本地错误；不猜测端口；CLI 退出 2 |
| CT-02 | 错误令牌握手 | `result.status:"denied"`；不发送后续请求；连接关闭 |
| CT-03 | 合法请求 + 用户提交 | 收到 `accepted`，最终 `submitted` 且 `values` 正确 |
| CT-04 | 请求带 `type`/`version` 缺失或未知顶层字段 | `bad-request`；无 `values` |
| CT-05 | 白名单外合法请求 | 请求进入卡片；勾选“允许本次”并提交后收到 `submitted` 且不建立后续授权；勾选“临时授权”并提交后，后续同来源请求无需“允许本次”，但缓存规则不变 |
| CT-06 | 用户取消 / 请求超时 | `cancelled` / `timeout`；无 `values` |
| CT-07 | 输出与进度 | `accepted` 后发送 `output`/`progress`；无效事件不破坏连接 |
| CT-08 | 敏感值保护 | `values` 不出现在日志、stderr、审计、缓存列表或测试快照 |
| CT-09 | 缓存命中 | 相同来源、原始说明和字段结构的第二次请求可收到 `cached`；无 `accepted`；`values` 可用 |
| CT-10 | 缓存边界 | 修改 `description` 空白/换行后不命中；仅修改 `title`/字段 label/default 不改变缓存身份 |
| CT-11 | 可选字段 | 留空的 optional 字段不出现在 `values`；调用方不假设存在 |
| CT-12 | 请求限制 | 超过 16 个字段、超过 2000 字符说明、非法 timeout、超长行均被拒绝或断开 |
| CT-13 | 多请求连接 | 一条连接上第二个请求不会被当作新请求处理；调用方按一连接一请求使用 |
| CT-14 | Agent 安全 | 调用方程序不打印 `values`；Agent 上下文只看到脱敏状态 |
| CT-15 | 版本不匹配 | 不支持的 `version` 返回错误；旧插件不提供 `cached`/必填说明的假设不被使用 |

## 附录 A：消息示例

端点：

```json
{"version":1,"host":"127.0.0.1","port":43123,"token":"<redacted>","pid":12345}
```

请求：

```json
{
  "type": "request",
  "version": 1,
  "title": "连接生产主机",
  "description": "部署脚本需要 SSH 凭据",
  "timeoutMs": 120000,
  "fields": [
    {"name": "host", "type": "text", "label": "主机", "required": true},
    {"name": "password", "type": "secret", "label": "密码", "required": true}
  ],
  "output": [{"kind": "text", "text": "准备连接主机"}]
}
```

成功结果：

```json
{"type":"result","status":"submitted","values":{"host":"db.example","password":"<redacted>"}}
```

缓存命中：

```json
{"type":"result","status":"cached","values":{"host":"db.example","password":"<redacted>"}}
```

拒绝或校验失败：

```json
{"type":"result","status":"denied","error":"bad-token"}
{"type":"result","status":"bad-request","error":"description 必须是非空字符串"}
```

`accepted`：

```json
{"type":"accepted","requestId":"r-123","expiresAt":"2026-12-26T08:00:00.000Z"}
```
