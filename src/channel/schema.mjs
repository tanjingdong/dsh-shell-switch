const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/
const FIELD_TYPES = new Set(['text', 'secret', 'number', 'select', 'boolean', 'textarea'])
const OUTPUT_KINDS = new Set(['text', 'token', 'link', 'image'])
const MAX_STRING = 8192
const MAX_LABEL = 100
const MAX_IMAGE_DATA_URL = 2_200_000
const UNSAFE_PATTERN_ERROR = 'pattern 不安全'

const fail = (error) => ({ ok: false, error })
const str = (value, max, allowEmpty = true) => {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && value.length === 0)) return null
  return value
}

function isQuantifierAt(pattern, index) {
  const ch = pattern[index]
  if (ch === '*' || ch === '+' || ch === '?') return 1
  if (ch === '{') {
    const match = /^\{\d+(?:,\d*)?\}/.exec(pattern.slice(index))
    if (match) return match[0].length
  }
  return 0
}

// Conservative guard against catastrophic backtracking: reject backreferences,
// lookarounds, and quantified groups whose bodies contain a quantifier or `|`.
function isSafePattern(pattern) {
  if (typeof pattern !== 'string') return false
  const frames = []
  const markFrames = () => {
    for (const frame of frames) frame.hasQuantifierOrAlt = true
  }
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === '\\') {
      const next = pattern[i + 1]
      if (next >= '1' && next <= '9') return false
      if (next === 'k' && pattern[i + 2] === '<') return false
      i++
      continue
    }
    if (ch === '[') {
      i++
      while (i < pattern.length) {
        if (pattern[i] === '\\') { i += 2; continue }
        if (pattern[i] === ']') break
        i++
      }
      continue
    }
    if (ch === '(') {
      if (pattern[i + 1] === '?') {
        if (pattern[i + 2] === ':') {
          i += 2
          frames.push({ hasQuantifierOrAlt: false })
          continue
        }
        if (pattern[i + 2] === '<' && pattern[i + 3] !== '=' && pattern[i + 3] !== '!') {
          const close = pattern.indexOf('>', i + 3)
          if (close === -1) return false
          i = close
          frames.push({ hasQuantifierOrAlt: false })
          continue
        }
        return false
      }
      frames.push({ hasQuantifierOrAlt: false })
      continue
    }
    if (ch === ')') {
      const frame = frames.pop()
      if (frame && frame.hasQuantifierOrAlt && isQuantifierAt(pattern, i + 1) > 0) return false
      continue
    }
    if (ch === '|') {
      if (frames.length > 0) markFrames()
      continue
    }
    if (frames.length > 0) {
      const quantifierLength = isQuantifierAt(pattern, i)
      if (quantifierLength > 0) {
        markFrames()
        i += quantifierLength - 1
      }
    }
  }
  return frames.length === 0
}

