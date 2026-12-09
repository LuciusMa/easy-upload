#!/usr/bin/env bash
# 对刚构建的 .app 做 ad-hoc 签名 + 去隔离属性，让 macOS 直接可开
set -e

TAURI_DIR="$(cd "$(dirname "$0")/../src-tauri" && pwd)"
APP_DIR="$TAURI_DIR/target/release/bundle/macos"
DMG_DIR="$TAURI_DIR/target/release/bundle/dmg"

if [ ! -d "$APP_DIR" ]; then
  echo "❌ 找不到 bundle 目录: $APP_DIR"
  exit 1
fi

APP_PATH=$(find "$APP_DIR" -maxdepth 1 -name "*.app" -print -quit)
if [ -z "$APP_PATH" ]; then
  echo "❌ 找不到 .app 文件"
  exit 1
fi

echo "==> 签名 $APP_PATH"

# 去各种 quarantine/provenance
xattr -dr com.apple.provenance "$APP_PATH" 2>/dev/null || true
xattr -dr com.apple.quarantine "$APP_PATH" 2>/dev/null || true
xattr -dr com.apple.app-sandbox "$APP_PATH" 2>/dev/null || true

# ad-hoc 深度签名（--force 覆盖已有签名）；失败必须中断，否则产物可能无法启动
codesign --force --deep --sign - "$APP_PATH"

# 验证
codesign --verify --deep --strict "$APP_PATH"
echo "✅ 签名有效"

# 对 DMG 也去隔离
if [ -d "$DMG_DIR" ]; then
  for dmg in "$DMG_DIR"/*.dmg; do
    [ -f "$dmg" ] || continue
    xattr -dr com.apple.quarantine "$dmg" 2>/dev/null || true
    echo "✅ DMG 去隔离: $(basename "$dmg")"
  done
fi

echo ""
echo "✅ 全部完成"
echo "  App : $APP_PATH"
echo "  DMG : $DMG_DIR/"
echo ""
echo "💡 首次运行：Finder 里双击 .app 或 open \"$APP_PATH\""
