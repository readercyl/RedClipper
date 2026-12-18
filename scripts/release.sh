#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${1:-}"

if [[ ! "$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Usage: scripts/release.sh vX.Y.Z" >&2
  exit 1
fi

NOTES_PATH="$ROOT_DIR/release-notes/$VERSION.md"
if [[ ! -f "$NOTES_PATH" ]]; then
  echo "Missing Chinese release notes: release-notes/$VERSION.md" >&2
  exit 1
fi

if [[ -n "$(git -C "$ROOT_DIR" status --porcelain)" ]]; then
  echo "Commit all changes before creating a release." >&2
  exit 1
fi

if [[ "$(git -C "$ROOT_DIR" branch --show-current)" != "main" ]]; then
  echo "Releases must be created from main." >&2
  exit 1
fi

PACKAGE_VERSION="$(node -p "require('$ROOT_DIR/package.json').version")"
MANIFEST_VERSION="$(node -p "require('$ROOT_DIR/static/manifest.json').version")"
if [[ "$VERSION" != "v$PACKAGE_VERSION" || "$PACKAGE_VERSION" != "$MANIFEST_VERSION" ]]; then
  echo "Tag, package.json and manifest.json versions must match." >&2
  exit 1
fi

if git -C "$ROOT_DIR" rev-parse "$VERSION" >/dev/null 2>&1; then
  echo "Tag already exists: $VERSION" >&2
  exit 1
fi

cd "$ROOT_DIR"
npm test
npm run test:package
git tag "$VERSION"
git push origin main "$VERSION"
