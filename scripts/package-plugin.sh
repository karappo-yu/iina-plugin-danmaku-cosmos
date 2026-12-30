#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
temp_dir=$(mktemp -d "${TMPDIR:-/tmp}/danmaku-package.XXXXXX")
trap 'rm -rf "$temp_dir"' EXIT
archive="$temp_dir/danmaku-cosmos.iinaplgz"

zip -q -r -MM "$archive" \
  LICENSE Info.json preferences.html main.js danmaku-document.js ipc-transport.js \
  plugin-i18n.js episode-matcher.js ddp-client.js ddp-sources.js lib overlay sidebar match-picker \
  -x '*.DS_Store' '*__MACOSX*'
unzip -tq "$archive"
mkdir -p dist
mv "$archive" dist/danmaku-cosmos.iinaplgz