export function validateRequestShape(raw, { defaultTimeoutMs = 120000, maxTimeoutMs = 600000 } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('请求必须是 JSON 对象')
  if (raw.type !== 'request') return fail('type 必须是 request')
  if (raw.version !== 1) return fail('不支持的请求版本')
  const allowed = new Set(['type', 'version', 'title', 'description', 'timeoutMs', 'submitLabel', 'cancelLabel', 'fields', 'output'])
  for (const key of Object.keys(raw)) if (!allowed.has(key)) return fail(`未知请求字段：${key}`)
  const title = str(raw.title, 200, false)
  if (title === null) return fail('title 必须是非空字符串')
  const description = raw.description === undefined ? null : str(raw.description, 2000, false)
  if (description === null) return fail('description 必须是非空字符串')
  const timeoutMs = raw.timeoutMs === undefined ? defaultTimeoutMs : raw.timeoutMs
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > maxTimeoutMs) {
    return fail(`timeoutMs 必须是 1000..${maxTimeoutMs} 的整数`)
  }
  const submitLabel = raw.submitLabel === undefined ? undefined : str(raw.submitLabel, 40, false)
  const cancelLabel = raw.cancelLabel === undefined ? undefined : str(raw.cancelLabel, 40, false)
  if (submitLabel === null || cancelLabel === null) return fail('按钮文案必须是非空字符串')
  const rawFields = raw.fields === undefined ? [] : raw.fields
  if (!Array.isArray(rawFields) || rawFields.length > 16) return fail('fields 必须是数组且最多 16 个')
  const names = new Set()
  const fields = []
  for (const item of rawFields) {
    const checked = validateFieldShape(item, names)
    if (!checked.ok) return checked
    fields.push(checked.field)
  }
  const rawOutput = raw.output === undefined ? [] : raw.output
  if (!Array.isArray(rawOutput) || rawOutput.length > 32) return fail('output 必须是数组且最多 32 个')
  const output = []
  for (const item of rawOutput) {
    const checked = validateOutputBlock(item)
    if (!checked.ok) return checked
    if (checked.block) output.push(checked.block)
  }
  const request = { title, description, timeoutMs }
  if (submitLabel !== undefined) request.submitLabel = submitLabel
  if (cancelLabel !== undefined) request.cancelLabel = cancelLabel
  request.fields = fields
  request.output = output
  return { ok: true, request }
}

function validateFieldShape(raw, names) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('字段必须是对象')
  const allowed = new Set(['name', 'type', 'label', 'description', 'placeholder', 'default', 'required', 'min', 'max', 'maxLength', 'pattern', 'options'])
  for (const key of Object.keys(raw)) if (!allowed.has(key)) return fail(`字段含未知属性：${key}`)
  if (typeof raw.name !== 'string' || raw.name.length > 64 || !FIELD_NAME.test(raw.name)) return fail('字段 name 不合法')
  if (names.has(raw.name)) return fail(`字段 name 重复：${raw.name}`)
  names.add(raw.name)
  if (!FIELD_TYPES.has(raw.type)) return fail(`字段 ${raw.name} 类型不支持`)
  const label = str(raw.label, MAX_LABEL, false)
  if (label === null) return fail(`字段 ${raw.name} 的 label 不合法`)
  const description = raw.description === undefined ? '' : str(raw.description, 500)
  const placeholder = raw.placeholder === undefined ? '' : str(raw.placeholder, MAX_LABEL)
  if (description === null || placeholder === null) return fail(`字段 ${raw.name} 的描述不合法`)
  if (raw.required !== undefined && typeof raw.required !== 'boolean') return fail('required 必须是布尔值')
  const field = { name: raw.name, type: raw.type, label, description, placeholder, required: raw.required === true }
  if (raw.type === 'secret' && raw.default !== undefined) return fail('secret 字段不接受 default')
  if (raw.type !== 'number' && (raw.min !== undefined || raw.max !== undefined)) return fail(`字段 ${raw.name} 的 min/max 仅适用于 number`)
  if (!['text', 'textarea'].includes(raw.type) && raw.pattern !== undefined) return fail(`字段 ${raw.name} 的 pattern 仅适用于 text/textarea`)
  if (!['text', 'textarea', 'secret'].includes(raw.type) && raw.maxLength !== undefined) return fail(`字段 ${raw.name} 的 maxLength 仅适用于文本字段`)
  if (raw.type === 'textarea' && raw.pattern !== undefined) return fail(`字段 ${raw.name} 的 pattern 仅适用于 text`)
  if (raw.type === 'select') {
    if (!Array.isArray(raw.options) || raw.options.length === 0 || raw.options.length > 50) return fail(`字段 ${raw.name} 需要 1..50 个选项`)
    const values = new Set()
    const options = []
    for (const option of raw.options) {
      if (!option || typeof option !== 'object' || typeof option.value !== 'string' || option.value === '' || option.value.length > 200) {
        return fail(`字段 ${raw.name} 的选项不合法`)
      }
      if (values.has(option.value)) return fail(`字段 ${raw.name} 的选项重复`)
      values.add(option.value)
      const optionLabel = str(option.label, MAX_LABEL, false)
      if (optionLabel === null) return fail(`字段 ${raw.name} 的选项 label 不合法`)
      const optionDescription = option.description === undefined ? undefined : str(option.description, 300)
      if (optionDescription === null) return fail(`字段 ${raw.name} 的选项描述过长`)
      options.push({ value: option.value, label: optionLabel, ...(optionDescription === undefined ? {} : { description: optionDescription }) })
    }
    field.options = options
  }
  if (raw.maxLength !== undefined) {
    if (!Number.isInteger(raw.maxLength) || raw.maxLength < 1 || raw.maxLength > MAX_STRING) return fail(`字段 ${raw.name} 的 maxLength 不合法`)
    field.maxLength = raw.maxLength
  }
  if (raw.pattern !== undefined) {
    if (typeof raw.pattern !== 'string' || raw.pattern.length > 200) return fail(`字段 ${raw.name} 的 pattern 不合法`)
    try { new RegExp(raw.pattern) } catch { return fail(`字段 ${raw.name} 的 pattern 不是合法正则`) }
    if (!isSafePattern(raw.pattern)) return fail(UNSAFE_PATTERN_ERROR)
    field.pattern = raw.pattern
  }
  if (raw.type === 'number') {
    for (const key of ['min', 'max']) {
      if (raw[key] === undefined) continue
      if (typeof raw[key] !== 'number' || !Number.isFinite(raw[key])) return fail(`字段 ${raw.name} 的 ${key} 不合法`)
      field[key] = raw[key]
    }
    if (field.min !== undefined && field.max !== undefined && field.min > field.max) return fail(`字段 ${raw.name} 的 min 大于 max`)
  }
  if (raw.default !== undefined) {
    const checked = validateValue(field, raw.default)
    if (!checked.ok) return fail(`字段 ${raw.name} 的 default 不合法`)
    field.default = checked.value
  } else if (raw.type === 'boolean') {
    field.default = false
  }
  return { ok: true, field }
}

