#!/usr/bin/env bash
# Install the pinned llama.cpp macOS (Apple Silicon) runtime.
#
# The official archive is downloaded once, its SHA-256 is verified, and only the
# files required by llama-server are copied into src-tauri/resources/runtime/llama.cpp/metal.
set -euo pipefail

VERSION="b13098"
ARCHIVE="llama-${VERSION}-bin-macos-arm64.tar.gz"
URL="https://github.com/ggml-org/llama.cpp/releases/download/${VERSION}/${ARCHIVE}"
SHA256="2a67bba7a36e5be7a5ce371c7b78e6825ea11fc65e5c6d660bc57e7b8e4a087c"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
RUNTIME_ROOT="${PROJECT_ROOT}/src-tauri/resources/runtime/llama.cpp"
TARGET="${RUNTIME_ROOT}/metal"
CACHE_ROOT="${PROJECT_ROOT}/.runtime-cache"
CACHE_ARCHIVE="${CACHE_ROOT}/${ARCHIVE}"
EXTRACT_ROOT="${CACHE_ROOT}/extract-macos-arm64"

log() { printf '\033[36m%s\033[0m\n' "$*"; }
ok() { printf '\033[32m%s\033[0m\n' "$*"; }
fail() {
  printf '\033[31m%s\033[0m\n' "$*" >&2
  exit 1
}

if [[ "$(uname -s)" != "Darwin" ]]; then
  fail "This script installs the macOS runtime. On Windows use scripts/fetch-runtime.ps1."
fi
if [[ "$(uname -m)" != "arm64" ]]; then
  fail "InferHearth for macOS supports Apple Silicon (arm64) only. Detected $(uname -m)."
fi

for tool in curl shasum tar codesign; do
  command -v "$tool" >/dev/null 2>&1 || fail "Required tool not found: $tool"
done

mkdir -p "${CACHE_ROOT}" "${RUNTIME_ROOT}"

if [[ ! -f "${CACHE_ARCHIVE}" ]]; then
  log "Downloading ${ARCHIVE} ..."
  curl -fL --retry 3 --retry-delay 2 -o "${CACHE_ARCHIVE}.part" "${URL}"
  mv "${CACHE_ARCHIVE}.part" "${CACHE_ARCHIVE}"
fi

log "Verifying SHA-256 ..."
ACTUAL_SHA="$(shasum -a 256 "${CACHE_ARCHIVE}" | awk '{print $1}')"
if [[ "${ACTUAL_SHA}" != "${SHA256}" ]]; then
  fail "SHA256 mismatch for ${CACHE_ARCHIVE}. Expected ${SHA256} but got ${ACTUAL_SHA}. Refusing to install an unverified runtime."
fi
ok "SHA256 OK"

rm -rf "${EXTRACT_ROOT}"
mkdir -p "${EXTRACT_ROOT}"
log "Extracting ${ARCHIVE} ..."
tar -xzf "${CACHE_ARCHIVE}" -C "${EXTRACT_ROOT}"
SRC="${EXTRACT_ROOT}/llama-${VERSION}"
[[ -d "${SRC}" ]] || fail "Unexpected archive layout: ${SRC} not found."

# Recreate the target so files left over from an older install cannot survive.
rm -rf "${TARGET}"
mkdir -p "${TARGET}"

copy_if_present() {
  local file="$1"
  [[ -e "${file}" ]] || return 0
  cp -pPR "${file}" "${TARGET}/"
}

# llama-server and the dylibs reference each other through @rpath/@loader_path using
# the major-versioned install names (for example libggml-metal.1.dylib). The archive
# ships those as symlinks; install each real payload once under its .1.dylib name
# instead of copying three symlink aliases into the app bundle.
copy_if_present "${SRC}/llama-server"
copy_if_present "${SRC}/libllama-server-impl.dylib"

install_versioned_lib() {
  local base="$1"
  local source
  source="$(find "${SRC}" -maxdepth 1 -type f -name "${base}.1.*.dylib" | head -n 1)"
  [[ -n "${source}" ]] || fail "Unexpected archive layout: ${base}.1.*.dylib not found."
  cp -pPR "${source}" "${TARGET}/${base}.1.dylib"
}

for base in \
  libllama-common \
  libllama \
  libmtmd \
  libggml \
  libggml-base \
  libggml-cpu \
  libggml-metal \
  libggml-blas \
  libggml-rpc; do
  install_versioned_lib "${base}"
done

[[ -f "${SRC}/LICENSE" ]] && cp "${SRC}/LICENSE" "${TARGET}/LICENSE-llama.cpp"

for required in \
  llama-server \
  libllama-server-impl.dylib \
  libllama-common.1.dylib \
  libllama.1.dylib \
  libmtmd.1.dylib \
  libggml.1.dylib \
  libggml-base.1.dylib \
  libggml-cpu.1.dylib \
  libggml-metal.1.dylib \
  libggml-blas.1.dylib \
  libggml-rpc.1.dylib; do
  [[ -e "${TARGET}/${required}" ]] || fail "Runtime installation failed: ${required} is missing from ${TARGET}"
done

# Apple Silicon requires every Mach-O image to be signed. Re-sign the bundled
# dylibs ad-hoc so the runtime also loads from a signed .app bundle.
log "Ad-hoc signing bundled runtime binaries ..."
while IFS= read -r -d '' file; do
  if file "${file}" | grep -q "Mach-O"; then
    codesign --force --sign - "${file}" >/dev/null 2>&1 ||
      fail "Unable to codesign ${file}"
  fi
done < <(find "${TARGET}" -type f -print0)

chmod +x "${TARGET}/llama-server"

log "Runtime version:"
"${TARGET}/llama-server" --version

ok "Metal runtime installed to ${TARGET}"
ok "Build the DMG with: pnpm tauri build --bundles dmg"
