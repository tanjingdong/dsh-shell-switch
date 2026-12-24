#!/bin/sh
set -eu
BASE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PLUGIN_ROOT=$(dirname "$BASE")
JS="${DSH_SWITCH_NODE:-}"
if [ -z "$JS" ] && [ -x /opt/deepseek-harness/deepseek-harness ]; then
  JS=/opt/deepseek-harness/deepseek-harness
  export ELECTRON_RUN_AS_NODE=1
fi
if [ -z "$JS" ] && command -v node >/dev/null 2>&1; then
  JS=$(command -v node)
fi
if [ -z "$JS" ]; then
  echo "未找到 Node 运行时" >&2
  exit 1
fi
exec "$JS" "$PLUGIN_ROOT/setup/wizard.mjs" --uninstall "$@"
