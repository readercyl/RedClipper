#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
EXT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ ! -f "$EXT_DIR/manifest.json" && -f "$EXT_DIR/dist/manifest.json" ]]; then
  EXT_DIR="$EXT_DIR/dist"
fi

PY_HOST="$SCRIPT_DIR/redclipper.py"
if [[ ! -f "$PY_HOST" && -f "$EXT_DIR/../cli/redclipper.py" ]]; then
  PY_HOST="$(cd "$EXT_DIR/.." && pwd)/cli/redclipper.py"
fi

ARGS=(install-host --extension-dir "$EXT_DIR" --install-skill)
if [[ "${1:-}" != "" ]]; then
  ARGS+=(--data-dir "$1")
fi

PY_BIN="${PYTHON:-python3}"
if ! command -v "$PY_BIN" >/dev/null 2>&1; then
  PY_BIN="/usr/bin/python3"
fi

env -u PYTHONPATH "$PY_BIN" "$PY_HOST" "${ARGS[@]}"
echo ""
echo "已完成 RedClipper 本机桥接、CLI、SQLite 数据库与 Agent Skill 注册。"
echo "如果还未导入浏览器：打开 chrome://extensions -> 开启开发者模式 -> 加载已解压的扩展程序 -> 选择：$EXT_DIR"