export function validateValue(field, value) {
  if (field.type === 'text' || field.type === 'textarea' || field.type === 'secret') {
    if (typeof value !== 'string') return fail(`${field.label} 必须是字符串`)
    if (value.length > (field.maxLength ?? MAX_STRING)) return fail(`${field.label} 过长`)
    if (field.required && value.length === 0) return fail(`${field.label} 必填`)
    if (field.pattern !== undefined) {
      if (!isSafePattern(field.pattern)) return fail(UNSAFE_PATTERN_ERROR)
      try { if (!new RegExp(field.pattern).test(value)) return fail(`${field.label} 格式不正确`) } catch { /* 已在 schema 中校验 */ }
    }
    return { ok: true, value }
  }
  if (field.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fail(`${field.label} 必须是数字`)
    if (field.min !== undefined && value < field.min) return fail(`${field.label} 不能小于 ${field.min}`)
    if (field.max !== undefined && value > field.max) return fail(`${field.label} 不能大于 ${field.max}`)
    return { ok: true, value }
  }
  if (field.type === 'select') {
    if (typeof value !== 'string' || !(field.options ?? []).some((option) => option.value === value)) return fail(`${field.label} 不是有效选项`)
    return { ok: true, value }
  }
  if (field.type === 'boolean') {
    if (typeof value !== 'boolean') return fail(`${field.label} 必须是布尔值`)
    return { ok: true, value }
  }
  return fail(`${field.label} 类型不支持`)
}

export function validateValues(request, rawValues) {
  if (!rawValues || typeof rawValues !== 'object' || Array.isArray(rawValues)) return fail('values 必须是对象')
  const known = new Set(request.fields.map((field) => field.name))
  for (const key of Object.keys(rawValues)) if (!known.has(key)) return fail(`未知字段：${key}`)
  const values = {}
  for (const field of request.fields) {
    const has = Object.prototype.hasOwnProperty.call(rawValues, field.name)
    const value = has ? rawValues[field.name] : field.default
    if (value === undefined || value === null) {
      if (field.required) return fail(`${field.label} 必填`)
      if (field.type === 'boolean') values[field.name] = false
      continue
    }
    const checked = validateValue(field, value)
    if (!checked.ok) return checked
    values[field.name] = checked.value
  }
  return { ok: true, values }
}

