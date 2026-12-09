#!/usr/bin/env bash
# 兼容入口：实际逻辑在 prepare-sidecar.mjs，跨平台不依赖 bash
set -e
exec node "$(dirname "$0")/prepare-sidecar.mjs" "$@"
