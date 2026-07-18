#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)

cargo build --manifest-path "$ROOT/rust/Cargo.toml"
swift build --package-path "$ROOT/apps/bbp-preview-macos"

BIN_DIR=$(swift build --package-path "$ROOT/apps/bbp-preview-macos" --show-bin-path)
APP_DIR="$BIN_DIR/BBPPreviewMacOS.app"
mkdir -p "$APP_DIR/Contents/MacOS"
cp "$ROOT/apps/bbp-preview-macos/Info.plist" "$APP_DIR/Contents/Info.plist"
cp "$BIN_DIR/BBPPreviewMacOS" "$APP_DIR/Contents/MacOS/BBPPreviewMacOS"
open "$APP_DIR"
