#!/usr/bin/env bash
# Build InferHearth.app and package it into a DMG on Apple Silicon.
#
# Tauri's built-in DMG bundler drives Finder through AppleScript to position the
# app icon. That step needs a GUI session and can time out on headless/CI Macs or
# during automation. This script uses the same .app bundle but creates the DMG with
# hdiutil, which does not depend on Finder.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
TAURI_DIR="${PROJECT_ROOT}/src-tauri"
APP_PATH="${TAURI_DIR}/target/release/bundle/macos/InferHearth.app"
DMG_DIR="${TAURI_DIR}/target/release/bundle/dmg"
ENTITLEMENTS="${TAURI_DIR}/Entitlements.plist"

log() { printf '\033[36m%s\033[0m\n' "$*"; }
ok() { printf '\033[32m%s\033[0m\n' "$*"; }
fail() {
  printf '\033[31m%s\033[0m\n' "$*" >&2
  exit 1
}

if [[ "$(uname -s)" != "Darwin" ]]; then
  fail "This script packages macOS DMGs. Run it on macOS."
fi
if [[ "$(uname -m)" != "arm64" ]]; then
  fail "InferHearth for macOS supports Apple Silicon (arm64) only. Detected $(uname -m)."
fi

command -v pnpm >/dev/null 2>&1 || fail "pnpm was not found on PATH."
command -v hdiutil >/dev/null 2>&1 || fail "hdiutil was not found."

# rustup installs cargo into ~/.cargo/bin, which is not always on PATH in
# non-interactive shells.
if ! command -v cargo >/dev/null 2>&1 && [[ -x "${HOME}/.cargo/bin/cargo" ]]; then
  export PATH="${HOME}/.cargo/bin:${PATH}"
fi
command -v cargo >/dev/null 2>&1 || fail "cargo was not found. Install Rust from https://rustup.rs."

VERSION="$(cd "${PROJECT_ROOT}" && node -p "require('./package.json').version")"
DMG_PATH="${DMG_DIR}/InferHearth_${VERSION}_aarch64.dmg"

cd "${PROJECT_ROOT}"
log "Building the macOS app bundle ..."
pnpm tauri build --bundles app

[[ -d "${APP_PATH}" ]] || fail "The app bundle was not created: ${APP_PATH}"

if [[ -n "${APPLE_SIGNING_IDENTITY:-}" ]]; then
  log "Tauri signed the app with APPLE_SIGNING_IDENTITY; verifying ..."
  codesign --verify --deep --strict "${APP_PATH}"
else
  log "No APPLE_SIGNING_IDENTITY set; ad-hoc signing the app bundle ..."
  codesign --force --deep --sign - --options runtime \
    --entitlements "${ENTITLEMENTS}" "${APP_PATH}"
  codesign --verify --deep --strict "${APP_PATH}"
fi

STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/inferhearth-dmg.XXXXXXXXXX")"
cleanup() { rm -rf "${STAGE_DIR}"; }
trap cleanup EXIT

ditto "${APP_PATH}" "${STAGE_DIR}/InferHearth.app"
ln -s /Applications "${STAGE_DIR}/Applications"

mkdir -p "${DMG_DIR}"
rm -f "${DMG_PATH}"
log "Creating ${DMG_PATH} ..."
hdiutil create -volname "InferHearth" -srcfolder "${STAGE_DIR}" \
  -ov -format UDZO "${DMG_PATH}"
hdiutil verify "${DMG_PATH}"

ok "DMG created: ${DMG_PATH}"
ok "Size: $(du -h "${DMG_PATH}" | awk '{print $1}')"
if command -v shasum >/dev/null 2>&1; then
  ok "SHA-256: $(shasum -a 256 "${DMG_PATH}" | awk '{print $1}')"
fi
