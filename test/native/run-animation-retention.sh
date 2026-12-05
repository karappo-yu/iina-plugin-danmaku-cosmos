#!/bin/sh
set -eu

cd "$(dirname "$0")/../.."
temp_dir=$(mktemp -d "${TMPDIR:-/tmp}/danmaku-retention.XXXXXX")
trap 'rm -rf "$temp_dir"' EXIT

swiftc test/native/animation-retention.swift -o "$temp_dir/animation-retention"
"$temp_dir/animation-retention" "$PWD"
