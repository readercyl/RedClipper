#!/usr/bin/env bash
set -euo pipefail

REPO="${REDCLIPPER_GITHUB_REPO:-readercyl/RedClipper}"
INSTALL_DIR="${REDCLIPPER_INSTALL_DIR:-$HOME/.local/share/RedClipper/extension}"
DATA_DIR="${REDCLIPPER_DATA_DIR:-}"
TAG="${REDCLIPPER_TAG:-}"
EXTENSION_ONLY=0

for arg in "$@"; do
  case "$arg" in
    --extension-only)
      EXTENSION_ONLY=1
      ;;
    --help|-h)
      echo "用法：install-from-release.sh [--extension-only] [data_dir]"
      exit 0
      ;;
    *)
      if [[ -z "$DATA_DIR" ]]; then
        DATA_DIR="$arg"
      fi
      ;;
  esac
done

if ! command -v curl >/dev/null 2>&1; then
  echo "错误：需要 curl" >&2
  exit 1
fi
if ! command -v unzip >/dev/null 2>&1; then
  echo "错误：需要 unzip" >&2
  exit 1
fi

PY_BIN="${PYTHON:-python3}"
if ! command -v "$PY_BIN" >/dev/null 2>&1; then
  PY_BIN="/usr/bin/python3"
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

if [[ -z "$TAG" ]]; then
  RELEASE_JSON="$TMP_DIR/release.json"
  if curl -fsSL -H "Accept: application/vnd.github+json" "https://api.github.com/repos/$REPO/releases/latest" -o "$RELEASE_JSON" 2>/dev/null; then
    TAG="$("$PY_BIN" -c 'import json,sys; print(json.load(open(sys.argv[1]))["tag_name"])' "$RELEASE_JSON")"
  else
    EFF_URL="$(curl -fsSIL -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest")"
    TAG="${EFF_URL##*/}"
  fi
fi

VERSION="${TAG#v}"
ARCHIVE_NAME="RedClipper-v${VERSION}.zip"
ZIP_URL="https://github.com/$REPO/releases/download/$TAG/$ARCHIVE_NAME"
SHA_URL="${ZIP_URL}.sha256"

echo "正在下载 RedClipper $TAG ..."
curl -fsSL "$ZIP_URL" -o "$TMP_DIR/$ARCHIVE_NAME"
curl -fsSL "$SHA_URL" -o "$TMP_DIR/${ARCHIVE_NAME}.sha256"

EXPECTED_SHA="$(awk '{print tolower($1)}' "$TMP_DIR/${ARCHIVE_NAME}.sha256" | head -n 1)"
ACTUAL_SHA="$("$PY_BIN" -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest().lower())' "$TMP_DIR/$ARCHIVE_NAME")"
if [[ -z "$EXPECTED_SHA" || "$EXPECTED_SHA" != "$ACTUAL_SHA" ]]; then
  echo "错误：安装包 SHA-256 校验失败，已中止安装。" >&2
  exit 1
fi

STAGE_DIR="$TMP_DIR/stage"
mkdir -p "$STAGE_DIR"
unzip -q "$TMP_DIR/$ARCHIVE_NAME" -d "$STAGE_DIR"

mkdir -p "$(dirname "$INSTALL_DIR")"
rm -rf "$INSTALL_DIR.next"
mv "$STAGE_DIR" "$INSTALL_DIR.next"
rm -rf "$INSTALL_DIR"
mv "$INSTALL_DIR.next" "$INSTALL_DIR"

chmod +x "$INSTALL_DIR/host/redclipper.py" "$INSTALL_DIR/host/install.sh" || true

if [[ "$EXTENSION_ONLY" -eq 1 ]]; then
  echo ""
  echo "RedClipper $TAG 扩展文件已就绪（仅复制/纯浏览器模式，未注册本机桥接）："
else
  if [[ -n "$DATA_DIR" ]]; then
    bash "$INSTALL_DIR/host/install.sh" "$DATA_DIR"
  else
    bash "$INSTALL_DIR/host/install.sh"
  fi
  echo ""
  echo "RedClipper $TAG 已安装就绪！"
fi
echo "扩展文件夹：$INSTALL_DIR"
echo "接下来只需在 Chrome 打开 chrome://extensions -> 打开「开发者模式」-> 点「加载已解压的扩展程序」-> 选择上述路径。"