function validateReuseOption(raw, name) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail(`${name} 选项必须是对象`)
  const allowed = new Set(['ttlMinutes', 'maxUses'])
  for (const key of Object.keys(raw)) if (!allowed.has(key)) return fail(`${name} 选项含未知属性`)
  if (!Number.isInteger(raw.ttlMinutes) || raw.ttlMinutes < 1 || raw.ttlMinutes > 1440) {
    return fail('ttlMinutes 必须是 1..1440 的整数')
  }
  if (!Number.isInteger(raw.maxUses) || raw.maxUses < 1 || raw.maxUses > 200) {
    return fail('maxUses 必须是 1..200 的整数')
  }
  return { ok: true, ttlMinutes: raw.ttlMinutes, maxUses: raw.maxUses }
}

export function validateCacheOption(raw) {
  const checked = validateReuseOption(raw, 'cache')
  return checked.ok
    ? { ok: true, cache: { ttlMinutes: checked.ttlMinutes, maxUses: checked.maxUses } }
    : checked
}

export function validateAuthorizationOption(raw) {
  const checked = validateReuseOption(raw, 'authorize')
  return checked.ok
    ? { ok: true, authorization: { ttlMinutes: checked.ttlMinutes, maxUses: checked.maxUses } }
    : checked
}

export function validateOutputBlock(block) {
  if (!block || typeof block !== 'object' || Array.isArray(block) || typeof block.kind !== 'string') return fail('输出块不合法')
  if (!OUTPUT_KINDS.has(block.kind)) return { ok: true, block: null }
  const label = block.label === undefined ? undefined : str(block.label, MAX_LABEL)
  if (label === null) return fail('输出 label 不合法')
  const withLabel = label === undefined ? {} : { label }
  switch (block.kind) {
    case 'text': {
      const text = str(block.text, 16384, false)
      if (text === null) return fail('text 输出不合法')
      return { ok: true, block: { kind: 'text', text } }
    }
    case 'token': {
      const value = str(block.value, 4096, false)
      if (value === null) return fail('token 输出不合法')
      return { ok: true, block: { kind: 'token', value, hideByDefault: block.hideByDefault === true, ...withLabel } }
    }
    case 'link': {
      const url = str(block.url, 2048, false)
      if (url === null || !/^https?:\/\//i.test(url)) return fail('link 只支持 http/https')
      return { ok: true, block: { kind: 'link', url, ...withLabel } }
    }
    case 'image': {
      const dataUrl = str(block.dataUrl, MAX_IMAGE_DATA_URL, false)
      if (dataUrl === null || !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
        return fail('image 只支持 PNG/JPEG/WebP/GIF data URL')
      }
      const alt = block.alt === undefined ? '' : str(block.alt, 200)
      if (alt === null) return fail('image alt 不合法')
      return { ok: true, block: { kind: 'image', dataUrl, alt, ...withLabel } }
    }
    default:
      return { ok: true, block: null }
  }
}

export function validateProgress(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return fail('进度消息不合法')
  const label = message.label === undefined ? undefined : str(message.label, MAX_LABEL)
  if (label === null) return fail('进度 label 不合法')
  let percent
  if (message.percent !== undefined) {
    if (typeof message.percent !== 'number' || !Number.isFinite(message.percent) || message.percent < 0 || message.percent > 100) {
      return fail('percent 必须是 0..100 的数字')
    }
    percent = message.percent
  }
  if (label === undefined && percent === undefined) return fail('进度至少需要 label 或 percent')
  return { ok: true, progress: { ...(label === undefined ? {} : { label }), ...(percent === undefined ? {} : { percent }) } }
}
