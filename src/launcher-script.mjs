import fs from 'node:fs/promises'
import path from 'node:path'

// 单引号包裹的 shell 参数：值中的单引号按 POSIX 规则转义为 '\''。
const shQuote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`

// 判断内联值是否全为 ASCII。
const isAscii = (value) => /^[\x00-\x7F]*$/.test(String(value))

/**
 * 渲染启动器脚本：Linux 生成 sh 脚本，Windows 生成 CRLF 的批处理。
 * 机器相关参数直接内联，便于用户手工修改；行为配置另见 report-config.json。
 * Linux 无参数时默认进入 menu；Windows 仅菜单分支结束后 pause，便于双击查看输出。
 *
 * Windows 非 ASCII 策略：cmd 按控制台代码页（通常为 ANSI）解析批处理文件，
 * 内联的中文路径会被静默读错（如 if/where 自检失败）。因此内联值（pluginDir、
 * jsRuntime、sourceRoot）全为 ASCII 时保持纯 ASCII + CRLF；任一含非 ASCII 字符
 * 时按 UTF-8 写出，并在 `@echo off` 后插入 `chcp 65001 >nul` 切换代码页。
 */
export function renderLauncherScript({ platform, pluginDir, mode, jsRuntime, sourceRoot = '' }) {
  if (platform === 'linux') {
    return `#!/bin/sh
# 由 dsh-shell-tools 安装器生成；机器相关参数可手工修改。
# 行为配置见 ~/.dsh/launcher/report-config.json。
PLUGIN_DIR=${shQuote(pluginDir)}
DSH_MODE=${shQuote(mode)}
JS_RUNTIME=${shQuote(jsRuntime)}
DSH_SOURCE_ROOT=${shQuote(sourceRoot)}
# 运行时自检：含 / 的按可执行文件检查，裸命令（如 node）则查 PATH。
runtime_ok=0
case "$JS_RUNTIME" in
  */*) [ -x "$JS_RUNTIME" ] && runtime_ok=1 ;;
  *) command -v "$JS_RUNTIME" >/dev/null 2>&1 && runtime_ok=1 ;;
esac
if [ "$runtime_ok" -ne 1 ]; then
  echo "运行时不存在：$JS_RUNTIME，请重跑安装器" >&2
  exit 1
fi
if [ ! -f "$PLUGIN_DIR/src/cli.mjs" ]; then
  echo "插件不存在：$PLUGIN_DIR，请重跑安装器" >&2
  exit 1
fi
# 行为配置缺失时按默认；存在但不可读必须提示，否则用户会误以为配置已生效。
CONFIG_FILE="\${DSH_HOME:-$HOME/.dsh}/launcher/report-config.json"
if [ -e "$CONFIG_FILE" ] && [ ! -r "$CONFIG_FILE" ]; then
  echo "警告：无法读取 $CONFIG_FILE，将按默认配置继续" >&2
fi
# 源码模式下通过 DSH_TOOLS_SOURCE 让插件解析源码路径，
# 并传递运行时，避免 web host 回退到裸命令 node。
if [ -n "$DSH_SOURCE_ROOT" ]; then
  export DSH_TOOLS_SOURCE="$DSH_SOURCE_ROOT"
  export DSH_TOOLS_NODE="$JS_RUNTIME"
fi
if [ "$#" -eq 0 ]; then
  set -- menu
fi
if [ "$DSH_MODE" = "deb" ] || [ "$DSH_MODE" = "app" ]; then
  ELECTRON_RUN_AS_NODE=1 exec "$JS_RUNTIME" "$PLUGIN_DIR/src/cli.mjs" "$@"
fi
exec "$JS_RUNTIME" "$PLUGIN_DIR/src/cli.mjs" "$@"
`
  }
  // 批处理保持 CRLF，错误信息用英文以便 cmd 正常显示；非 ASCII 时切换 UTF-8 代码页。
  const needsUtf8 = !isAscii(pluginDir) || !isAscii(jsRuntime) || !isAscii(sourceRoot)
  // where 只按 PATH 查文件名；盘符/UNC 绝对路径会被它当成 path:pattern。
  // 绝对路径直接检查文件是否存在，裸命令（如 node）才用 where 查 PATH。
  const runtimeIsAbsolute = path.win32.isAbsolute(String(jsRuntime))
  const lines = [
    '@echo off',
    ...(needsUtf8 ? ['chcp 65001 >nul'] : []),
    'setlocal',
    `set "PLUGIN_DIR=${pluginDir}"`,
    `set "DSH_MODE=${mode}"`,
    `set "JS_RUNTIME=${jsRuntime}"`,
    `set "DSH_SOURCE_ROOT=${sourceRoot}"`,
    ...(runtimeIsAbsolute
      ? ['if not exist "%JS_RUNTIME%" (']
      : ['where "%JS_RUNTIME%" >nul 2>nul', 'if errorlevel 1 (']),
    '  echo Runtime not found: %JS_RUNTIME%',
    '  echo Re-run the installer to regenerate this launcher.',
    '  pause',
    '  exit /b 1',
    ')',
    'if not exist "%PLUGIN_DIR%\\src\\cli.mjs" (',
    '  echo Plugin not found: %PLUGIN_DIR%',
    '  echo Re-run the installer to regenerate this launcher.',
    '  pause',
    '  exit /b 1',
    ')',
    'if not "%DSH_SOURCE_ROOT%"=="" set "DSH_TOOLS_SOURCE=%DSH_SOURCE_ROOT%"',
    'if not "%DSH_SOURCE_ROOT%"=="" set "DSH_TOOLS_NODE=%JS_RUNTIME%"',
    'set "ELECTRON_RUN_AS_NODE=1"',
    'if "%~1"=="" (',
    '  "%JS_RUNTIME%" "%PLUGIN_DIR%\\src\\cli.mjs" menu',
    '  pause',
    ') else (',
    '  "%JS_RUNTIME%" "%PLUGIN_DIR%\\src\\cli.mjs" %*',
    ')',
    'exit /b %ERRORLEVEL%',
    '',
  ]
  return lines.join('\r\n')
}

/**
 * 写入启动器脚本：自动创建父目录；Linux 置 0755 可执行位，Windows 仅写文件。
 * fsImpl 可注入，便于测试替换文件系统实现。
 */
export async function writeLauncherScript({ file, content, platform, fsImpl = fs }) {
  await fsImpl.mkdir(path.dirname(file), { recursive: true })
  await fsImpl.writeFile(file, content, 'utf8')
  if (platform !== 'win32') await fsImpl.chmod(file, 0o755)
  return file
}
