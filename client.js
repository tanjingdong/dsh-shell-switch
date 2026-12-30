window.__ModuleLoader__.load({
  id: "dsh-shell-tools",
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const react = require("react");
    const h = react.createElement;
    const React = react;
    const { useEffect = () => {}, useState } = react;

    const INK = "#f2f2f2";
    const MUTED = "#c9c9c9";
    const SURFACE = "#1f1f1f";
    const EDGE = "#4a4a4a";

    const trigger = {
      background: "transparent", border: "1px solid currentColor", borderRadius: 6,
      color: "inherit", cursor: "pointer", fontSize: 12, padding: "4px 8px",
    };
    const button = {
      background: "transparent", border: `1px solid ${EDGE}`, borderRadius: 6,
      color: INK, cursor: "pointer", fontSize: 12, padding: "4px 8px",
    };
    const panel = {
      background: SURFACE, border: `1px solid ${EDGE}`, borderRadius: 8,
      bottom: 48, boxShadow: "0 8px 24px rgba(0, 0, 0, 0.45)", color: INK,
      display: "flex", flexDirection: "column", gap: 8,
      left: 12, padding: 12, position: "fixed", width: 250, zIndex: 1000,
    };
    const choice = { ...button, textAlign: "left", padding: "8px 10px" };
    const noteStyle = { color: MUTED, fontSize: 12 };

    const DEFAULT_CONFIG = {
      report: { browser: true, clipboard: true, dialog: true, webhook: false },
      webhook: { url: "", template: '{"text":"DSH 外壳已切换到 {target}：{url}"}' },
      network: {
        addresses: [],
        loopbackOnly: false,
      },
    };
    const SHELL_LABEL = { client: "桌面客户端", web: "浏览器 Web" };

    let configCache = null;
    let configLoading = false;
    let interfacesCache = null;
    let interfacesLoading = false;
    let healthCache;
    let healthLoading = false;
    let channelStateEtag = null;

    async function postJson(url, payload) {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      return { ok: response.ok, status: response.status, body };
    }

    const CHANNEL_CSS = `
.dsh-channel-pill { position: fixed; right: 20px; bottom: 20px; z-index: 1200; pointer-events: auto; font: inherit; font-size: 12px; line-height: 18px; padding: 7px 12px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35)); background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, #fff)); color: var(--dsw-alias-label-primary, inherit); box-shadow: var(--dsw-shadow-lv2, 0 6px 18px rgba(0,0,0,.25)); cursor: pointer; }
.dsh-channel-backdrop { position: fixed; inset: 0; z-index: 1300; pointer-events: auto; background: var(--dsw-alias-bg-mask-1, rgba(0,0,0,.45)); display: flex; align-items: center; justify-content: center; padding: 24px; }
.dsh-channel-card { width: 480px; max-width: 100%; max-height: min(720px, calc(100vh - 48px)); display: flex; flex-direction: column; background: var(--dsw-alias-bg-base, #fff); color: var(--dsw-alias-label-primary, inherit); border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35)); border-radius: var(--dsw-radius-xl, 16px); box-shadow: var(--dsw-shadow-lv2, 0 12px 32px rgba(0,0,0,.35)); overflow: hidden; }
.dsh-channel-head { display: flex; align-items: flex-start; gap: 12px; padding: 16px 18px 12px; }
.dsh-channel-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; }
.dsh-channel-sub { margin: 2px 0 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary, inherit); word-break: break-word; }
.dsh-channel-body { padding: 0 18px 16px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; }
.dsh-channel-description { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary, inherit); white-space: pre-wrap; }
.dsh-channel-caller { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary, inherit); word-break: break-word; }
.dsh-channel-caller code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.dsh-channel-banner { margin: 0; padding: 6px 10px; border-radius: 8px; background: var(--dsw-alias-bg-module-platform, rgba(127,127,127,.08)); color: var(--dsw-alias-label-secondary, inherit); font-size: 12px; line-height: 18px; }
.dsh-channel-output { padding: 10px 12px; border-radius: 10px; background: var(--dsw-alias-bg-module-platform, rgba(127,127,127,.08)); border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.2)); font-size: 13px; line-height: 20px; word-break: break-word; white-space: pre-wrap; }
.dsh-channel-output img { display: block; max-width: 100%; max-height: 320px; margin: 8px auto 0; background: #fff; border-radius: 6px; }
.dsh-channel-token { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; word-break: break-all; }
.dsh-channel-actions { display: flex; gap: 8px; justify-content: flex-end; align-items: center; flex-wrap: wrap; }
.dsh-channel-button { font: inherit; font-size: 13px; line-height: 20px; padding: 6px 12px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35)); background: transparent; color: inherit; cursor: pointer; }
.dsh-channel-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); }
.dsh-channel-button:disabled { opacity: .5; cursor: default; }
.dsh-channel-button-primary { background: var(--dsw-alias-state-business-primary, #247bbf); border-color: var(--dsw-alias-state-business-primary, #247bbf); color: var(--dsw-alias-label-on-color, #fff); }
.dsh-channel-field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; line-height: 20px; }
.dsh-channel-input { box-sizing: border-box; width: 100%; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35)); background: transparent; color: inherit; font: inherit; font-size: 13px; line-height: 20px; outline: none; }
.dsh-channel-input:focus { border-color: var(--dsw-alias-state-business-primary, #247bbf); }
.dsh-channel-error { color: var(--dsw-alias-state-error-primary, #c0392b); font-size: 12px; line-height: 18px; }
.dsh-channel-result { padding: 10px 12px; border-radius: 10px; border: 1px solid; font-size: 13px; line-height: 20px; }
.dsh-channel-result.submitted { border-color: var(--dsw-alias-state-success-primary, #2f9e44); color: var(--dsw-alias-state-success-primary, #2f9e44); }
.dsh-channel-result.cancelled, .dsh-channel-result.timeout { border-color: var(--dsw-alias-state-warn-primary, #b7791f); color: var(--dsw-alias-state-warn-primary, #b7791f); }
.dsh-channel-result.failed { border-color: var(--dsw-alias-state-error-primary, #c0392b); color: var(--dsw-alias-state-error-primary, #c0392b); }
.dsh-channel-progress { height: 6px; border-radius: 999px; background: var(--dsw-alias-border-l2, rgba(127,127,127,.25)); overflow: hidden; }
.dsh-channel-progress > div { height: 100%; background: var(--dsw-alias-state-business-primary, #247bbf); }
`;

    const SETTINGS_CSS = `
.dsh-shell-settings { display: flex; flex-direction: column; gap: 28px; box-sizing: border-box; width: 100%; max-width: 720px; padding: 4px 0; color: var(--dsw-alias-label-primary); font: inherit; }
.dsh-settings-group { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.dsh-settings-group-head { display: flex; flex-direction: column; gap: 4px; }
.dsh-settings-group-title { margin: 0; font-size: 15px; line-height: 22px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsh-settings-group-desc { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.dsh-settings-card { display: flex; flex-direction: column; gap: 12px; box-sizing: border-box; min-width: 0; padding: 16px; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-settings-card-fill); }
.dsh-settings-card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
.dsh-settings-card-title { margin: 0; font-size: 14px; line-height: 22px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsh-settings-subtitle { margin: 0; font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsh-settings-help { margin: 0; font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-secondary); }
.dsh-settings-warning { margin: 0; padding: 10px 12px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-state-warn-tertiary); font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-secondary); }
.dsh-settings-alert { display: flex; flex-direction: column; gap: 8px; box-sizing: border-box; padding: 12px 14px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); }
.dsh-settings-alert-error { border-color: var(--dsw-alias-state-error-primary); }
.dsh-settings-alert-warn { border-color: var(--dsw-alias-state-warn-primary); }
.dsh-settings-field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dsh-settings-label { font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dsh-settings-input { box-sizing: border-box; width: 100%; min-height: 36px; padding: 7px 10px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; outline: none; }
.dsh-settings-input:focus { border-color: var(--dsw-alias-state-business-primary); box-shadow: inset 0 0 0 0.5px var(--dsw-alias-state-business-primary); }
.dsh-settings-input:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.dsh-settings-input:disabled { opacity: 0.55; cursor: not-allowed; }
.dsh-settings-textarea { min-height: 88px; resize: vertical; font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); }
.dsh-settings-check { display: flex; align-items: flex-start; gap: 8px; margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); cursor: pointer; }
.dsh-settings-check input { flex: none; margin: 2px 0 0; accent-color: var(--dsw-alias-brand-primary); }
.dsh-settings-check input:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dsh-settings-check input:disabled { cursor: not-allowed; }
.dsh-settings-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dsh-settings-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.dsh-settings-button { display: inline-flex; align-items: center; justify-content: center; min-height: 30px; padding: 4px 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; cursor: pointer; }
.dsh-settings-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-settings-button:disabled { opacity: 0.5; cursor: default; }
.dsh-settings-button:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dsh-settings-button-primary { border-color: var(--dsw-alias-state-business-primary); font-weight: 500; }
.dsh-settings-button-danger { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
.dsh-settings-status { margin: 0; font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-secondary); }
.dsh-settings-status[data-tone="success"] { color: var(--dsw-alias-state-success-primary); }
.dsh-settings-status[data-tone="error"] { color: var(--dsw-alias-state-error-primary); }
.dsh-settings-error { margin: 0; font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-state-error-primary); }
.dsh-settings-entry { display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); }
.dsh-settings-entry-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.dsh-settings-entry-title { margin: 0; font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsh-settings-two { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
.dsh-settings-details { display: flex; flex-direction: column; gap: 10px; }
.dsh-settings-details > summary { cursor: pointer; font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.dsh-settings-details[open] > summary { color: var(--dsw-alias-label-primary); }
.dsh-settings-details > summary:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dsh-settings-code { margin: 0; padding: 10px 12px; border: 0.5px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); font-size: 12px; line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-settings-subhead { display: flex; flex-direction: column; gap: 4px; }
`;

    const CHANNEL_STRINGS = {
      zh: {
        requestTitle: "安全交互请求",
        pillText: "安全交互请求 ({count})",
        pillTitle: "安全交互请求",
        hostFallback: "本机",
        unknownUser: "未知用户",
        verified: "已验证",
        unverified: "未验证",
        remaining: " · 剩余 {seconds} 秒",
        callerLine: "{host} · {user} · PID {pid} · PPID {ppid} · {exe} · {verified}{remaining}",
        cwdLine: "工作目录：{cwd}",
        startedLine: "启动于：{startedAt}",
        progressDefault: "进度",
        progressPercent: " · {percent}%",
        show: "显示",
        hide: "隐藏",
        copy: "复制",
        maskedToken: "••••••••",
        submit: "提交",
        cancel: "取消",
        close: "关闭",
        submitting: "提交中…",
        selectRequired: "请选择",
        selectOptional: "（不填写）",
        imageAlt: "图片",
        resultSubmitted: "已提交",
        resultCancelled: "已取消",
        resultTimeout: "已超时",
        resultFailed: "失败",
        fieldRequired: "必填",
        numberInvalid: "请输入数字",
        numberMin: "不能小于 {min}",
        numberMax: "不能大于 {max}",
        selectInvalid: "请选择有效选项",
        maxLength: "不能超过 {maxLength} 个字符",
        patternInvalid: "格式不正确",
        httpStatus: "HTTP {status}",
        errorSeparator: "；",
        callerProvidedBanner: "以下内容由调用方提供",
        httpError: "请求失败（HTTP {status}）",
        requestFailed: "请求失败，请重试",
        settingsConfigLoadFailed: "读取配置失败，请重试",
        settingsConfigLoadRetry: "重试读取",
        settingsConfigUseDefaults: "使用默认配置继续",
        settingsConfigUsingDefaults: "当前使用默认配置；保存会覆盖原配置文件。",
        settingsSaveError: "保存失败，请重试",
        copySuccess: "已复制",
        copyFailed: "复制失败",
        cacheEnable: "允许复用本次输入（包含敏感字段）：相同来源、字段结构和请求说明的匹配请求将在有效期内直接复用，不再询问",
        cacheTtlLabel: "复用时限（分钟，1–1440）",
        cacheMaxUsesLabel: "最大复用次数（1–200）",
        cacheTtlInvalid: "复用时限必须是 1–1440 的整数",
        cacheMaxUsesInvalid: "最大复用次数必须是 1–200 的整数",
        authorizationWhitelist: "白名单",
        authorizationTemporary: "临时授权",
        authorizationNone: "未授权",
        authorizationState: "授权状态：{state}",
        authorizationNeeded: "此调用方不在白名单中，请选择允许本次或临时授权。",
        authorizationNeededUnverified: "此调用方不在白名单中且未验证，只能选择“允许本次”。",
        allowOnceLabel: "允许本次",
        allowOnceHelp: "仅允许本次请求，不建立后续授权。",
        authorizeCallerLabel: "临时授权此调用方",
        authorizeCallerHelp: "在有效期内，同一调用方的后续请求不再需要“允许本次”，但仍会弹出卡片，除非命中缓存。",
        cacheRequiresAuthorization: "缓存输入不会绕过授权；后续命中缓存仍要求调用方在白名单或临时授权中。",
        settingsCache: "缓存答复",
        settingsCacheEmpty: "暂无缓存",
        settingsCacheRefresh: "刷新",
        settingsCacheDelete: "删除",
        settingsCacheLoading: "正在读取缓存…",
        settingsCacheLoadError: "读取缓存失败（{status}）",
        settingsCacheDeleteFailed: "删除失败（{status}）",
        settingsCacheGone: "缓存已失效",
        settingsCacheMeta: "授权于 {createdAt} · 有效至 {expiresAt} · 有效期 {ttlMinutes} 分钟 · 剩余 {remaining}/{max} 次",
        settingsTemporaryAuthorizations: "临时授权",
        settingsTemporaryAuthorizationsEmpty: "暂无临时授权",
        settingsTemporaryAuthorizationsRefresh: "刷新",
        settingsTemporaryAuthorizationsLoading: "正在读取临时授权…",
        settingsTemporaryAuthorizationsLoadError: "读取临时授权失败（{status}）",
        settingsTemporaryAuthorizationsDelete: "删除",
        settingsTemporaryAuthorizationsDeleteFailed: "删除失败（{status}）",
        settingsTemporaryAuthorizationsGone: "临时授权已失效",
        settingsTemporaryAuthorizationsMeta: "授权于 {createdAt} · 有效至 {expiresAt} · 有效期 {ttlMinutes} 分钟 · 剩余 {remaining}/{max} 次",
        settingsTemporaryAuthorizationsLastUsed: "最后使用：{lastUsedAt}",
        settingsTemporaryAuthorizationsUnused: "尚未使用",
        resultCached: "缓存命中",
        settingsTitle: "安全交互通道",
        settingsWhitelistToggle: "白名单外的请求需要授权",
        settingsWhitelistHelp: "白名单内的调用方请求会直接显示卡片，无需额外审批；不在白名单中的调用方请求也会显示卡片，提交前须勾选“允许本次”或“临时授权此调用方”。关闭白名单（即允许本机进程）后，任何调用方都无需勾选“允许本次”，但未验证的调用方仍不能使用临时授权或缓存。",
        settingsName: "名称",
        settingsExe: "可执行文件路径",
        settingsArgs: "参数/脚本匹配（可选）",
        settingsNote: "备注",
        settingsEnabled: "启用",
        settingsRemove: "删除",
        settingsAddEntry: "添加白名单",
        settingsBehavior: "行为",
        settingsDefaultTimeout: "默认超时（毫秒）",
        settingsMaxPending: "最大待处理数",
        settingsAutoOpen: "新请求自动弹出卡片",
        settingsAuditEnabled: "记录最近请求（仅元数据，不记录输入值与输出内容）",
        settingsRecent: "最近请求",
        settingsRecentEmpty: "暂无记录。",
        settingsBlockedSuffix: "（被拦截）",
        settingsFieldsSuffix: " · 字段：{fields}",
        settingsCallerLine: "{user} · {exe} · {commandLine}",
        settingsJoinWhitelist: "加入白名单",
        settingsAddedNote: "从最近请求添加",
        settingsUsage: "调用方式",
        settingsUsageCli: "脚本中运行 dsh-ask --request request.json；值只返回该脚本，不进入会话记录或模型上下文。请求 JSON 以 {\"type\":\"request\",\"version\":1,\"title\":\"...\",\"description\":\"...\",\"fields\":[...]} 开头。",
        settingsEndpoint: "本地端点文件：~/.dsh/launcher/channel/endpoint.json（Windows 在 %USERPROFILE%\\.dsh\\launcher\\channel\\endpoint.json）。",
        settingsRemote: "远程 Web 访问时，远程前端可以回答本机请求；传输安全取决于 DSH Web 的认证与 TLS 配置，建议使用 HTTPS 或可信网络。",
        settingsSave: "保存通道设置",
        settingsLoading: "正在读取配置…",
        settingsConfigLoadError: "读取配置失败（{status}）",
        settingsRecentLoadError: "读取记录失败（{status}）",
        settingsSaveFailed: "保存失败（{status}）",
        settingsSaved: "已保存",
        settingsSummary: "外壳切换",
        settingsSwitchGroup: "外壳切换",
        settingsSwitchGroupDesc: "切换外壳成功后执行的动作，以及 Web 服务的局域网访问方式。",
        settingsActionsTitle: "切换后动作",
        settingsActionsHelp: "每个动作独立执行；某个动作失败只写日志，不影响切换本身。",
        settingsBrowser: "打开本地浏览器（带 token 的地址）",
        settingsClipboard: "复制到剪贴板（带 token 的地址）",
        settingsDialog: "弹窗（显示地址，关闭后消失）",
        settingsWebhookTitle: "网络通知（Webhook）",
        settingsWebhookHelp: "开启后，每次切换成功都会向指定地址 POST 一份 JSON；5 秒超时，不重试。",
        settingsWebhookToggle: "发送到网络（POST 一份 JSON，5 秒超时、不重试）",
        settingsApiUrl: "API 地址",
        settingsTemplate: "JSON 模板",
        settingsPlaceholderDetails: "占位符与安全说明",
        settingsPlaceholders: "占位符：{url} 带 token 的完整地址 · {token} 仅 token · {port} 端口 · {target} web 或 client · {time} ISO 时间 · {IP_addresses} 监听的网卡地址（多个用英文逗号分隔；仅回环为 127.0.0.1，桌面客户端为空）。未知的 {…} 原样保留，替换后必须仍是合法 JSON。",
        settingsClientEmpty: "切到桌面客户端时没有浏览器地址，{url} 与 {token} 是空串；只想要通知就不必在模板里写它们。",
        settingsSecretWarning: "{url} 与 {token} 等同于本次登录凭证，网络通道会把它交给该地址——只填你信任的接口。「发送测试」用示例地址真实发送一次。",
        settingsSendTest: "发送测试",
        settingsSendTestNeedsWebhook: "先开启网络通知并保存",
        settingsTestSent: "测试已发送（HTTP {status}）",
        settingsTestFailed: "测试失败：{error}",
        settingsLanTitle: "局域网访问",
        settingsLanHelp: "未选择任何网卡时不会启动 relay：只有本机 127.0.0.1 能访问。",
        settingsInterfaces: "本机网卡",
        settingsInterfacesLoading: "正在检测本机网卡…",
        settingsInterfacesEmpty: "没有检测到可用的 IPv4 网卡。",
        settingsInterfacesError: "读取网卡失败：{error}",
        settingsInterfacesUnknownError: "未知错误",
        settingsRefreshInterfaces: "重新检测网卡",
        settingsManualAddresses: "手动添加地址（每行一个）",
        settingsManualHelp: "手动填写用于此刻没连上的网卡（例如 VPN）；连不上时只损失那一个入口。",
        settingsLoopback: "只绑定回环（不启动 relay）",
        settingsLoopbackHelp: "勾上后完全不发布到局域网。DSH 不允许监听 0.0.0.0，这里也不接受。",
        settingsLanWarning: "该服务具备终端与文件能力，请只在可信网络发布。",
        settingsSaveSwitch: "保存切换设置",
        settingsReportConfigLoadFailed: "读取配置失败（{status}）：下面显示的是默认值、未载入，保存已禁用，避免覆盖现有配置。",
        settingsLauncherGroup: "启动器",
        settingsLauncherGroupDesc: "用桌面快捷方式打开启动器菜单，不必再从终端输入命令。",
        settingsLauncherCard: "桌面快捷方式",
        settingsLauncherHelp: "在桌面创建一个指向启动器的快捷方式；双击它等于运行 dsh-tools（无参数菜单）。",
        settingsCreateShortcut: "创建桌面快捷方式",
        settingsShortcutCreated: "快捷方式已创建：{path}",
        settingsShortcutFailed: "创建失败：{error}",
        settingsHealthTitle: "需要先建立 profile 联接",
        settingsHealthHelp: "选中上面的命令复制到 PowerShell 里执行；联接建立后这一条会消失。",
        settingsChannelDesc: "本机进程通过 dsh-ask 请求输入，或向前端展示输出。",
        settingsWhitelistTitle: "白名单",
        settingsWhitelistEmpty: "还没有白名单条目。",
        settingsEntryTitle: "白名单条目 {index}",
        settingsAuditLimits: "审计保留",
        settingsAuditEntries: "保留条数",
        settingsAuditDays: "保留天数",
        settingsRuntimeTitle: "运行记录",
        settingsRuntimeHelp: "以下内容由运行时生成，不随「保存通道设置」提交。",
        settingsPendingSaveHint: "白名单与行为修改后，点击下方「保存通道设置」才会生效。",
        settingsValidationFailed: "请先修正标出的问题",
        settingsErrorTimeout: "默认超时必须是 1000–{max} 的整数",
        settingsErrorTimeoutMax: "默认超时不能大于最大超时（{max}）",
        settingsErrorMaxPending: "最大待处理数必须是 1–64 的整数",
        settingsErrorAuditEntries: "保留条数必须是 1–10000 的整数",
        settingsErrorAuditDays: "保留天数必须是正整数",
        settingsErrorEntryName: "请填写名称",
        settingsErrorEntryExe: "请填写可执行文件路径",
        settingsErrorEntryExeAbsolute: "可执行文件路径必须是绝对路径",
        settingsErrorMaxTimeout: "最大超时必须至少 1000ms",
        settingsRecentLoading: "正在读取记录…",
        resultDenied: "已拒绝",
        resultTooMany: "请求过多",
        settingsSendTestUnsaved: "先保存当前网络通知设置",
      },
      en: {
        requestTitle: "Secure interaction request",
        pillText: "Secure interaction request ({count})",
        pillTitle: "Secure interaction request",
        hostFallback: "This machine",
        unknownUser: "Unknown user",
        verified: "verified",
        unverified: "unverified",
        remaining: " · {seconds}s left",
        callerLine: "{host} · {user} · PID {pid} · PPID {ppid} · {exe} · {verified}{remaining}",
        cwdLine: "Working directory: {cwd}",
        startedLine: "Started: {startedAt}",
        progressDefault: "Progress",
        progressPercent: " · {percent}%",
        show: "Show",
        hide: "Hide",
        copy: "Copy",
        maskedToken: "••••••••",
        submit: "Submit",
        cancel: "Cancel",
        close: "Close",
        submitting: "Submitting…",
        selectRequired: "Select…",
        selectOptional: "(leave empty)",
        imageAlt: "Image",
        resultSubmitted: "Submitted",
        resultCancelled: "Cancelled",
        resultTimeout: "Timed out",
        resultFailed: "Failed",
        fieldRequired: "Required",
        numberInvalid: "Please enter a number",
        numberMin: "Must be at least {min}",
        numberMax: "Must be at most {max}",
        selectInvalid: "Please select a valid option",
        maxLength: "Must be at most {maxLength} characters",
        patternInvalid: "Invalid format",
        httpStatus: "HTTP {status}",
        errorSeparator: "; ",
        callerProvidedBanner: "Provided by a caller process",
        httpError: "Request failed (HTTP {status})",
        requestFailed: "Request failed. Please try again.",
        settingsConfigLoadFailed: "Failed to load configuration. Please try again.",
        settingsConfigLoadRetry: "Retry",
        settingsConfigUseDefaults: "Use defaults and continue",
        settingsConfigUsingDefaults: "Using defaults; saving will overwrite the existing configuration file.",
        settingsSaveError: "Save failed. Please try again.",
        copySuccess: "Copied",
        copyFailed: "Copy failed",
        cacheEnable: "Reuse this input (including sensitive fields): matching requests with the same source, field structure, and description will reuse it until it expires, without asking again",
        cacheTtlLabel: "Reuse window (minutes, 1–1440)",
        cacheMaxUsesLabel: "Max reuses (1–200)",
        cacheTtlInvalid: "Reuse window must be an integer from 1 to 1440",
        cacheMaxUsesInvalid: "Max reuses must be an integer from 1 to 200",
        authorizationWhitelist: "Whitelisted",
        authorizationTemporary: "Temporary authorization",
        authorizationNone: "Not authorized",
        authorizationState: "Authorization: {state}",
        authorizationNeeded: "This caller is not whitelisted. Allow this request or grant a temporary authorization.",
        authorizationNeededUnverified: "This caller is not whitelisted and is unverified; only 'Allow this request once' is available.",
        allowOnceLabel: "Allow this request once",
        allowOnceHelp: "Allows this request only; no future authorization is created.",
        authorizeCallerLabel: "Temporarily authorize this caller",
        authorizeCallerHelp: "Until it expires, later requests from this caller skip 'Allow this request once' but still show a card unless the input cache hits.",
        cacheRequiresAuthorization: "Caching input does not bypass authorization; a cache hit still requires the caller to be whitelisted or temporarily authorized.",
        settingsCache: "Cached answers",
        settingsCacheEmpty: "No cached answers",
        settingsCacheRefresh: "Refresh",
        settingsCacheDelete: "Delete",
        settingsCacheLoading: "Loading cached answers…",
        settingsCacheLoadError: "Failed to load cached answers ({status})",
        settingsCacheDeleteFailed: "Delete failed ({status})",
        settingsCacheGone: "This cached answer is no longer valid",
        settingsCacheMeta: "Authorized {createdAt} · Expires {expiresAt} · TTL {ttlMinutes} min · {remaining}/{max} uses left",
        settingsTemporaryAuthorizations: "Temporary authorizations",
        settingsTemporaryAuthorizationsEmpty: "No temporary authorizations",
        settingsTemporaryAuthorizationsRefresh: "Refresh",
        settingsTemporaryAuthorizationsLoading: "Loading temporary authorizations…",
        settingsTemporaryAuthorizationsLoadError: "Failed to load temporary authorizations ({status})",
        settingsTemporaryAuthorizationsDelete: "Delete",
        settingsTemporaryAuthorizationsDeleteFailed: "Delete failed ({status})",
        settingsTemporaryAuthorizationsGone: "This temporary authorization has expired",
        settingsTemporaryAuthorizationsMeta: "Authorized {createdAt} · Expires {expiresAt} · TTL {ttlMinutes} min · {remaining}/{max} uses left",
        settingsTemporaryAuthorizationsLastUsed: "Last used: {lastUsedAt}",
        settingsTemporaryAuthorizationsUnused: "Not used yet",
        resultCached: "Cache hit",
        settingsTitle: "Secure interaction channel",
        settingsWhitelistToggle: "Require authorization for non-whitelisted requests",
        settingsWhitelistHelp: "Requests from whitelisted callers go straight to the card without extra approval. Requests from callers not in the whitelist also appear as cards; check 'Allow this request once' or 'Temporarily authorize this caller' before submitting. When the whitelist is disabled (which allows local processes), no caller needs 'Allow this request once', but unverified callers still cannot use temporary authorization or cache.",
        settingsName: "Name",
        settingsExe: "Executable path",
        settingsArgs: "Argument/script match (optional)",
        settingsNote: "Note",
        settingsEnabled: "Enabled",
        settingsRemove: "Remove",
        settingsAddEntry: "Add to whitelist",
        settingsBehavior: "Behavior",
        settingsDefaultTimeout: "Default timeout (ms)",
        settingsMaxPending: "Max pending requests",
        settingsAutoOpen: "Auto-open card for new requests",
        settingsAuditEnabled: "Record recent requests (metadata only; values and output are not recorded)",
        settingsRecent: "Recent requests",
        settingsRecentEmpty: "No records yet.",
        settingsBlockedSuffix: " (blocked)",
        settingsFieldsSuffix: " · Fields: {fields}",
        settingsCallerLine: "{user} · {exe} · {commandLine}",
        settingsJoinWhitelist: "Add to whitelist",
        settingsAddedNote: "Added from recent requests",
        settingsUsage: "How to call",
        settingsUsageCli: "In a script, run dsh-ask --request request.json; values are returned only to that script and never enter the session log or model context. The request JSON starts with {\"type\":\"request\",\"version\":1,\"title\":\"...\",\"description\":\"...\",\"fields\":[...]}.",
        settingsEndpoint: "Local endpoint file: ~/.dsh/launcher/channel/endpoint.json (on Windows: %USERPROFILE%\\.dsh\\launcher\\channel\\endpoint.json).",
        settingsRemote: "When accessed via remote Web, the remote frontend can answer requests from this machine; transport security depends on DSH Web authentication and TLS configuration. Using HTTPS or a trusted network is recommended.",
        settingsSave: "Save channel settings",
        settingsLoading: "Loading configuration…",
        settingsConfigLoadError: "Failed to load configuration ({status})",
        settingsRecentLoadError: "Failed to load records ({status})",
        settingsSaveFailed: "Save failed ({status})",
        settingsSaved: "Saved",
        settingsSummary: "Switch shell",
        settingsSwitchGroup: "Shell switching",
        settingsSwitchGroupDesc: "Actions that run after a successful switch, and how the Web shell is exposed on the local network.",
        settingsActionsTitle: "After switching",
        settingsActionsHelp: "Each action runs independently; a failure is only logged and never blocks the switch.",
        settingsBrowser: "Open the local browser (tokenized URL)",
        settingsClipboard: "Copy to clipboard (tokenized URL)",
        settingsDialog: "Dialog (shows the URL until dismissed)",
        settingsWebhookTitle: "Network notification (webhook)",
        settingsWebhookHelp: "When enabled, a JSON body is POSTed to this URL after each successful switch; 5s timeout, no retry.",
        settingsWebhookToggle: "Send to network (POST JSON, 5s timeout, no retry)",
        settingsApiUrl: "API URL",
        settingsTemplate: "JSON template",
        settingsPlaceholderDetails: "Placeholders and security notes",
        settingsPlaceholders: "Placeholders: {url} full tokenized URL · {token} token only · {port} port · {target} web or client · {time} ISO time · {IP_addresses} published interface addresses (IPv4, comma-separated; 127.0.0.1 when loopback-only or none, empty for the desktop client). Unknown {…} placeholders are kept as-is; the rendered result must still be valid JSON.",
        settingsClientEmpty: "The desktop client has no browser URL, so {url} and {token} are empty strings; omit them from the template when you only want a notification.",
        settingsSecretWarning: "{url} and {token} are equivalent to this login session's credentials and will be sent to this URL; only use an endpoint you trust. \"Send test\" really posts once with sample values.",
        settingsSendTest: "Send test",
        settingsSendTestNeedsWebhook: "Enable and save network notifications first",
        settingsTestSent: "Test sent (HTTP {status})",
        settingsTestFailed: "Test failed: {error}",
        settingsLanTitle: "LAN access",
        settingsLanHelp: "With no interfaces selected, no relay is started: only local 127.0.0.1 can connect.",
        settingsInterfaces: "Local interfaces",
        settingsInterfacesLoading: "Detecting local interfaces…",
        settingsInterfacesEmpty: "No usable IPv4 interfaces were detected.",
        settingsInterfacesError: "Could not read interfaces: {error}",
        settingsInterfacesUnknownError: "unknown error",
        settingsRefreshInterfaces: "Refresh interfaces",
        settingsManualAddresses: "Add addresses manually (one per line)",
        settingsManualHelp: "Add interfaces that are not connected right now (for example a VPN); if one is unreachable, only that entry is lost.",
        settingsLoopback: "Loopback only (no relay)",
        settingsLoopbackHelp: "When checked, nothing is published to the LAN. DSH cannot listen on 0.0.0.0 and this form rejects it.",
        settingsLanWarning: "This service can access terminals and files; publish it only on trusted networks.",
        settingsSaveSwitch: "Save switch settings",
        settingsReportConfigLoadFailed: "Failed to load configuration ({status}). Showing defaults; saving is disabled to avoid overwriting your existing configuration.",
        settingsLauncherGroup: "Launcher",
        settingsLauncherGroupDesc: "Open the launcher menu from a desktop shortcut instead of typing commands.",
        settingsLauncherCard: "Desktop shortcut",
        settingsLauncherHelp: "Create a desktop shortcut to the launcher; double-clicking it runs dsh-tools with no arguments (the menu).",
        settingsCreateShortcut: "Create desktop shortcut",
        settingsShortcutCreated: "Shortcut created: {path}",
        settingsShortcutFailed: "Creation failed: {error}",
        settingsHealthTitle: "Establish the profile link first",
        settingsHealthHelp: "Copy the command above into PowerShell and run it; this notice disappears once the link exists.",
        settingsChannelDesc: "Local processes use dsh-ask to request input or show output in the front end.",
        settingsWhitelistTitle: "Whitelist",
        settingsWhitelistEmpty: "No whitelist entries yet.",
        settingsEntryTitle: "Whitelist entry {index}",
        settingsAuditLimits: "Audit retention",
        settingsAuditEntries: "Entries to keep",
        settingsAuditDays: "Days to keep",
        settingsRuntimeTitle: "Runtime records",
        settingsRuntimeHelp: "The entries below come from the runtime and are not submitted by Save channel settings.",
        settingsPendingSaveHint: "Whitelist and behavior changes take effect after you click Save channel settings below.",
        settingsValidationFailed: "Fix the highlighted problems first",
        settingsErrorTimeout: "Default timeout must be an integer from 1000 to {max}",
        settingsErrorTimeoutMax: "Default timeout cannot exceed max timeout ({max})",
        settingsErrorMaxPending: "Max pending requests must be an integer from 1 to 64",
        settingsErrorAuditEntries: "Entries to keep must be an integer from 1 to 10000",
        settingsErrorAuditDays: "Days to keep must be a positive integer",
        settingsErrorEntryName: "Enter a name",
        settingsErrorEntryExe: "Enter the executable path",
        settingsErrorEntryExeAbsolute: "The executable path must be absolute",
        settingsErrorMaxTimeout: "Max timeout must be at least 1000 ms",
        settingsRecentLoading: "Loading records…",
        resultDenied: "Denied",
        resultTooMany: "Too many requests",
        settingsSendTestUnsaved: "Save the current network notification settings first",
      },
    };

    const SETTINGS_NS = "dsh-shell-tools";
    let hostTranslate = null;

    function channelLang() {
      if (typeof navigator === "undefined" || !navigator) return "zh";
      const language = typeof navigator.language === "string" ? navigator.language.toLowerCase() : "";
      return language.startsWith("zh") ? "zh" : "en";
    }

    function channelT(key, values) {
      if (hostTranslate) {
        try {
          return hostTranslate(key, values);
        } catch {
          /* fall through to the built-in dictionaries */
        }
      }
      const table = CHANNEL_STRINGS[channelLang()] || CHANNEL_STRINGS.zh;
      const template = table[key] !== undefined ? table[key] : CHANNEL_STRINGS.zh[key];
      if (template === undefined) return key;
      if (!values) return template;
      return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) => (
        Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
      ));
    }

    async function channelApi(path, init) {
      const response = await fetch(`/dsh-tools/channel${path}`, {
        method: (init && init.method) || "GET",
        headers: init && init.body !== undefined ? { "content-type": "application/json" } : undefined,
        body: init && init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(channelT("httpError", { status: response.status }));
        error.status = response.status;
        throw error;
      }
      return data;
    }

    function channelErrorText(error) {
      const status = error && Number.isInteger(error.status) ? error.status : null;
      return status === null ? channelT("requestFailed") : channelT("httpError", { status });
    }

    function channelStatusErrorText(error, key) {
      const status = error && Number.isInteger(error.status) ? error.status : null;
      return status === null ? channelT("requestFailed") : channelT(key, { status });
    }

    function channelCacheFieldsText(fields) {
      return (fields || []).map((field) => {
        const label = field.label || field.name;
        const required = field.required ? `, ${channelT("fieldRequired")}` : "";
        return `${label} (${field.name}:${field.type}${required})`;
      }).join(", ");
    }

    function channelAnswerPayload(fields, values) {
      const payload = {};
      for (const field of fields || []) {
        const raw = values ? values[field.name] : undefined;
        if (field.type === "boolean") {
          payload[field.name] = raw === true;
        } else if (raw === undefined || raw === null || raw === "") {
          payload[field.name] = null;
        } else if (field.type === "number") {
          const number = Number(raw);
          payload[field.name] = Number.isFinite(number) ? number : null;
        } else {
          payload[field.name] = raw;
        }
      }
      return payload;
    }

    function channelReuseLimits(ttlValue, maxUsesValue) {
      const ttlMinutes = Number(ttlValue);
      if (!Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 1440) {
        return { error: channelT("cacheTtlInvalid"), ttlMinutes: null, maxUses: null };
      }
      const maxUses = Number(maxUsesValue);
      if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 200) {
        return { error: channelT("cacheMaxUsesInvalid"), ttlMinutes: null, maxUses: null };
      }
      return { error: "", ttlMinutes, maxUses };
    }

    function channelCacheOption(cacheEnabled, ttlValue, maxUsesValue) {
      if (!cacheEnabled) return { error: "", cache: null };
      const limits = channelReuseLimits(ttlValue, maxUsesValue);
      if (limits.error) return { error: limits.error, cache: null };
      return { error: "", cache: { ttlMinutes: limits.ttlMinutes, maxUses: limits.maxUses } };
    }

    function channelAuthorizationOption(authorizeEnabled, ttlValue, maxUsesValue) {
      if (!authorizeEnabled) return { error: "", authorize: null };
      const limits = channelReuseLimits(ttlValue, maxUsesValue);
      if (limits.error) return { error: limits.error, authorize: null };
      return { error: "", authorize: { ttlMinutes: limits.ttlMinutes, maxUses: limits.maxUses } };
    }

    function channelAnswerBody(id, fields, values, cache, decision = {}) {
      const body = { id, values: channelAnswerPayload(fields, values) };
      if (cache) body.cache = cache;
      if (decision.allowOnce === true) body.allowOnce = true;
      if (decision.authorize) body.authorize = decision.authorize;
      return body;
    }

    function channelRefreshRemaining(requests, now = Date.now()) {
      if (!Array.isArray(requests)) return [];
      return requests.map((request) => {
        if (!request || typeof request !== "object" || typeof request.expiresAt !== "string") return request;
        const expiresAt = Date.parse(request.expiresAt);
        if (!Number.isFinite(expiresAt)) return request;
        return { ...request, remainingMs: Math.max(0, expiresAt - now) };
      });
    }

    function channelResponseEtag(response) {
      const headers = response && response.headers;
      if (!headers) return null;
      if (typeof headers.get === "function") {
        const value = headers.get("etag");
        if (typeof value === "string" && value !== "") return value;
      }
      if (typeof headers.etag === "string" && headers.etag !== "") return headers.etag;
      return null;
    }

    async function channelPollState() {
      const headers = channelStateEtag ? { "If-None-Match": channelStateEtag } : undefined;
      const response = await fetch("/dsh-tools/channel/state", { method: "GET", headers });
      if (response.status === 304) return null;
      if (!response.ok) {
        const error = new Error(channelT("httpError", { status: response.status }));
        error.status = response.status;
        throw error;
      }
      channelStateEtag = channelResponseEtag(response);
      return response.json();
    }

    async function channelCopyText(text) {
      const value = String(text ?? "");
      if (
        typeof navigator !== "undefined" && navigator && navigator.clipboard
        && typeof navigator.clipboard.writeText === "function"
      ) {
        try {
          await navigator.clipboard.writeText(value);
          return true;
        } catch { /* 回退到 execCommand */ }
      }
      let textarea = null;
      try {
        if (
          typeof document === "undefined" || !document
          || typeof document.createElement !== "function" || typeof document.execCommand !== "function"
        ) return false;
        const body = document.body;
        if (!body || typeof body.appendChild !== "function") return false;
        textarea = document.createElement("textarea");
        textarea.value = value;
        if (typeof textarea.setAttribute === "function") textarea.setAttribute("readonly", "");
        if (textarea.style) {
          textarea.style.position = "fixed";
          textarea.style.opacity = "0";
          textarea.style.pointerEvents = "none";
        }
        body.appendChild(textarea);
        if (typeof textarea.select === "function") textarea.select();
        if (typeof textarea.setSelectionRange === "function") {
          try { textarea.setSelectionRange(0, value.length); } catch { /* 忽略 */ }
        }
        return document.execCommand("copy") === true;
      } catch {
        return false;
      } finally {
        if (textarea) {
          try {
            if (textarea.parentNode && typeof textarea.parentNode.removeChild === "function") {
              textarea.parentNode.removeChild(textarea);
            } else if (typeof textarea.remove === "function") {
              textarea.remove();
            }
          } catch { /* 忽略 */ }
        }
      }
    }

    function isChannelDocumentHidden() {
      return typeof document !== "undefined" && document
        && (document.visibilityState === "hidden" || document.hidden === true);
    }

    function initialChannelValues(request) {
      const values = {};
      for (const field of request.fields || []) {
        if (field.type === "boolean") values[field.name] = field.default === true;
        else if (field.default !== undefined) values[field.name] = String(field.default);
        else values[field.name] = "";
      }
      return values;
    }

    function channelFieldError(field, value) {
      if (field.type === "boolean") return "";
      if (value === undefined || value === null || value === "") return field.required ? channelT("fieldRequired") : "";
      if (field.type === "number") {
        const number = Number(value);
        if (!Number.isFinite(number)) return channelT("numberInvalid");
        if (field.min !== undefined && number < field.min) return channelT("numberMin", { min: field.min });
        if (field.max !== undefined && number > field.max) return channelT("numberMax", { max: field.max });
        return "";
      }
      if (field.type === "select") {
        return (field.options || []).some((option) => option.value === value) ? "" : channelT("selectInvalid");
      }
      if (field.maxLength && String(value).length > field.maxLength) return channelT("maxLength", { maxLength: field.maxLength });
      if (field.pattern) {
        try {
          if (!new RegExp(field.pattern).test(String(value))) return channelT("patternInvalid");
        } catch { /* 已在 schema 中校验 */ }
      }
      return "";
    }

    const CHANNEL_RESULT_KEYS = {
      submitted: "resultSubmitted",
      cancelled: "resultCancelled",
      timeout: "resultTimeout",
      failed: "resultFailed",
    };
    const RECENT_OUTCOME_KEYS = {
      ...CHANNEL_RESULT_KEYS,
      denied: "resultDenied",
      cached: "resultCached",
      "too-many-requests": "resultTooMany",
    };

    function ChannelCard({ request, onDismiss }) {
      const [values, setValues] = useState(initialChannelValues(request));
      const [errors, setErrors] = useState({});
      const [busy, setBusy] = useState(false);
      const [revealed, setRevealed] = useState({});
      const [copyFeedback, setCopyFeedback] = useState({});
      const [cacheEnabled, setCacheEnabled] = useState(false);
      const [cacheTtl, setCacheTtl] = useState("15");
      const [cacheMaxUses, setCacheMaxUses] = useState("50");
      const [allowOnce, setAllowOnce] = useState(false);
      const [authorizeCaller, setAuthorizeCaller] = useState(false);
      const caller = request.caller || {};
      const finished = request.status !== "queued";
      const fields = request.fields || [];
      const cacheEligible = fields.length > 0 && caller.verified === true;
      const authorization = request.authorization || "whitelist";
      const needsAuthorization = authorization === "none";
      const canTemporaryAuthorize = needsAuthorization && caller.verified === true;
      const showReuseLimits = cacheEnabled || (canTemporaryAuthorize && authorizeCaller);
      const submitBlocked = busy || (needsAuthorization && !allowOnce && !authorizeCaller);
      const setValue = (name, value) => setValues((current) => ({ ...current, [name]: value }));
      const setFormError = (error) => setErrors({ _form: channelErrorText(error) });
      const remaining = !finished && request.remainingMs !== undefined
        ? channelT("remaining", { seconds: Math.max(0, Math.ceil(request.remainingMs / 1000)) }) : "";
      const callerLine = channelT("callerLine", {
        host: request.host || channelT("hostFallback"),
        user: caller.user || channelT("unknownUser"),
        pid: caller.pid ?? "?",
        ppid: caller.ppid ?? "?",
        exe: caller.exe || "",
        verified: caller.verified ? channelT("verified") : channelT("unverified"),
        remaining,
      });

      const submit = async () => {
        if (finished || busy) return;
        if (needsAuthorization && !allowOnce && !authorizeCaller) return;
        const nextErrors = {};
        for (const field of fields) {
          const message = channelFieldError(field, values[field.name]);
          if (message) nextErrors[field.name] = message;
        }
        const limits = showReuseLimits ? channelReuseLimits(cacheTtl, cacheMaxUses) : { error: "", ttlMinutes: null, maxUses: null };
        if (limits.error) nextErrors._reuse = limits.error;
        const cacheOption = cacheEligible && cacheEnabled && !limits.error
          ? { ttlMinutes: limits.ttlMinutes, maxUses: limits.maxUses } : null;
        const authorizeOption = canTemporaryAuthorize && authorizeCaller && !limits.error
          ? { ttlMinutes: limits.ttlMinutes, maxUses: limits.maxUses } : null;
        if (Object.keys(nextErrors).length > 0) { setErrors(nextErrors); return; }
        setBusy(true);
        setErrors({});
        try {
          const body = channelAnswerBody(request.id, fields, values, cacheOption, {
            allowOnce: needsAuthorization && allowOnce,
            authorize: authorizeOption,
          });
          await channelApi("/answer", { method: "POST", body });
        } catch (error) {
          setFormError(error);
        } finally {
          setBusy(false);
        }
      };

      const cancel = async () => {
        if (finished || busy) return;
        setBusy(true);
        try { await channelApi("/cancel", { method: "POST", body: { id: request.id } }); }
        catch (error) { setFormError(error); }
        finally { setBusy(false); }
      };

      useEffect(() => {
        if (typeof document === "undefined" || !document || typeof document.addEventListener !== "function") {
          return undefined;
        }
        const onKeyDown = (event) => {
          if (event.key !== "Escape") return;
          if (typeof event.stopPropagation === "function") event.stopPropagation();
          if (typeof event.preventDefault === "function") event.preventDefault();
          if (finished) onDismiss();
          else void cancel();
        };
        document.addEventListener("keydown", onKeyDown);
        return () => {
          if (typeof document.removeEventListener === "function") document.removeEventListener("keydown", onKeyDown);
        };
      }, [cancel, finished, onDismiss]);

      const outputs = (request.output || []).map((block, index) => {
        if (block.kind === "text") return h("div", { className: "dsh-channel-output", key: `o${index}` }, block.text);
        if (block.kind === "token") {
          const hidden = block.hideByDefault && !revealed[`o${index}`];
          const copyKey = `o${index}`;
          const feedback = copyFeedback[copyKey];
          return h("div", { className: "dsh-channel-output", key: `o${index}` },
            h("div", { className: "dsh-channel-token" }, hidden ? channelT("maskedToken") : block.value),
            h("div", { className: "dsh-channel-actions" },
              block.hideByDefault ? h("button", {
                type: "button", className: "dsh-channel-button",
                onClick: () => setRevealed((current) => ({ ...current, [`o${index}`]: !current[`o${index}`] })),
              }, hidden ? channelT("show") : channelT("hide")) : null,
              h("button", {
                type: "button", className: "dsh-channel-button",
                onClick: () => {
                  void (async () => {
                    let copied = false;
                    try { copied = await channelCopyText(block.value); } catch { copied = false; }
                    setCopyFeedback((current) => ({ ...current, [copyKey]: copied ? "success" : "failed" }));
                  })();
                },
              }, channelT("copy")),
              feedback ? h("span", {
                className: "dsh-channel-caller", role: "status", "aria-live": "polite",
              }, channelT(feedback === "success" ? "copySuccess" : "copyFailed")) : null));
        }
        if (block.kind === "link") {
          return h("div", { className: "dsh-channel-output", key: `o${index}` },
            h("a", { href: block.url, target: "_blank", rel: "noopener noreferrer" }, block.label || block.url));
        }
        if (block.kind === "image") {
          return h("div", { className: "dsh-channel-output", key: `o${index}` },
            block.label ? h("div", null, block.label) : null,
            h("img", {
              src: block.dataUrl,
              alt: block.alt || block.label || channelT("imageAlt"),
            }));
        }
        return null;
      });

      const progress = request.progress ? h("div", null,
        h("div", { className: "dsh-channel-caller" },
          (request.progress.label || channelT("progressDefault"))
            + (request.progress.percent !== undefined ? channelT("progressPercent", { percent: request.progress.percent }) : "")),
        request.progress.percent !== undefined
          ? h("div", { className: "dsh-channel-progress" }, h("div", { style: { width: `${request.progress.percent}%` } }))
          : null) : null;

      const renderField = (field, index) => {
        const value = values[field.name];
        const common = {
          className: "dsh-channel-input",
          name: field.name,
          value: field.type === "boolean" ? undefined : value,
          onChange: (event) => setValue(field.name, field.type === "boolean" ? event.target.checked : event.target.value),
          placeholder: field.placeholder || "",
          autoComplete: field.type === "secret" ? "new-password" : "off",
          autoFocus: index === 0 && field.type !== "boolean",
          "aria-label": field.label,
        };
        let control;
        if (field.type === "select") {
          control = h("select", { ...common, value },
            h("option", { value: "" }, field.required ? channelT("selectRequired") : channelT("selectOptional")),
            (field.options || []).map((option) => h("option", { key: option.value, value: option.value }, option.label)));
        } else if (field.type === "boolean") {
          control = h("label", { className: "dsh-channel-field" },
            h("input", {
              type: "checkbox", checked: value === true, onChange: common.onChange, autoFocus: index === 0,
            }), field.label);
        } else if (field.type === "textarea") {
          control = h("textarea", { ...common, maxLength: field.maxLength || undefined });
        } else if (field.type === "secret") {
          control = h("div", { className: "dsh-channel-field" },
            h("div", { style: { display: "flex", gap: 8 } },
              h("input", { ...common, type: revealed[field.name] ? "text" : "password", maxLength: field.maxLength || undefined }),
              h("button", {
                type: "button", className: "dsh-channel-button",
                onClick: () => setRevealed((current) => ({ ...current, [field.name]: !current[field.name] })),
              }, revealed[field.name] ? channelT("hide") : channelT("show"))));
        } else if (field.type === "number") {
          control = h("input", { ...common, type: "number", min: field.min, max: field.max, step: "any" });
        } else {
          control = h("input", { ...common, type: "text", maxLength: field.maxLength || undefined });
        }
        return h("div", { className: "dsh-channel-field", key: field.name },
          field.type === "boolean" ? null : h("span", null, field.label, field.required ? " *" : ""),
          field.description ? h("span", { className: "dsh-channel-caller" }, field.description) : null,
          control,
          errors[field.name] ? h("span", { className: "dsh-channel-error", role: "alert" }, errors[field.name]) : null);
      };

      const form = finished ? null : h("form", {
        onSubmit: (event) => { event.preventDefault(); void submit(); },
      },
        fields.map(renderField),
        (needsAuthorization || canTemporaryAuthorize || cacheEligible) ? h("div", { className: "dsh-channel-field" },
          needsAuthorization ? h("p", { className: "dsh-channel-banner" },
            channelT(caller.verified === true ? "authorizationNeeded" : "authorizationNeededUnverified")) : null,
          needsAuthorization ? h("label", { style: { display: "flex", alignItems: "center", gap: 8 } },
            h("input", {
              type: "checkbox", name: "channel-allow-once", checked: allowOnce,
              onChange: (event) => setAllowOnce(event.target.checked),
            }), channelT("allowOnceLabel")) : null,
          canTemporaryAuthorize ? h("label", { style: { display: "flex", alignItems: "center", gap: 8 } },
            h("input", {
              type: "checkbox", name: "channel-temp-authorize", checked: authorizeCaller,
              onChange: (event) => setAuthorizeCaller(event.target.checked),
            }), channelT("authorizeCallerLabel")) : null,
          cacheEligible ? h("label", { style: { display: "flex", alignItems: "center", gap: 8 } },
            h("input", {
              type: "checkbox", name: "channel-cache", checked: cacheEnabled,
              onChange: (event) => setCacheEnabled(event.target.checked),
            }), channelT("cacheEnable")) : null,
          needsAuthorization ? h("p", { className: "dsh-channel-caller" }, channelT("allowOnceHelp")) : null,
          canTemporaryAuthorize ? h("p", { className: "dsh-channel-caller" }, channelT("authorizeCallerHelp")) : null,
          needsAuthorization && cacheEligible
            ? h("p", { className: "dsh-channel-caller" }, channelT("cacheRequiresAuthorization")) : null,
          showReuseLimits ? h("div", { style: { display: "flex", gap: 8, flexWrap: "wrap" } },
            h("label", { className: "dsh-channel-field" }, channelT("cacheTtlLabel"),
              h("input", {
                className: "dsh-channel-input", type: "number", min: 1, max: 1440,
                value: cacheTtl, "aria-label": channelT("cacheTtlLabel"),
                onChange: (event) => setCacheTtl(event.target.value),
              })),
            h("label", { className: "dsh-channel-field" }, channelT("cacheMaxUsesLabel"),
              h("input", {
                className: "dsh-channel-input", type: "number", min: 1, max: 200,
                value: cacheMaxUses, "aria-label": channelT("cacheMaxUsesLabel"),
                onChange: (event) => setCacheMaxUses(event.target.value),
              }))) : null,
          errors._reuse ? h("div", { className: "dsh-channel-error", role: "alert" }, errors._reuse) : null) : null,
        errors._form ? h("div", { className: "dsh-channel-error", role: "alert" }, errors._form) : null,
        h("div", { className: "dsh-channel-actions" },
          h("button", { type: "button", className: "dsh-channel-button", disabled: busy, onClick: () => void cancel() }, request.cancelLabel || channelT("cancel")),
          fields.length > 0
            ? h("button", { type: "submit", className: "dsh-channel-button dsh-channel-button-primary", disabled: submitBlocked }, busy ? channelT("submitting") : (request.submitLabel || channelT("submit")))
            : h("button", { type: "button", className: "dsh-channel-button dsh-channel-button-primary", disabled: submitBlocked, autoFocus: true, onClick: () => void submit() }, busy ? channelT("submitting") : (request.submitLabel || channelT("close")))));

      const resultLabel = CHANNEL_RESULT_KEYS[request.status]
        ? channelT(CHANNEL_RESULT_KEYS[request.status]) : request.status;
      const result = finished ? h(React.Fragment, null,
        h("div", { className: `dsh-channel-result ${request.status}` }, resultLabel),
        h("div", { className: "dsh-channel-actions" },
          h("button", { type: "button", className: "dsh-channel-button", onClick: onDismiss }, channelT("close")))) : null;

      return h(React.Fragment, null,
        h("style", null, CHANNEL_CSS),
        h("div", {
          className: "dsh-channel-backdrop",
          tabIndex: -1,
          onMouseDown: (event) => {
            if (event.target !== event.currentTarget) return;
            if (finished) onDismiss();
            else void cancel();
          },
        },
          h("div", { className: "dsh-channel-card", role: "dialog", "aria-modal": true, "aria-label": channelT("requestTitle") },
            h("div", { className: "dsh-channel-head" },
              h("div", null,
                h("h2", { className: "dsh-channel-title" }, request.title || channelT("requestTitle")),
                h("p", { className: "dsh-channel-sub" }, callerLine))),
            h("div", { className: "dsh-channel-body" },
              h("p", { className: "dsh-channel-banner" }, channelT("callerProvidedBanner")),
              h("p", { className: "dsh-channel-caller" }, channelT("authorizationState", {
                state: channelT(authorization === "temporary"
                  ? "authorizationTemporary"
                  : (authorization === "none" ? "authorizationNone" : "authorizationWhitelist")),
              })),
              request.description ? h("p", { className: "dsh-channel-description" }, request.description) : null,
              caller.commandLine ? h("p", { className: "dsh-channel-caller" }, h("code", null, caller.commandLine)) : null,
              (caller.cwd || caller.startedAt) ? h("p", { className: "dsh-channel-caller" },
                [
                  caller.cwd ? channelT("cwdLine", { cwd: caller.cwd }) : "",
                  caller.startedAt ? channelT("startedLine", { startedAt: caller.startedAt }) : "",
                ].filter(Boolean).join(" · ")) : null,
              outputs,
              progress,
              result,
              form))));
    }

    function ChannelOverlay() {
      const [requests, setRequests] = useState([]);
      const [config, setConfig] = useState({ autoOpen: true });
      const [open, setOpen] = useState(false);
      const [hiddenId, setHiddenId] = useState(null);
      const [error, setError] = useState("");

      useEffect(() => {
        let alive = true;
        let timer = null;
        const load = async () => {
          try {
            if (!alive) return;
            if (isChannelDocumentHidden()) return;
            const data = await channelPollState();
            if (!alive) return;
            if (data === null) {
              setRequests((current) => channelRefreshRemaining(current));
            } else {
              setRequests(Array.isArray(data.requests) ? data.requests : []);
              if (data.config) setConfig(data.config);
            }
            setError("");
          } catch (err) {
            if (alive) setError(channelErrorText(err));
          } finally {
            if (alive) timer = setTimeout(load, 900);
          }
        };
        void load();
        return () => { alive = false; if (timer) clearTimeout(timer); };
      }, []);

      useEffect(() => {
        if (requests.length === 0) { setHiddenId(null); setOpen(false); }
      }, [requests.length]);

      if (requests.length === 0) return null;
      const current = requests.find((item) => item.id !== hiddenId) || null;
      const showCard = Boolean(current) && (config.autoOpen !== false || open);
      return h(React.Fragment, null,
        h("style", null, CHANNEL_CSS),
        !showCard ? h("button", {
          type: "button", className: "dsh-channel-pill", title: error || channelT("pillTitle"),
          "aria-label": channelT("pillText", { count: requests.length }),
          onClick: () => setOpen(true),
        }, channelT("pillText", { count: requests.length })) : null,
        showCard ? h(ChannelCard, {
          key: current.id, request: current,
          onDismiss: () => { setHiddenId(current.id); setOpen(false); },
        }) : null);
    }

    const CHANNEL_CONFIG_DEFAULT = {
      whitelist: { enabled: true, entries: [] },
      defaultTimeoutMs: 120000,
      maxTimeoutMs: 600000,
      maxPending: 8,
      autoOpen: true,
      audit: { enabled: true, maxEntries: 200, retentionDays: 7 },
    };
    let channelConfigCache = null;
    let channelConfigLoading = false;
    let channelRecentCache = null;
    let channelRecentLoading = false;

    function defaultChannelConfig() {
      return JSON.parse(JSON.stringify(CHANNEL_CONFIG_DEFAULT));
    }

    function newChannelEntryId() {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
      return `entry-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }

    function isAbsoluteExePath(value) {
      const text = String(value ?? "").trim();
      return text.startsWith("/") || /^[A-Za-z]:[\\/]/.test(text) || text.startsWith("\\\\");
    }

    /** The same rules the Host validates, phrased for the field they belong to. */
    function channelFormErrors(model) {
      const maxTimeout = Number.isInteger(model?.maxTimeoutMs) ? model.maxTimeoutMs : 600000;
      const audit = model?.audit || {};
      const errors = {
        defaultTimeoutMs: "",
        maxPending: "",
        auditEntries: "",
        auditDays: "",
        entries: [],
      };
      if (!Number.isInteger(model?.maxTimeoutMs) || model.maxTimeoutMs < 1000) {
        errors.defaultTimeoutMs = channelT("settingsErrorMaxTimeout");
      } else if (!Number.isInteger(model?.defaultTimeoutMs) || model.defaultTimeoutMs < 1000) {
        errors.defaultTimeoutMs = channelT("settingsErrorTimeout", { max: maxTimeout });
      } else if (model.defaultTimeoutMs > model.maxTimeoutMs) {
        errors.defaultTimeoutMs = channelT("settingsErrorTimeoutMax", { max: maxTimeout });
      }
      if (!Number.isInteger(model?.maxPending) || model.maxPending < 1 || model.maxPending > 64) {
        errors.maxPending = channelT("settingsErrorMaxPending");
      }
      if (!Number.isInteger(audit.maxEntries) || audit.maxEntries < 1 || audit.maxEntries > 10000) {
        errors.auditEntries = channelT("settingsErrorAuditEntries");
      }
      if (!Number.isInteger(audit.retentionDays) || audit.retentionDays < 1) {
        errors.auditDays = channelT("settingsErrorAuditDays");
      }
      errors.entries = ((model?.whitelist?.entries) || []).map((entry) => {
        const name = String(entry?.name ?? "").trim();
        const exe = String(entry?.exe ?? "").trim();
        let exeError = "";
        if (!exe) exeError = channelT("settingsErrorEntryExe");
        else if (!isAbsoluteExePath(exe)) exeError = channelT("settingsErrorEntryExeAbsolute");
        return { name: name ? "" : channelT("settingsErrorEntryName"), exe: exeError };
      });
      return errors;
    }

    function channelFormHasErrors(errors) {
      return Boolean(errors.defaultTimeoutMs || errors.maxPending || errors.auditEntries || errors.auditDays
        || errors.entries.some((entry) => entry.name || entry.exe));
    }

    function savedWebhookSnapshot(config) {
      return {
        enabled: config?.report?.webhook === true,
        url: config?.webhook?.url ?? "",
        template: config?.webhook?.template ?? "",
      };
    }

    function ChannelSettings() {
      const [model, setModel] = useState(channelConfigCache || defaultChannelConfig());
      const [loaded, setLoaded] = useState(channelConfigCache !== null);
      const [loadError, setLoadError] = useState("");
      const [configLoadFailed, setConfigLoadFailed] = useState(false);
      const [usingDefaults, setUsingDefaults] = useState(false);
      const [recent, setRecent] = useState(channelRecentCache);
      const [recentError, setRecentError] = useState("");
      const [notice, setNotice] = useState("");
      const [noticeTone, setNoticeTone] = useState("");
      const [showErrors, setShowErrors] = useState(false);
      const [busy, setBusy] = useState(false);
      const [cacheEntries, setCacheEntries] = useState([]);
      const [cacheLoaded, setCacheLoaded] = useState(false);
      const [cacheNotice, setCacheNotice] = useState("");
      const [cacheBusy, setCacheBusy] = useState("");
      const loadCache = async () => {
        try {
          const data = await channelApi("/cache");
          setCacheEntries(Array.isArray(data.entries) ? data.entries : []);
          setCacheLoaded(true);
          setCacheNotice("");
        } catch (error) {
          setCacheLoaded(true);
          setCacheNotice(channelStatusErrorText(error, "settingsCacheLoadError"));
        }
      };
      useEffect(() => { void loadCache(); }, []);
      const removeCacheEntryFromList = async (id) => {
        setCacheBusy(id);
        let failure = "";
        try {
          await channelApi("/cache/delete", { method: "POST", body: { id } });
        } catch (error) {
          failure = error && error.status === 404
            ? channelT("settingsCacheGone")
            : channelStatusErrorText(error, "settingsCacheDeleteFailed");
        }
        try {
          const data = await channelApi("/cache");
          setCacheEntries(Array.isArray(data.entries) ? data.entries : []);
          setCacheLoaded(true);
        } catch (error) {
          failure = failure || channelStatusErrorText(error, "settingsCacheLoadError");
        }
        setCacheNotice(failure);
        setCacheBusy("");
      };
      const [authorizations, setAuthorizations] = useState([]);
      const [authLoaded, setAuthLoaded] = useState(false);
      const [authNotice, setAuthNotice] = useState("");
      const [authBusy, setAuthBusy] = useState("");
      const loadAuthorizations = async () => {
        try {
          const data = await channelApi("/temporary-authorizations");
          setAuthorizations(Array.isArray(data.entries) ? data.entries : []);
          setAuthLoaded(true);
          setAuthNotice("");
        } catch (error) {
          setAuthLoaded(true);
          setAuthNotice(channelStatusErrorText(error, "settingsTemporaryAuthorizationsLoadError"));
        }
      };
      useEffect(() => { void loadAuthorizations(); }, []);
      const removeAuthorization = async (id) => {
        setAuthBusy(id);
        let failure = "";
        try {
          await channelApi("/temporary-authorizations/delete", { method: "POST", body: { id } });
        } catch (error) {
          failure = error && error.status === 404
            ? channelT("settingsTemporaryAuthorizationsGone")
            : channelStatusErrorText(error, "settingsTemporaryAuthorizationsDeleteFailed");
        }
        try {
          const data = await channelApi("/temporary-authorizations");
          setAuthorizations(Array.isArray(data.entries) ? data.entries : []);
          setAuthLoaded(true);
        } catch (error) {
          failure = failure || channelStatusErrorText(error, "settingsTemporaryAuthorizationsLoadError");
        }
        setAuthNotice(failure);
        setAuthBusy("");
      };

      if (!channelConfigCache && !channelConfigLoading && !configLoadFailed && !usingDefaults) {
        channelConfigLoading = true;
        fetch("/dsh-tools/channel/config")
          .then((response) => (response.ok
            ? response.json()
            : Promise.reject(new Error(channelT("settingsConfigLoadError", { status: response.status })))))
          .then((body) => {
            const next = body && body.config ? body.config : defaultChannelConfig();
            channelConfigCache = next;
            setModel(next);
            setLoaded(true);
            setUsingDefaults(false);
            setConfigLoadFailed(false);
            setLoadError("");
            setNotice("");
            setNoticeTone("");
          })
          .catch((error) => {
            setConfigLoadFailed(true);
            setLoadError(String(error && error.message ? error.message : channelT("settingsConfigLoadFailed")));
          })
          .finally(() => { channelConfigLoading = false; });
      }
      if (channelRecentCache === null && !channelRecentLoading) {
        channelRecentLoading = true;
        fetch("/dsh-tools/channel/recent")
          .then((response) => (response.ok
            ? response.json()
            : Promise.reject(new Error(channelT("settingsRecentLoadError", { status: response.status })))))
          .then((body) => {
            channelRecentCache = (body && body.recent) || [];
            setRecent(channelRecentCache);
            setRecentError("");
          })
          .catch((error) => {
            channelRecentCache = [];
            setRecent(channelRecentCache);
            setRecentError(channelStatusErrorText(error, "settingsRecentLoadError"));
          })
          .finally(() => { channelRecentLoading = false; });
      }

      const retryConfigLoad = () => {
        channelConfigLoading = false;
        setConfigLoadFailed(false);
        setUsingDefaults(false);
        setLoadError("");
      };
      const continueWithDefaults = () => {
        setUsingDefaults(true);
      };

      const editModel = (updater) => {
        setNotice("");
        setNoticeTone("");
        setModel(updater);
      };
      const updateWhitelist = (patch) => editModel((current) => ({
        ...current,
        whitelist: { ...(current.whitelist || {}), ...patch },
      }));
      const updateEntries = (updater) => editModel((current) => {
        const whitelist = current.whitelist || {};
        return {
          ...current,
          whitelist: { ...whitelist, entries: updater(whitelist.entries || []) },
        };
      });
      const updateEntry = (index, patch) => updateEntries((entries) => (
        entries.map((entry, i) => (i === index ? { ...entry, ...patch } : entry))
      ));
      const addEntry = (entry) => updateEntries((entries) => [...entries, entry || {
        id: newChannelEntryId(), name: "", exe: "", argsContains: "", enabled: true, note: "",
      }]);
      const removeEntry = (index) => updateEntries((entries) => entries.filter((_, i) => i !== index));
      const trustCaller = (item) => {
        const caller = item.caller || {};
        if (!caller.exe) return;
        addEntry({
          id: newChannelEntryId(), name: item.title || caller.exe, exe: caller.exe,
          argsContains: caller.commandLine || "", enabled: true, note: channelT("settingsAddedNote"),
        });
      };
      const save = async () => {
        const errors = channelFormErrors(model);
        if (channelFormHasErrors(errors)) {
          setShowErrors(true);
          setNotice(channelT("settingsValidationFailed"));
          setNoticeTone("error");
          return;
        }
        setShowErrors(false);
        setBusy(true);
        try {
          const result = await postJson("/dsh-tools/channel/config", model);
          if (!result.ok) {
            setNotice(channelT("settingsSaveFailed", { status: result.status }));
            setNoticeTone("error");
          } else {
            channelConfigCache = result.body.config || model;
            setModel(channelConfigCache);
            setLoaded(true);
            setUsingDefaults(false);
            setConfigLoadFailed(false);
            setLoadError("");
            setNotice(channelT("settingsSaved"));
            setNoticeTone("success");
          }
        } catch {
          setNotice(channelT("settingsSaveError"));
          setNoticeTone("error");
        } finally {
          setBusy(false);
        }
      };
      const entries = (model.whitelist && model.whitelist.entries) || [];
      const errors = channelFormErrors(model);
      return h("section", {
        className: "dsh-settings-group dsh-shell-settings-channel",
        "aria-labelledby": "dsh-shell-settings-channel-title",
      },
        h("div", { className: "dsh-settings-group-head" },
          h("h2", { className: "dsh-settings-group-title", id: "dsh-shell-settings-channel-title" }, channelT("settingsTitle")),
          h("p", { className: "dsh-settings-group-desc" }, channelT("settingsChannelDesc"))),

        usingDefaults
          ? h("div", { className: "dsh-settings-alert dsh-settings-alert-warn", role: "alert" },
            h("p", { className: "dsh-settings-help" }, channelT("settingsConfigUsingDefaults")),
            h("button", { type: "button", className: "dsh-settings-button", style: { color: "inherit" }, onClick: retryConfigLoad }, channelT("settingsConfigLoadRetry")))
          : loadError !== ""
            ? h("div", { className: "dsh-settings-alert dsh-settings-alert-error", role: "alert" },
              h("p", { className: "dsh-settings-error" }, loadError),
              h("div", { className: "dsh-settings-actions" },
                h("button", { type: "button", className: "dsh-settings-button", style: { color: "inherit" }, onClick: retryConfigLoad }, channelT("settingsConfigLoadRetry")),
                h("button", { type: "button", className: "dsh-settings-button", style: { color: "inherit" }, onClick: continueWithDefaults }, channelT("settingsConfigUseDefaults"))))
            : null,

        h("div", { className: "dsh-settings-card" },
          h("h3", { className: "dsh-settings-card-title" }, channelT("settingsWhitelistTitle")),
          h("label", { className: "dsh-settings-check" },
            h("input", {
              type: "checkbox",
              checked: model.whitelist && model.whitelist.enabled !== false,
              onChange: (event) => updateWhitelist({ enabled: event.target.checked }),
            }),
            channelT("settingsWhitelistToggle")),
          h("p", { className: "dsh-settings-help" }, channelT("settingsWhitelistHelp")),
          entries.length === 0
            ? h("p", { className: "dsh-settings-help" }, channelT("settingsWhitelistEmpty"))
            : entries.map((entry, index) => {
              const entryError = errors.entries[index] || { name: "", exe: "" };
              return h("div", { className: "dsh-settings-entry", key: entry.id || index },
              h("div", { className: "dsh-settings-entry-head" },
                h("h4", { className: "dsh-settings-entry-title" }, channelT("settingsEntryTitle", { index: index + 1 })),
                h("button", {
                  type: "button",
                  className: "dsh-settings-button dsh-settings-button-danger",
                  onClick: () => removeEntry(index),
                }, channelT("settingsRemove"))),
              h("label", { className: "dsh-settings-field" },
                h("span", { className: "dsh-settings-label" }, channelT("settingsName")),
                h("input", {
                  className: "dsh-settings-input",
                  value: entry.name,
                  onChange: (event) => updateEntry(index, { name: event.target.value }),
                }),
                showErrors && entryError.name
                  ? h("p", { className: "dsh-settings-error", role: "alert" }, entryError.name)
                  : null),
              h("label", { className: "dsh-settings-field" },
                h("span", { className: "dsh-settings-label" }, channelT("settingsExe")),
                h("input", {
                  className: "dsh-settings-input",
                  value: entry.exe,
                  onChange: (event) => updateEntry(index, { exe: event.target.value }),
                }),
                showErrors && entryError.exe
                  ? h("p", { className: "dsh-settings-error", role: "alert" }, entryError.exe)
                  : null),
              h("label", { className: "dsh-settings-field" },
                h("span", { className: "dsh-settings-label" }, channelT("settingsArgs")),
                h("input", {
                  className: "dsh-settings-input",
                  value: entry.argsContains,
                  onChange: (event) => updateEntry(index, { argsContains: event.target.value }),
                })),
              h("label", { className: "dsh-settings-field" },
                h("span", { className: "dsh-settings-label" }, channelT("settingsNote")),
                h("input", {
                  className: "dsh-settings-input",
                  value: entry.note || "",
                  onChange: (event) => updateEntry(index, { note: event.target.value }),
                })),
              h("label", { className: "dsh-settings-check" },
                h("input", {
                  type: "checkbox",
                  checked: entry.enabled !== false,
                  onChange: (event) => updateEntry(index, { enabled: event.target.checked }),
                }),
                channelT("settingsEnabled")));
            }),
          h("div", { className: "dsh-settings-actions" },
            h("button", {
              type: "button",
              className: "dsh-settings-button",
              style: { color: "inherit" },
              onClick: () => addEntry(),
            }, channelT("settingsAddEntry")))),

        h("div", { className: "dsh-settings-card" },
          h("h3", { className: "dsh-settings-card-title" }, channelT("settingsBehavior")),
          h("div", { className: "dsh-settings-two" },
            h("label", { className: "dsh-settings-field" },
              h("span", { className: "dsh-settings-label" }, channelT("settingsDefaultTimeout")),
              h("input", {
                type: "number",
                className: "dsh-settings-input",
                value: model.defaultTimeoutMs,
                onChange: (event) => editModel({ ...model, defaultTimeoutMs: Number(event.target.value) }),
              }),
              showErrors && errors.defaultTimeoutMs
                ? h("p", { className: "dsh-settings-error", role: "alert" }, errors.defaultTimeoutMs)
                : null),
            h("label", { className: "dsh-settings-field" },
              h("span", { className: "dsh-settings-label" }, channelT("settingsMaxPending")),
              h("input", {
                type: "number",
                className: "dsh-settings-input",
                value: model.maxPending,
                onChange: (event) => editModel({ ...model, maxPending: Number(event.target.value) }),
              }),
              showErrors && errors.maxPending
                ? h("p", { className: "dsh-settings-error", role: "alert" }, errors.maxPending)
                : null)),
          h("label", { className: "dsh-settings-check" },
            h("input", {
              type: "checkbox",
              checked: model.autoOpen !== false,
              onChange: (event) => editModel({ ...model, autoOpen: event.target.checked }),
            }),
            channelT("settingsAutoOpen")),
          h("label", { className: "dsh-settings-check" },
            h("input", {
              type: "checkbox",
              checked: !model.audit || model.audit.enabled !== false,
              onChange: (event) => editModel({ ...model, audit: { ...(model.audit || {}), enabled: event.target.checked } }),
            }),
            channelT("settingsAuditEnabled")),
          h("p", { className: "dsh-settings-label" }, channelT("settingsAuditLimits")),
          h("div", { className: "dsh-settings-two" },
            h("label", { className: "dsh-settings-field" },
              h("span", { className: "dsh-settings-label" }, channelT("settingsAuditEntries")),
              h("input", {
                type: "number",
                className: "dsh-settings-input",
                value: model.audit && model.audit.maxEntries,
                onChange: (event) => editModel({ ...model, audit: { ...(model.audit || {}), maxEntries: Number(event.target.value) } }),
              }),
              showErrors && errors.auditEntries
                ? h("p", { className: "dsh-settings-error", role: "alert" }, errors.auditEntries)
                : null),
            h("label", { className: "dsh-settings-field" },
              h("span", { className: "dsh-settings-label" }, channelT("settingsAuditDays")),
              h("input", {
                type: "number",
                className: "dsh-settings-input",
                value: model.audit && model.audit.retentionDays,
                onChange: (event) => editModel({ ...model, audit: { ...(model.audit || {}), retentionDays: Number(event.target.value) } }),
              }),
              showErrors && errors.auditDays
                ? h("p", { className: "dsh-settings-error", role: "alert" }, errors.auditDays)
                : null))),

        h("p", { className: "dsh-settings-help" }, channelT("settingsPendingSaveHint")),
        h("div", { className: "dsh-settings-footer" },
          h("button", {
            type: "button",
            className: "dsh-settings-button dsh-settings-button-primary",
            style: { color: "inherit" },
            disabled: busy || !(loaded || usingDefaults),
            onClick: save,
          }, channelT("settingsSave")),
          !loaded && !usingDefaults && loadError === "" && notice === "" ? h("p", { className: "dsh-settings-status" }, channelT("settingsLoading")) : null,
          notice !== "" ? h("p", {
            className: "dsh-settings-status",
            role: "status",
            "data-tone": noticeTone,
          }, notice) : null),

        h("details", { className: "dsh-settings-card dsh-settings-details" },
          h("summary", { className: "dsh-settings-card-title" }, channelT("settingsUsage")),
          h("p", { className: "dsh-settings-help" }, channelT("settingsUsageCli")),
          h("p", { className: "dsh-settings-help" }, channelT("settingsEndpoint")),
          h("p", { className: "dsh-settings-help" }, channelT("settingsRemote"))),

        h("div", { className: "dsh-settings-subhead" },
          h("h3", { className: "dsh-settings-card-title" }, channelT("settingsRuntimeTitle")),
          h("p", { className: "dsh-settings-help" }, channelT("settingsRuntimeHelp"))),

        h("div", { className: "dsh-settings-card" },
          h("h4", { className: "dsh-settings-card-title" }, channelT("settingsRecent")),
          recent === null
            ? h("p", { className: "dsh-settings-help" }, channelT("settingsRecentLoading"))
            : recentError !== ""
              ? h("p", { className: "dsh-settings-error", role: "alert" }, recentError)
              : (recent || []).length === 0
                ? h("p", { className: "dsh-settings-help" }, channelT("settingsRecentEmpty"))
                : (recent || []).map((item) => {
                  const outcomeKey = RECENT_OUTCOME_KEYS[item.outcome];
                  const outcome = outcomeKey ? channelT(outcomeKey) : (item.outcome || "");
                  return h("div", { key: `${item.at}-${item.id}`, className: "dsh-settings-entry" },
              h("p", { className: "dsh-settings-help" }, `${item.at || ""} · ${item.title || ""} · ${outcome}${item.blocked ? channelT("settingsBlockedSuffix") : ""}${(item.fieldNames || []).length ? channelT("settingsFieldsSuffix", { fields: item.fieldNames.join(", ") }) : ""}`),
              h("p", { className: "dsh-settings-help" }, channelT("settingsCallerLine", {
                user: (item.caller && item.caller.user) || channelT("unknownUser"),
                exe: (item.caller && item.caller.exe) || "",
                commandLine: (item.caller && item.caller.commandLine) || "",
              })),
              item.caller && item.caller.exe
                ? h("div", { className: "dsh-settings-actions" },
                  h("button", {
                    type: "button",
                    className: "dsh-settings-button",
                    style: { color: "inherit" },
                    onClick: () => trustCaller(item),
                  }, channelT("settingsJoinWhitelist")))
                : null);
                })),

        h("div", { className: "dsh-settings-card" },
          h("div", { className: "dsh-settings-card-head" },
            h("h4", { className: "dsh-settings-card-title" }, channelT("settingsCache")),
            h("button", {
              type: "button",
              className: "dsh-settings-button",
              style: { color: "inherit" },
              onClick: () => void loadCache(),
            }, channelT("settingsCacheRefresh"))),
          !cacheLoaded ? h("p", { className: "dsh-settings-help" }, channelT("settingsCacheLoading")) : null,
          cacheNotice !== "" ? h("p", { className: "dsh-settings-error", role: "alert" }, cacheNotice) : null,
          cacheLoaded && cacheEntries.length === 0 && cacheNotice === ""
            ? h("p", { className: "dsh-settings-help" }, channelT("settingsCacheEmpty"))
            : cacheLoaded ? cacheEntries.map((entry) => {
              const sourceLine = channelT("settingsCallerLine", {
                user: (entry.source && entry.source.user) || channelT("unknownUser"),
                exe: (entry.source && entry.source.exe) || "",
                commandLine: (entry.source && entry.source.commandLine) || "",
              });
              return h("div", { key: entry.id, className: "dsh-settings-entry" },
                h("p", { className: "dsh-settings-help", style: { whiteSpace: "pre-wrap" } }, entry.description || ""),
                h("p", {
                  className: "dsh-settings-help",
                  style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
                  title: sourceLine,
                }, sourceLine),
                h("p", { className: "dsh-settings-help" }, channelT("settingsFieldsSuffix", {
                  fields: channelCacheFieldsText(entry.fields),
                })),
                h("p", { className: "dsh-settings-help" }, channelT("settingsCacheMeta", {
                  createdAt: entry.createdAt || "",
                  expiresAt: entry.expiresAt || "",
                  ttlMinutes: entry.ttlMinutes ?? 0,
                  remaining: entry.remainingUses ?? 0,
                  max: entry.maxUses ?? 0,
                })),
                h("div", { className: "dsh-settings-actions" },
                  h("button", {
                    type: "button",
                    className: "dsh-settings-button dsh-settings-button-danger",
                    disabled: cacheBusy === entry.id,
                    onClick: () => void removeCacheEntryFromList(entry.id),
                  }, channelT("settingsCacheDelete"))));
            }) : null),

        h("div", { className: "dsh-settings-card" },
          h("div", { className: "dsh-settings-card-head" },
            h("h4", { className: "dsh-settings-card-title" }, channelT("settingsTemporaryAuthorizations")),
            h("button", {
              type: "button", className: "dsh-settings-button", style: { color: "inherit" },
              onClick: () => void loadAuthorizations(),
            }, channelT("settingsTemporaryAuthorizationsRefresh"))),
          !authLoaded ? h("p", { className: "dsh-settings-help" }, channelT("settingsTemporaryAuthorizationsLoading")) : null,
          authNotice !== "" ? h("p", { className: "dsh-settings-error", role: "alert" }, authNotice) : null,
          authLoaded && authorizations.length === 0 && authNotice === ""
            ? h("p", { className: "dsh-settings-help" }, channelT("settingsTemporaryAuthorizationsEmpty"))
            : authLoaded ? authorizations.map((entry) => {
              const sourceLine = channelT("settingsCallerLine", {
                user: (entry.source && entry.source.user) || channelT("unknownUser"),
                exe: (entry.source && entry.source.exe) || "",
                commandLine: (entry.source && entry.source.commandLine) || "",
              });
              return h("div", { key: entry.id, className: "dsh-settings-entry" },
                h("p", { className: "dsh-settings-help" }, sourceLine),
                h("p", { className: "dsh-settings-help" }, channelT("settingsTemporaryAuthorizationsMeta", {
                  createdAt: entry.createdAt || "", expiresAt: entry.expiresAt || "",
                  ttlMinutes: entry.ttlMinutes ?? 0, remaining: entry.remainingUses ?? 0, max: entry.maxUses ?? 0,
                })),
                h("p", { className: "dsh-settings-help" }, entry.lastUsedAt
                  ? channelT("settingsTemporaryAuthorizationsLastUsed", { lastUsedAt: entry.lastUsedAt })
                  : channelT("settingsTemporaryAuthorizationsUnused")),
                h("div", { className: "dsh-settings-actions" },
                  h("button", {
                    type: "button", className: "dsh-settings-button dsh-settings-button-danger",
                    disabled: authBusy === entry.id,
                    onClick: () => void removeAuthorization(entry.id),
                  }, channelT("settingsTemporaryAuthorizationsDelete"))));
            }) : null));
    }

    function ConfigForm() {
      const [model, setModel] = useState(configCache || DEFAULT_CONFIG);
      const [savedWebhook, setSavedWebhook] = useState(savedWebhookSnapshot(configCache));
      const [switchNotice, setSwitchNotice] = useState("");
      const [switchTone, setSwitchTone] = useState("");
      const [busy, setBusy] = useState(false);
      // Nothing may be saved before the real file has been read: the form
      // starts from the defaults, and saving those would overwrite the file.
      const [loaded, setLoaded] = useState(configCache !== null);
      const [interfaces, setInterfaces] = useState(interfacesCache);
      const [interfacesError, setInterfacesError] = useState("");
      const [manualAddresses, setManualAddresses] = useState(
        ((configCache || DEFAULT_CONFIG).network?.addresses || []).join("\n"),
      );
      const [health, setHealth] = useState(healthCache);
      const [loadError, setLoadError] = useState("");
      const [webhookNotice, setWebhookNotice] = useState("");
      const [webhookTone, setWebhookTone] = useState("");
      const [shortcutNotice, setShortcutNotice] = useState("");
      const [shortcutTone, setShortcutTone] = useState("");

      if (healthCache === undefined && !healthLoading) {
        healthLoading = true;
        fetch("/dsh-tools/health")
          .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
          .then((body) => { healthCache = body.health ?? null; setHealth(healthCache); })
          .catch(() => { healthCache = null; setHealth(null); })
          .finally(() => { healthLoading = false; });
      }

      if (interfacesCache === null && !interfacesLoading) {
        interfacesLoading = true;
        fetch("/dsh-tools/interfaces")
          .then((response) => (response.ok
            ? response.json()
            : Promise.reject(Object.assign(new Error(channelT("httpStatus", { status: response.status })), { status: response.status }))))
          .then((body) => {
            interfacesCache = body.interfaces || [];
            setInterfaces(interfacesCache);
            setInterfacesError("");
          })
          .catch((error) => {
            interfacesCache = [];
            setInterfaces([]);
            setInterfacesError(error && error.message ? error.message : channelT("settingsInterfacesUnknownError"));
          })
          .finally(() => { interfacesLoading = false; });
      }

      if (!configCache && !configLoading) {
        configLoading = true;
        fetch("/dsh-tools/report-config")
          .then((response) => (response.ok
            ? response.json()
            : Promise.reject(Object.assign(new Error(channelT("httpStatus", { status: response.status })), { status: response.status }))))
          .then((next) => {
            configCache = next;
            setModel(next);
            setManualAddresses((next.network?.addresses || []).join("\n"));
            setSavedWebhook(savedWebhookSnapshot(next));
            setLoaded(true);
            setLoadError("");
          })
          .catch((error) => {
            const detail = error && error.status !== undefined
              ? error.status
              : (error && error.message ? error.message : channelT("settingsInterfacesUnknownError"));
            setLoadError(channelT("settingsReportConfigLoadFailed", { status: detail }));
          })
          .finally(() => { configLoading = false; });
      }

      const setReport = (key, value) => {
        setSwitchNotice("");
        setSwitchTone("");
        if (key === "webhook") {
          setWebhookNotice("");
          setWebhookTone("");
        }
        setModel((current) => ({
          ...current, report: { ...current.report, [key]: value },
        }));
      };
      const setWebhook = (key, value) => {
        setSwitchNotice("");
        setSwitchTone("");
        setWebhookNotice("");
        setWebhookTone("");
        setModel((current) => ({
          ...current, webhook: { ...current.webhook, [key]: value },
        }));
      };
      const setNetwork = (key, value) => {
        setSwitchNotice("");
        setSwitchTone("");
        setModel((current) => ({
          ...current, network: { ...(current.network || DEFAULT_CONFIG.network), [key]: value },
        }));
      };
      const network = model.network || DEFAULT_CONFIG.network;
      const toggleAddress = (address, checked) => {
        const addresses = checked
          ? [...new Set([...(network.addresses || []), address])]
          : (network.addresses || []).filter((item) => item !== address);
        setNetwork("addresses", addresses);
        setManualAddresses(addresses.join("\n"));
      };
      const refreshInterfaces = () => {
        interfacesCache = null;
        interfacesLoading = false;
        setInterfaces(null);
        setInterfacesError("");
      };

      const save = async () => {
        setBusy(true);
        try {
          const result = await postJson("/dsh-tools/report-config", model);
          if (!result.ok) {
            const errors = result.body.errors;
            setSwitchNotice(errors && errors.length
              ? errors.join("；")
              : channelT("settingsSaveFailed", { status: result.status }));
            setSwitchTone("error");
          } else {
            configCache = result.body;
            setModel(result.body);
            setManualAddresses((result.body.network?.addresses || []).join("\n"));
            setSavedWebhook(savedWebhookSnapshot(result.body));
            setSwitchNotice(channelT("settingsSaved"));
            setSwitchTone("success");
          }
        } catch (error) {
          setSwitchNotice(String(error && error.message ? error.message : error));
          setSwitchTone("error");
        } finally {
          setBusy(false);
        }
      };

      const sendTest = async () => {
        setBusy(true);
        try {
          const result = await postJson("/dsh-tools/report-test", {});
          setWebhookTone(result.ok ? "success" : "error");
          setWebhookNotice(result.ok
            ? channelT("settingsTestSent", { status: result.body.status })
            : channelT("settingsTestFailed", { error: result.body.error || result.status }));
        } catch (error) {
          setWebhookTone("error");
          setWebhookNotice(channelT("settingsTestFailed", {
            error: error && error.message ? error.message : error,
          }));
        } finally {
          setBusy(false);
        }
      };

      const createShortcut = async () => {
        setBusy(true);
        try {
          const result = await postJson("/dsh-tools/shortcut", {});
          setShortcutTone(result.ok ? "success" : "error");
          setShortcutNotice(result.ok
            ? channelT("settingsShortcutCreated", { path: result.body.path })
            : channelT("settingsShortcutFailed", { error: result.body.error || result.status }));
        } catch (error) {
          setShortcutTone("error");
          setShortcutNotice(channelT("settingsShortcutFailed", {
            error: error && error.message ? error.message : error,
          }));
        } finally {
          setBusy(false);
        }
      };

      const webhookOn = model.report.webhook === true;
      const webhookDirty = !savedWebhook || !savedWebhook.enabled || webhookOn !== savedWebhook.enabled
        || model.webhook.url !== savedWebhook.url || model.webhook.template !== savedWebhook.template;
      return h("div", { className: "dsh-shell-settings" },
        h("style", null, SETTINGS_CSS),
        loadError !== "" ? h("div", {
          className: "dsh-settings-alert dsh-settings-alert-error",
          role: "alert",
        }, h("p", { className: "dsh-settings-error" }, loadError)) : null,
        health && health.warning ? h("div", {
          className: "dsh-settings-alert dsh-settings-alert-warn",
          role: "alert",
        },
          h("h2", { className: "dsh-settings-card-title" }, channelT("settingsHealthTitle")),
          h("p", { className: "dsh-settings-help" }, health.warning),
          h("pre", { className: "dsh-settings-code" }, health.command),
          h("p", { className: "dsh-settings-help" }, channelT("settingsHealthHelp"))) : null,

        h("section", {
          className: "dsh-settings-group",
          "aria-labelledby": "dsh-shell-settings-switch-title",
        },
          h("div", { className: "dsh-settings-group-head" },
            h("h2", {
              className: "dsh-settings-group-title",
              id: "dsh-shell-settings-switch-title",
            }, channelT("settingsSwitchGroup")),
            h("p", { className: "dsh-settings-group-desc" }, channelT("settingsSwitchGroupDesc"))),

          h("div", { className: "dsh-settings-card" },
            h("h3", { className: "dsh-settings-card-title" }, channelT("settingsActionsTitle")),
            h("p", { className: "dsh-settings-help" }, channelT("settingsActionsHelp")),
            h("label", { className: "dsh-settings-check" },
              h("input", {
                type: "checkbox",
                checked: model.report.browser === true,
                onChange: (event) => setReport("browser", event.target.checked),
              }),
              channelT("settingsBrowser")),
            h("label", { className: "dsh-settings-check" },
              h("input", {
                type: "checkbox",
                checked: model.report.clipboard === true,
                onChange: (event) => setReport("clipboard", event.target.checked),
              }),
              channelT("settingsClipboard")),
            h("label", { className: "dsh-settings-check" },
              h("input", {
                type: "checkbox",
                checked: model.report.dialog === true,
                onChange: (event) => setReport("dialog", event.target.checked),
              }),
              channelT("settingsDialog"))),

          h("div", { className: "dsh-settings-card" },
            h("h3", { className: "dsh-settings-card-title" }, channelT("settingsWebhookTitle")),
            h("p", { className: "dsh-settings-help" }, channelT("settingsWebhookHelp")),
            h("label", { className: "dsh-settings-check" },
              h("input", {
                type: "checkbox",
                checked: webhookOn,
                onChange: (event) => setReport("webhook", event.target.checked),
              }),
              channelT("settingsWebhookToggle")),
            h("label", { className: "dsh-settings-field" },
              h("span", { className: "dsh-settings-label" }, channelT("settingsApiUrl")),
              h("input", {
                className: "dsh-settings-input",
                value: model.webhook.url,
                placeholder: "https://example.com/hook",
                disabled: !webhookOn,
                onChange: (event) => setWebhook("url", event.target.value),
              })),
            h("label", { className: "dsh-settings-field" },
              h("span", { className: "dsh-settings-label" }, channelT("settingsTemplate")),
              h("textarea", {
                className: "dsh-settings-input dsh-settings-textarea",
                value: model.webhook.template,
                disabled: !webhookOn,
                onChange: (event) => setWebhook("template", event.target.value),
              })),
            h("details", { className: "dsh-settings-details" },
              h("summary", null, channelT("settingsPlaceholderDetails")),
              h("p", { className: "dsh-settings-help" }, channelT("settingsPlaceholders")),
              h("p", { className: "dsh-settings-help" }, channelT("settingsClientEmpty")),
              h("p", { className: "dsh-settings-warning" }, channelT("settingsSecretWarning"))),
            h("div", { className: "dsh-settings-actions" },
              h("button", {
                type: "button",
                className: "dsh-settings-button",
                style: { color: "inherit" },
                disabled: busy || !loaded || !webhookOn || webhookDirty,
                title: !webhookOn
                  ? channelT("settingsSendTestNeedsWebhook")
                  : (webhookDirty ? channelT("settingsSendTestUnsaved") : undefined),
                onClick: sendTest,
              }, channelT("settingsSendTest")),
              webhookNotice !== "" ? h("p", {
                className: "dsh-settings-status",
                role: "status",
                "data-tone": webhookTone,
              }, webhookNotice) : null)),

          h("div", { className: "dsh-settings-card" },
            h("h3", { className: "dsh-settings-card-title" }, channelT("settingsLanTitle")),
            h("p", { className: "dsh-settings-help" }, channelT("settingsLanHelp")),
            h("h4", { className: "dsh-settings-subtitle" }, channelT("settingsInterfaces")),
            interfaces === null
              ? h("p", { className: "dsh-settings-help" }, channelT("settingsInterfacesLoading"))
              : interfacesError !== ""
                ? h("p", { className: "dsh-settings-error", role: "alert" },
                  channelT("settingsInterfacesError", { error: interfacesError }))
                : interfaces.length === 0
                  ? h("p", { className: "dsh-settings-help" }, channelT("settingsInterfacesEmpty"))
                  : interfaces.map((item) => h("label", {
                    className: "dsh-settings-check",
                    key: item.address,
                  },
                    h("input", {
                      type: "checkbox",
                      checked: (network.addresses || []).includes(item.address),
                      disabled: network.loopbackOnly === true,
                      onChange: (event) => toggleAddress(item.address, event.target.checked),
                    }),
                    `${item.name} · ${item.address}`)),
            h("div", { className: "dsh-settings-actions" },
              h("button", {
                type: "button",
                className: "dsh-settings-button",
                style: { color: "inherit" },
                disabled: network.loopbackOnly === true,
                onClick: refreshInterfaces,
              }, channelT("settingsRefreshInterfaces"))),
            h("label", { className: "dsh-settings-field" },
              h("span", { className: "dsh-settings-label" }, channelT("settingsManualAddresses")),
              h("textarea", {
                className: "dsh-settings-input",
                disabled: network.loopbackOnly === true,
                value: manualAddresses,
                onChange: (event) => {
                  setManualAddresses(event.target.value);
                  setNetwork("addresses", event.target.value.split(/[\s,]+/).filter(Boolean));
                },
              })),
            h("p", { className: "dsh-settings-help" }, channelT("settingsManualHelp")),
            h("label", { className: "dsh-settings-check" },
              h("input", {
                type: "checkbox",
                checked: network.loopbackOnly === true,
                onChange: (event) => setNetwork("loopbackOnly", event.target.checked),
              }),
              channelT("settingsLoopback")),
            h("p", { className: "dsh-settings-help" }, channelT("settingsLoopbackHelp")),
            h("p", { className: "dsh-settings-warning" }, channelT("settingsLanWarning"))),

          h("div", { className: "dsh-settings-footer" },
            h("button", {
              type: "button",
              className: "dsh-settings-button dsh-settings-button-primary",
              style: { color: "inherit" },
              disabled: busy || !loaded,
              onClick: save,
            }, channelT("settingsSaveSwitch")),
            !loaded && switchNotice === "" && loadError === ""
              ? h("p", { className: "dsh-settings-status" }, channelT("settingsLoading"))
              : null,
            switchNotice !== "" ? h("p", {
              className: "dsh-settings-status",
              role: "status",
              "data-tone": switchTone,
            }, switchNotice) : null)),

        h(ChannelSettings),

        h("section", {
          className: "dsh-settings-group",
          "aria-labelledby": "dsh-shell-settings-launcher-title",
        },
          h("div", { className: "dsh-settings-group-head" },
            h("h2", {
              className: "dsh-settings-group-title",
              id: "dsh-shell-settings-launcher-title",
            }, channelT("settingsLauncherGroup")),
            h("p", { className: "dsh-settings-group-desc" }, channelT("settingsLauncherGroupDesc"))),
          h("div", { className: "dsh-settings-card" },
            h("h3", { className: "dsh-settings-card-title" }, channelT("settingsLauncherCard")),
            h("p", { className: "dsh-settings-help" }, channelT("settingsLauncherHelp")),
            h("div", { className: "dsh-settings-actions" },
              h("button", {
                type: "button",
                className: "dsh-settings-button",
                style: { color: "inherit" },
                disabled: busy,
                onClick: createShortcut,
              }, channelT("settingsCreateShortcut")),
              shortcutNotice !== "" ? h("p", {
                className: "dsh-settings-status",
                role: "status",
                "data-tone": shortcutTone,
              }, shortcutNotice) : null))));
    }

    async function readState() {
      const response = await fetch("/dsh-tools/state");
      if (!response.ok) throw new Error(`状态接口 ${response.status}`);
      return response.json();
    }

    async function requestHandoff(target, nonce) {
      const response = await fetch("/dsh-tools/handoff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ target, nonce }),
      });
      if (!response.ok) throw new Error(`切换请求 ${response.status}`);
      return response.json();
    }

    function Panel({ onClose }) {
      const [phase, setPhase] = useState("pick");
      const [pending, setPending] = useState(null);
      const [note, setNote] = useState("");

      const pick = async (target) => {
        setPhase("checking");
        try {
          const state = await readState();
          if (state.current === target) {
            setNote(`当前已经是${SHELL_LABEL[target]}，不需要切换。`);
            setPhase("noop");
            return;
          }
          setPending({ target, nonce: state.nonce });
          setNote(state.known === false
            ? "无法确认是否空闲；若正在跑回合，切换会切断它。"
            : state.busy ? "有回合正在运行，切换会切断它。" : "当前空闲。");
          setPhase(state.busy || state.known === false ? "warn" : "confirm");
        } catch (error) {
          setNote(String(error && error.message ? error.message : error));
          setPhase("error");
        }
      };

      const go = async () => {
        if (!pending) return;
        setPhase("switching");
        try {
          await requestHandoff(pending.target, pending.nonce);
          setNote("正在切换…");
        } catch (error) {
          setNote(String(error && error.message ? error.message : error));
          setPhase("error");
        }
      };

      return h("div", { style: panel, role: "dialog", "aria-label": "切换外壳" },
        h("strong", null, "切换外壳"),
        phase === "pick" && h("div", { style: { display: "flex", flexDirection: "column", gap: 8 } },
          h("button", { style: choice, onClick: () => pick("client") }, "桌面客户端"),
          h("button", { style: choice, onClick: () => pick("web") }, "浏览器 Web")),
        note !== "" && h("div", { style: noteStyle }, note),
        (phase === "warn" || phase === "confirm") && h("button", { style: choice, onClick: go }, "仍然切换"),
        phase === "error" && h("button", { style: choice, onClick: () => setPhase("pick") }, "重试"),
        phase === "switching" && h("div", { style: { fontSize: 12 } }, "请稍候，窗口即将关闭…"),
        h("button", { style: { ...choice, opacity: 0.7 }, onClick: onClose }, "关闭"));
    }

    function Entry() {
      const [open, setOpen] = useState(false);
      return h("div", null,
        h("button", {
          style: trigger,
          "aria-label": "切换外壳",
          title: "切换外壳",
          disabled: false,
          onClick: () => setOpen((value) => !value),
        }, "⇄"),
        open && h(Panel, { onClose: () => setOpen(false) }));
    }

    const name = "dsh-shell-tools";
    const inject = ["slots"];

    function apply(ctx) {
      if (!ctx || !ctx.slots || typeof ctx.slots.register !== "function") return;
      const locale = typeof ctx.get === "function" ? ctx.get("locale") : ctx.locale;
      if (locale && typeof locale.register === "function" && typeof locale.bind === "function") {
        const register = () => {
          const translate = locale.bind(SETTINGS_NS);
          const dispose = locale.register(SETTINGS_NS, { zh: CHANNEL_STRINGS.zh, en: CHANNEL_STRINGS.en });
          hostTranslate = translate;
          return () => {
            if (hostTranslate === translate) hostTranslate = null;
            dispose();
          };
        };
        if (typeof ctx.effect === "function") ctx.effect(register, "dsh-shell-tools: locale");
        else register();
      }
      const mount = () => ctx.slots.register(
        { name: "sidebar.footer.action", id: "dsh-shell-tools", order: 60 },
        () => h(Entry),
      );
      if (typeof ctx.slots.inject === "function") ctx.slots.inject("sidebar.footer.action", mount);
      else mount();

      // The plugins page shows a 配置 control on a bundle row when this entry
      // names that row; the key is <package>#<row id>.
      const mountRow = () => ctx.slots.register(
        { name: "plugins.row.config", key: "dsh-shell-tools#dsh-shell-tools" },
        ({ view }) => (view === "summary" ? channelT("settingsSummary") : h(ConfigForm)),
      );
      if (typeof ctx.slots.inject === "function") ctx.slots.inject("plugins.row.config", mountRow);
      else mountRow();

      const mountChannel = () => ctx.slots.register(
        { name: "shell.overlay", id: "dsh-shell-tools-channel", order: 90 },
        () => h(ChannelOverlay));
      if (typeof ctx.slots.inject === "function") ctx.slots.inject("shell.overlay", mountChannel);
      else mountChannel();
    }

    exports.name = name;
    exports.inject = inject;
    exports.__channelTest = {
      initialChannelValues, channelFieldError, channelLang, channelT, ChannelCard,
      channelAnswerPayload, channelCacheOption, channelAuthorizationOption, channelAnswerBody,
      channelCopyText, channelPollState, channelRefreshRemaining, ChannelOverlay,
      ChannelSettings,
    };
    exports.apply = apply;
    return module.exports;
  },
});
