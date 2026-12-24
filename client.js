window.__ModuleLoader__.load({
  id: "dsh-shell-switch",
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
    // Everything on the settings page inherits the host colors: dsh ships a
    // light and a dark theme, so a fixed color is invisible in the other one.
    const pageStyle = {
      color: "inherit", display: "flex", flexDirection: "column", font: "inherit",
      gap: 12, maxWidth: 560, padding: "4px 0",
    };
    const sectionStyle = {
      borderTop: "1px solid color-mix(in srgb, currentColor 20%, transparent)",
      display: "flex", flexDirection: "column", gap: 8, paddingTop: 12,
    };
    const sectionTitleStyle = { fontSize: 13, fontWeight: 600, margin: 0 };
    const checkStyle = { alignItems: "center", display: "flex", fontSize: 13, gap: 8, margin: 0 };
    const fieldStyle = { display: "flex", flexDirection: "column", fontSize: 13, gap: 4 };
    const controlStyle = {
      background: "transparent", borderRadius: 6, boxSizing: "border-box",
      border: "1px solid color-mix(in srgb, currentColor 35%, transparent)",
      color: "inherit", font: "inherit", fontSize: 13, padding: "6px 8px", width: "100%",
    };
    const helpStyle = { fontSize: 12, lineHeight: 1.6, margin: 0, opacity: 0.72 };
    const actionsStyle = { display: "flex", gap: 8, marginTop: 4 };
    // Page-level buttons sit on the host's own surface, so they take the host
    // text color instead of the dark panel's ink.
    const pageButton = { ...trigger, fontSize: 13, padding: "6px 14px" };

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
        settingsSaveError: "保存失败，请重试",
        copySuccess: "已复制",
        copyFailed: "复制失败",
        cacheEnable: "允许复用本次输入（包含敏感字段）：相同来源、字段结构和请求说明的匹配请求将在有效期内直接复用，不再询问",
        cacheTtlLabel: "复用时限（分钟，1–1440）",
        cacheMaxUsesLabel: "最大复用次数（1–200）",
        cacheTtlInvalid: "复用时限必须是 1–1440 的整数",
        cacheMaxUsesInvalid: "最大复用次数必须是 1–200 的整数",
        settingsCache: "缓存答复",
        settingsCacheEmpty: "暂无缓存",
        settingsCacheRefresh: "刷新",
        settingsCacheDelete: "删除",
        settingsCacheLoading: "正在读取缓存…",
        settingsCacheLoadError: "读取缓存失败（{status}）",
        settingsCacheDeleteFailed: "删除失败（{status}）",
        settingsCacheGone: "缓存已失效",
        settingsCacheMeta: "授权于 {createdAt} · 有效至 {expiresAt} · 有效期 {ttlMinutes} 分钟 · 剩余 {remaining}/{max} 次",
        resultCached: "缓存命中",
        settingsTitle: "安全交互通道",
        settingsWhitelistToggle: "仅允许白名单中的进程发起请求",
        settingsWhitelistHelp: "白名单按可执行文件与可选的参数/脚本匹配文本判断；关闭后允许本机进程。被拒绝的请求不会弹窗，只记录在最近请求中。",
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
        settingsAuditLimits: "审计保留条数 / 天数",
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
        settingsSaveError: "Save failed. Please try again.",
        copySuccess: "Copied",
        copyFailed: "Copy failed",
        cacheEnable: "Reuse this input (including sensitive fields): matching requests with the same source, field structure, and description will reuse it until it expires, without asking again",
        cacheTtlLabel: "Reuse window (minutes, 1–1440)",
        cacheMaxUsesLabel: "Max reuses (1–200)",
        cacheTtlInvalid: "Reuse window must be an integer from 1 to 1440",
        cacheMaxUsesInvalid: "Max reuses must be an integer from 1 to 200",
        settingsCache: "Cached answers",
        settingsCacheEmpty: "No cached answers",
        settingsCacheRefresh: "Refresh",
        settingsCacheDelete: "Delete",
        settingsCacheLoading: "Loading cached answers…",
        settingsCacheLoadError: "Failed to load cached answers ({status})",
        settingsCacheDeleteFailed: "Delete failed ({status})",
        settingsCacheGone: "This cached answer is no longer valid",
        settingsCacheMeta: "Authorized {createdAt} · Expires {expiresAt} · TTL {ttlMinutes} min · {remaining}/{max} uses left",
        resultCached: "Cache hit",
        settingsTitle: "Secure interaction channel",
        settingsWhitelistToggle: "Only allow requests from whitelisted processes",
        settingsWhitelistHelp: "Whitelist matches the executable path and optional argument/script text; turning this off allows local processes. Blocked requests do not show a card and are only recorded in Recent requests.",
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
        settingsAuditLimits: "Audit retention entries / days",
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
      },
    };

    function channelLang() {
      if (typeof navigator === "undefined" || !navigator) return "zh";
      const language = typeof navigator.language === "string" ? navigator.language.toLowerCase() : "";
      return language.startsWith("zh") ? "zh" : "en";
    }

    function channelT(key, values) {
      const table = CHANNEL_STRINGS[channelLang()] || CHANNEL_STRINGS.zh;
      const template = table[key] !== undefined ? table[key] : CHANNEL_STRINGS.zh[key];
      if (template === undefined) return key;
      if (!values) return template;
      return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) => (
        Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
      ));
    }

    async function channelApi(path, init) {
      const response = await fetch(`/dsh-switch/channel${path}`, {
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

    function channelCacheOption(cacheEnabled, ttlValue, maxUsesValue) {
      if (!cacheEnabled) return { error: "", cache: null };
      const ttlMinutes = Number(ttlValue);
      if (!Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 1440) {
        return { error: channelT("cacheTtlInvalid"), cache: null };
      }
      const maxUses = Number(maxUsesValue);
      if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 200) {
        return { error: channelT("cacheMaxUsesInvalid"), cache: null };
      }
      return { error: "", cache: { ttlMinutes, maxUses } };
    }

    function channelAnswerBody(id, fields, values, cache) {
      const body = { id, values: channelAnswerPayload(fields, values) };
      if (cache) body.cache = cache;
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
      const response = await fetch("/dsh-switch/channel/state", { method: "GET", headers });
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

    function ChannelCard({ request, onDismiss }) {
      const [values, setValues] = useState(initialChannelValues(request));
      const [errors, setErrors] = useState({});
      const [busy, setBusy] = useState(false);
      const [revealed, setRevealed] = useState({});
      const [copyFeedback, setCopyFeedback] = useState({});
      const [cacheEnabled, setCacheEnabled] = useState(false);
      const [cacheTtl, setCacheTtl] = useState("15");
      const [cacheMaxUses, setCacheMaxUses] = useState("50");
      const caller = request.caller || {};
      const finished = request.status !== "queued";
      const fields = request.fields || [];
      const cacheEligible = fields.length > 0 && caller.verified === true;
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
        const nextErrors = {};
        for (const field of fields) {
          const message = channelFieldError(field, values[field.name]);
          if (message) nextErrors[field.name] = message;
        }
        const cacheOption = cacheEligible && cacheEnabled
          ? channelCacheOption(true, cacheTtl, cacheMaxUses)
          : { error: "", cache: null };
        if (cacheOption.error) nextErrors._cache = cacheOption.error;
        if (Object.keys(nextErrors).length > 0) { setErrors(nextErrors); return; }
        setBusy(true);
        setErrors({});
        try {
          const body = channelAnswerBody(request.id, fields, values, cacheOption.cache);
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
        cacheEligible ? h("div", { className: "dsh-channel-field" },
          h("label", { style: { display: "flex", alignItems: "center", gap: 8 } },
            h("input", {
              type: "checkbox",
              checked: cacheEnabled,
              onChange: (event) => setCacheEnabled(event.target.checked),
            }),
            channelT("cacheEnable")),
          cacheEnabled ? h("div", { style: { display: "flex", gap: 8, flexWrap: "wrap" } },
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
          errors._cache ? h("div", { className: "dsh-channel-error", role: "alert" }, errors._cache) : null) : null,
        errors._form ? h("div", { className: "dsh-channel-error", role: "alert" }, errors._form) : null,
        h("div", { className: "dsh-channel-actions" },
          h("button", { type: "button", className: "dsh-channel-button", disabled: busy, onClick: () => void cancel() }, request.cancelLabel || channelT("cancel")),
          fields.length > 0
            ? h("button", { type: "submit", className: "dsh-channel-button dsh-channel-button-primary", disabled: busy }, busy ? channelT("submitting") : (request.submitLabel || channelT("submit")))
            : h("button", { type: "button", className: "dsh-channel-button dsh-channel-button-primary", disabled: busy, autoFocus: true, onClick: () => void submit() }, busy ? channelT("submitting") : (request.submitLabel || channelT("close")))));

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

    function ChannelSettings() {
      const [model, setModel] = useState(channelConfigCache || defaultChannelConfig());
      const [loaded, setLoaded] = useState(channelConfigCache !== null);
      const [recent, setRecent] = useState(channelRecentCache);
      const [notice, setNotice] = useState("");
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

      if (!channelConfigCache && !channelConfigLoading) {
        channelConfigLoading = true;
        fetch("/dsh-switch/channel/config")
          .then((response) => (response.ok
            ? response.json()
            : Promise.reject(new Error(channelT("settingsConfigLoadError", { status: response.status })))))
          .then((body) => {
            const next = body && body.config ? body.config : defaultChannelConfig();
            channelConfigCache = next;
            setModel(next);
            setLoaded(true);
          })
          .catch(() => setNotice(channelT("settingsConfigLoadFailed")))
          .finally(() => { channelConfigLoading = false; });
      }
      if (channelRecentCache === null && !channelRecentLoading) {
        channelRecentLoading = true;
        fetch("/dsh-switch/channel/recent")
          .then((response) => (response.ok
            ? response.json()
            : Promise.reject(new Error(channelT("settingsRecentLoadError", { status: response.status })))))
          .then((body) => {
            channelRecentCache = (body && body.recent) || [];
            setRecent(channelRecentCache);
          })
          .catch(() => {
            channelRecentCache = [];
            setRecent(channelRecentCache);
          })
          .finally(() => { channelRecentLoading = false; });
      }

      const updateWhitelist = (patch) => setModel((current) => ({
        ...current,
        whitelist: { ...(current.whitelist || {}), ...patch },
      }));
      const updateEntries = (updater) => setModel((current) => {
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
        setBusy(true);
        try {
          const result = await postJson("/dsh-switch/channel/config", model);
          if (!result.ok) {
            setNotice(channelT("settingsSaveFailed", { status: result.status }));
          } else {
            channelConfigCache = result.body.config || model;
            setModel(channelConfigCache);
            setNotice(channelT("settingsSaved"));
          }
        } catch {
          setNotice(channelT("settingsSaveError"));
        } finally {
          setBusy(false);
        }
      };
      const entries = (model.whitelist && model.whitelist.entries) || [];
      return h("div", { style: sectionStyle },
        h("p", { style: sectionTitleStyle }, channelT("settingsTitle")),
        h("label", { style: checkStyle },
          h("input", {
            type: "checkbox",
            checked: model.whitelist && model.whitelist.enabled !== false,
            onChange: (event) => updateWhitelist({ enabled: event.target.checked }),
          }),
          channelT("settingsWhitelistToggle")),
        h("p", { style: helpStyle }, channelT("settingsWhitelistHelp")),
        entries.map((entry, index) => h("div", { style: sectionStyle, key: entry.id || index },
          h("label", { style: fieldStyle }, channelT("settingsName"),
            h("input", { style: controlStyle, value: entry.name, onChange: (event) => updateEntry(index, { name: event.target.value }) })),
          h("label", { style: fieldStyle }, channelT("settingsExe"),
            h("input", { style: controlStyle, value: entry.exe, onChange: (event) => updateEntry(index, { exe: event.target.value }) })),
          h("label", { style: fieldStyle }, channelT("settingsArgs"),
            h("input", { style: controlStyle, value: entry.argsContains, onChange: (event) => updateEntry(index, { argsContains: event.target.value }) })),
          h("label", { style: fieldStyle }, channelT("settingsNote"),
            h("input", { style: controlStyle, value: entry.note || "", onChange: (event) => updateEntry(index, { note: event.target.value }) })),
          h("label", { style: checkStyle },
            h("input", { type: "checkbox", checked: entry.enabled !== false, onChange: (event) => updateEntry(index, { enabled: event.target.checked }) }),
            channelT("settingsEnabled")),
          h("div", { style: actionsStyle },
            h("button", { style: pageButton, onClick: () => removeEntry(index) }, channelT("settingsRemove"))))),
        h("div", { style: actionsStyle },
          h("button", { style: pageButton, onClick: () => addEntry() }, channelT("settingsAddEntry"))),
        h("p", { style: sectionTitleStyle }, channelT("settingsBehavior")),
        h("label", { style: fieldStyle }, channelT("settingsDefaultTimeout"),
          h("input", {
            type: "number", style: controlStyle, value: model.defaultTimeoutMs,
            onChange: (event) => setModel({ ...model, defaultTimeoutMs: Number(event.target.value) }),
          })),
        h("label", { style: fieldStyle }, channelT("settingsMaxPending"),
          h("input", {
            type: "number", style: controlStyle, value: model.maxPending,
            onChange: (event) => setModel({ ...model, maxPending: Number(event.target.value) }),
          })),
        h("label", { style: checkStyle },
          h("input", {
            type: "checkbox", checked: model.autoOpen !== false,
            onChange: (event) => setModel({ ...model, autoOpen: event.target.checked }),
          }),
          channelT("settingsAutoOpen")),
        h("label", { style: checkStyle },
          h("input", {
            type: "checkbox",
            checked: !model.audit || model.audit.enabled !== false,
            onChange: (event) => setModel({ ...model, audit: { ...(model.audit || {}), enabled: event.target.checked } }),
          }),
          channelT("settingsAuditEnabled")),
        h("label", { style: fieldStyle }, channelT("settingsAuditLimits"),
          h("div", { style: { display: "flex", gap: 8 } },
            h("input", {
              type: "number", style: controlStyle, value: model.audit && model.audit.maxEntries,
              onChange: (event) => setModel({ ...model, audit: { ...(model.audit || {}), maxEntries: Number(event.target.value) } }),
            }),
            h("input", {
              type: "number", style: controlStyle, value: model.audit && model.audit.retentionDays,
              onChange: (event) => setModel({ ...model, audit: { ...(model.audit || {}), retentionDays: Number(event.target.value) } }),
            }))),
        h("p", { style: sectionTitleStyle }, channelT("settingsRecent")),
        (recent || []).length === 0
          ? h("p", { style: helpStyle }, channelT("settingsRecentEmpty"))
          : (recent || []).map((item) => h("div", { key: `${item.at}-${item.id}`, style: { ...sectionStyle, paddingTop: 8 } },
            h("p", { style: helpStyle }, `${item.at || ""} · ${item.title || ""} · ${item.outcome === "cached" ? channelT("resultCached") : (item.outcome || "")}${item.blocked ? channelT("settingsBlockedSuffix") : ""}${(item.fieldNames || []).length ? channelT("settingsFieldsSuffix", { fields: item.fieldNames.join(", ") }) : ""}`),
            h("p", { style: helpStyle }, channelT("settingsCallerLine", {
              user: (item.caller && item.caller.user) || channelT("unknownUser"),
              exe: (item.caller && item.caller.exe) || "",
              commandLine: (item.caller && item.caller.commandLine) || "",
            })),
            item.caller && item.caller.exe
              ? h("button", { style: pageButton, onClick: () => trustCaller(item) }, channelT("settingsJoinWhitelist"))
              : null)),
        h("p", { style: sectionTitleStyle }, channelT("settingsCache")),
        h("div", { style: actionsStyle },
          h("button", { style: pageButton, onClick: () => void loadCache() }, channelT("settingsCacheRefresh"))),
        !cacheLoaded ? h("p", { style: helpStyle }, channelT("settingsCacheLoading")) : null,
        cacheNotice !== "" ? h("p", { style: helpStyle, role: "alert" }, cacheNotice) : null,
        cacheLoaded && cacheEntries.length === 0 && cacheNotice === ""
          ? h("p", { style: helpStyle }, channelT("settingsCacheEmpty"))
          : cacheLoaded ? cacheEntries.map((entry) => {
            const sourceLine = channelT("settingsCallerLine", {
              user: (entry.source && entry.source.user) || channelT("unknownUser"),
              exe: (entry.source && entry.source.exe) || "",
              commandLine: (entry.source && entry.source.commandLine) || "",
            });
            return h("div", { key: entry.id, style: { ...sectionStyle, paddingTop: 8 } },
              h("p", { style: { ...helpStyle, whiteSpace: "pre-wrap" } }, entry.description || ""),
              h("p", {
                style: { ...helpStyle, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
                title: sourceLine,
              }, sourceLine),
              h("p", { style: helpStyle }, channelT("settingsFieldsSuffix", {
                fields: channelCacheFieldsText(entry.fields),
              })),
              h("p", { style: helpStyle }, channelT("settingsCacheMeta", {
                createdAt: entry.createdAt || "",
                expiresAt: entry.expiresAt || "",
                ttlMinutes: entry.ttlMinutes ?? 0,
                remaining: entry.remainingUses ?? 0,
                max: entry.maxUses ?? 0,
              })),
              h("div", { style: actionsStyle },
                h("button", {
                  style: pageButton,
                  disabled: cacheBusy === entry.id,
                  onClick: () => void removeCacheEntryFromList(entry.id),
                }, channelT("settingsCacheDelete"))));
          }) : null,
        h("p", { style: sectionTitleStyle }, channelT("settingsUsage")),
        h("p", { style: helpStyle }, channelT("settingsUsageCli")),
        h("p", { style: helpStyle }, channelT("settingsEndpoint")),
        h("p", { style: helpStyle }, channelT("settingsRemote")),
        h("div", { style: actionsStyle },
          h("button", { style: pageButton, disabled: busy || !loaded, onClick: save }, channelT("settingsSave")),
          !loaded && notice === "" ? h("span", { style: helpStyle }, channelT("settingsLoading")) : null,
          notice !== "" ? h("span", { style: { ...helpStyle, fontWeight: 600 } }, notice) : null));
    }

    function ConfigForm() {
      const [model, setModel] = useState(configCache || DEFAULT_CONFIG);
      const [notice, setNotice] = useState("");
      const [busy, setBusy] = useState(false);
      // Nothing may be saved before the real file has been read: the form
      // starts from the defaults, and saving those would overwrite the file.
      const [loaded, setLoaded] = useState(configCache !== null);
      const [interfaces, setInterfaces] = useState(interfacesCache);
      const [health, setHealth] = useState(healthCache);

      if (healthCache === undefined && !healthLoading) {
        healthLoading = true;
        fetch("/dsh-switch/health")
          .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`健康检查失败（${response.status}）`))))
          .then((body) => { healthCache = body.health ?? null; setHealth(healthCache); })
          .catch(() => { healthCache = null; setHealth(null); })
          .finally(() => { healthLoading = false; });
      }

      if (interfacesCache === null && !interfacesLoading) {
        interfacesLoading = true;
        fetch("/dsh-switch/interfaces")
          .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`网卡读取失败（${response.status}）`))))
          .then((body) => { interfacesCache = body.interfaces || []; setInterfaces(interfacesCache); })
          .catch(() => { interfacesCache = []; setInterfaces([]); })
          .finally(() => { interfacesLoading = false; });
      }

      if (!configCache && !configLoading) {
        configLoading = true;
        fetch("/dsh-switch/report-config")
          .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`读取配置失败（${response.status}）`))))
          .then((next) => { configCache = next; setModel(next); setLoaded(true); })
          .catch((error) => setNotice(
            `${error && error.message ? error.message : error}：下面显示的是默认值、未载入，保存已禁用，避免覆盖现有配置。`,
          ))
          .finally(() => { configLoading = false; });
      }

      const setReport = (key, value) => setModel((current) => ({
        ...current, report: { ...current.report, [key]: value },
      }));
      const setWebhook = (key, value) => setModel((current) => ({
        ...current, webhook: { ...current.webhook, [key]: value },
      }));
      const setNetwork = (key, value) => setModel((current) => ({
        ...current, network: { ...(current.network || DEFAULT_CONFIG.network), [key]: value },
      }));
      const network = model.network || DEFAULT_CONFIG.network;
      const toggleAddress = (address, checked) => setNetwork(
        "addresses",
        checked
          ? [...new Set([...(network.addresses || []), address])]
          : (network.addresses || []).filter((item) => item !== address),
      );
      const refreshInterfaces = () => {
        interfacesCache = null;
        interfacesLoading = false;
        setInterfaces(null);
      };

      const save = async () => {
        setBusy(true);
        try {
          const result = await postJson("/dsh-switch/report-config", model);
          if (!result.ok) {
            setNotice((result.body.errors || [`保存失败（${result.status}）`]).join("；"));
          } else {
            configCache = result.body;
            setModel(result.body);
            setNotice("已保存");
          }
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error));
        } finally {
          setBusy(false);
        }
      };

      const sendTest = async () => {
        setBusy(true);
        try {
          const result = await postJson("/dsh-switch/report-test", {});
          setNotice(result.ok
            ? `测试已发送（HTTP ${result.body.status}）`
            : `测试失败：${result.body.error || result.status}`);
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error));
        } finally {
          setBusy(false);
        }
      };

      const createShortcut = async () => {
        setBusy(true);
        try {
          const result = await postJson("/dsh-switch/shortcut", {});
          setNotice(result.ok
            ? `快捷方式已创建：${result.body.path}`
            : `创建失败：${result.body.error || result.status}`);
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error));
        } finally {
          setBusy(false);
        }
      };

      return h("div", { style: pageStyle },
        health && health.warning && h("div", { style: { ...sectionStyle, borderTop: "none", paddingTop: 0 } },
          h("p", { style: sectionTitleStyle }, "需要先建立 profile 联接"),
          h("p", { style: helpStyle }, health.warning),
          h("pre", {
            style: {
              ...controlStyle, margin: 0, overflowX: "auto", whiteSpace: "pre-wrap", wordBreak: "break-all",
            },
          }, health.command),
          h("p", { style: helpStyle }, "选中上面的命令复制到 PowerShell 里执行；联接建立后这一条会消失。")),
        h("div", { style: sectionStyle },
          h("p", { style: sectionTitleStyle }, "切换成功后的上报"),
          h("p", { style: helpStyle }, "每个通道独立执行；某个通道失败只写日志，不影响切换本身。"),
          h("label", { style: checkStyle },
            h("input", { type: "checkbox", checked: model.report.browser === true, onChange: (e) => setReport("browser", e.target.checked) }),
            "打开本地浏览器（带 token 的地址）"),
          h("label", { style: checkStyle },
            h("input", { type: "checkbox", checked: model.report.clipboard === true, onChange: (e) => setReport("clipboard", e.target.checked) }),
            "复制到剪贴板（带 token 的地址）"),
          h("label", { style: checkStyle },
            h("input", { type: "checkbox", checked: model.report.dialog === true, onChange: (e) => setReport("dialog", e.target.checked) }),
            "弹窗（显示地址，关闭后消失）"),
          h("label", { style: checkStyle },
            h("input", { type: "checkbox", checked: model.report.webhook === true, onChange: (e) => setReport("webhook", e.target.checked) }),
            "发送到网络（POST 一份 JSON，5 秒超时、不重试）")),

        h("div", { style: sectionStyle },
          h("p", { style: sectionTitleStyle }, "网络接口"),
          h("label", { style: fieldStyle }, "API 地址",
            h("input", {
              style: { ...controlStyle, opacity: model.report.webhook === true ? 1 : 0.5 },
              value: model.webhook.url, placeholder: "https://example.com/hook",
              onChange: (e) => setWebhook("url", e.target.value),
            })),
          h("label", { style: fieldStyle }, "JSON 模板",
            h("textarea", {
              style: { ...controlStyle, minHeight: 92, opacity: model.report.webhook === true ? 1 : 0.5 },
              value: model.webhook.template,
              onChange: (e) => setWebhook("template", e.target.value),
            })),
          h("p", { style: helpStyle }, "占位符：{url} 带 token 的完整地址 · {token} 仅 token · {port} 端口 · {target} web 或 client · {time} ISO 时间 · {IP_addresses} 监听的网卡地址（多个用英文逗号分隔；仅回环为 127.0.0.1，桌面客户端为空）。未知的 {…} 原样保留，替换后必须仍是合法 JSON。"),
          h("p", { style: helpStyle }, "切到桌面客户端时没有浏览器地址，{url} 与 {token} 是空串；只想要通知就不必在模板里写它们。"),
          h("p", { style: helpStyle }, "{url} 与 {token} 等同于本次登录凭证，网络通道会把它交给该地址——只填你信任的接口。「发送测试」用示例地址真实发送一次。")),

        h("div", { style: sectionStyle },
          h("p", { style: sectionTitleStyle }, "网络发布"),
          h("p", { style: helpStyle }, "未选择任何网卡时不会启动 relay：只有本机 127.0.0.1 能访问。"),
          h("p", { style: sectionTitleStyle }, "本机网卡"),
          (interfaces || []).map((item) => h("label", { style: checkStyle, key: item.address },
            h("input", {
              type: "checkbox",
              checked: (network.addresses || []).includes(item.address),
              disabled: network.loopbackOnly === true,
              onChange: (e) => toggleAddress(item.address, e.target.checked),
            }),
            `${item.name} · ${item.address}`)),
          interfaces !== null && (interfaces || []).length === 0
            && h("p", { style: helpStyle }, "没有检测到可用的 IPv4 网卡。"),
          h("div", { style: actionsStyle },
            h("button", { style: pageButton, disabled: network.loopbackOnly === true, onClick: refreshInterfaces }, "重新检测网卡")),
          h("label", { style: fieldStyle }, "手动添加地址（每行一个）",
            h("textarea", {
              style: { ...controlStyle, minHeight: 56, opacity: network.loopbackOnly ? 0.5 : 1 },
              value: (network.addresses || []).join("\n"),
              disabled: network.loopbackOnly,
              onChange: (e) => setNetwork("addresses", e.target.value.split(/[\s,]+/).filter(Boolean)),
            })),
          h("p", { style: helpStyle }, "手动填写用于此刻没连上的网卡（例如 VPN）；连不上时只损失那一个入口。"),
          h("label", { style: checkStyle },
            h("input", { type: "checkbox", checked: network.loopbackOnly === true, onChange: (e) => setNetwork("loopbackOnly", e.target.checked) }),
            "只绑定回环（不启动 relay）"),
          h("p", { style: helpStyle }, "勾上后完全不发布到局域网。DSH 不允许监听 0.0.0.0，这里也不接受。")),

        h("div", { style: sectionStyle },
          h("p", { style: sectionTitleStyle }, "启动器快捷方式"),
          h("p", { style: helpStyle }, "在桌面创建一个指向启动器的快捷方式；双击它等于运行 dsh-switch（无参数菜单），以后不必再开终端敲命令。"),
          h("div", { style: actionsStyle },
            h("button", { style: pageButton, disabled: busy, onClick: createShortcut }, "创建桌面快捷方式"))),

        h(ChannelSettings),

        h("div", { style: actionsStyle },
          h("button", { style: pageButton, disabled: busy || !loaded, onClick: save }, "保存"),
          h("button", { style: pageButton, disabled: busy, onClick: sendTest }, "发送测试")),
        !loaded && notice === "" && h("p", { style: helpStyle }, "正在读取配置…"),
        notice !== "" && h("p", { style: { ...helpStyle, fontWeight: 600 } }, notice));
    }

    async function readState() {
      const response = await fetch("/dsh-switch/state");
      if (!response.ok) throw new Error(`状态接口 ${response.status}`);
      return response.json();
    }

    async function requestHandoff(target, nonce) {
      const response = await fetch("/dsh-switch/handoff", {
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

    const name = "dsh-shell-switch";
    const inject = ["slots"];

    function apply(ctx) {
      if (!ctx || !ctx.slots || typeof ctx.slots.register !== "function") return;
      const mount = () => ctx.slots.register(
        { name: "sidebar.footer.action", id: "dsh-shell-switch", order: 60 },
        () => h(Entry),
      );
      if (typeof ctx.slots.inject === "function") ctx.slots.inject("sidebar.footer.action", mount);
      else mount();

      // The plugins page shows a 配置 control on a bundle row when this entry
      // names that row; the key is <package>#<row id>.
      const mountRow = () => ctx.slots.register(
        { name: "plugins.row.config", key: "dsh-shell-switch#dsh-shell-switch" },
        ({ view }) => (view === "summary" ? "外壳切换" : h(ConfigForm)),
      );
      if (typeof ctx.slots.inject === "function") ctx.slots.inject("plugins.row.config", mountRow);
      else mountRow();

      const mountChannel = () => ctx.slots.register(
        { name: "shell.overlay", id: "dsh-shell-switch-channel", order: 90 },
        () => h(ChannelOverlay));
      if (typeof ctx.slots.inject === "function") ctx.slots.inject("shell.overlay", mountChannel);
      else mountChannel();
    }

    exports.name = name;
    exports.inject = inject;
    exports.__channelTest = {
      initialChannelValues, channelFieldError, channelLang, channelT, ChannelCard,
      channelAnswerPayload, channelCacheOption, channelAnswerBody,
      channelCopyText, channelPollState, channelRefreshRemaining, ChannelOverlay,
      ChannelSettings,
    };
    exports.apply = apply;
    return module.exports;
  },
});
