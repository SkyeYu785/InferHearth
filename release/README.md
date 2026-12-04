# InferHearth 1.0.0 — Windows x64 and macOS Apple Silicon

## Windows installer

- File: `InferHearth_1.0.0_x64-setup.exe`
- Size: 623,331,495 bytes (594.46 MiB)
- SHA-256: `80B7B38B1B1710E5E46333BCC25DD5C7708B68934A32091BCE69202451521681`
- Built: 2026-12-03
- Target: Windows 10 / 11 x64
- Installer: NSIS, per-user install, English + 简体中文

The installer contains both llama.cpp runtimes:

- CPU: `llama-b12921-bin-win-cpu-x64`
- CUDA 13.5: `llama-b12921-bin-win-cuda-13.5-x64` + matching cudart package

Highlights: chat, embedding and rerank services; multiple concurrent services on
separate ports; built-in API test panels; single-instance application behavior.

GGUF model weights are **not** included. Put your models in
`%LOCALAPPDATA%\InferHearth\models` after installation.

## macOS DMG (Apple Silicon)

- File: `InferHearth_1.0.0_aarch64.dmg`
- Size: 17,612,247 bytes (16.8 MiB)
- SHA-256: `a05c7f9af7346691783a05e3050b139ca3a92626737e08e9da08f1a10f7e85cb`
- Built: 2026-12-04
- Target: macOS 11+ on Apple Silicon (M-series), arm64
- Format: compressed DMG with `InferHearth.app` and an `/Applications` shortcut
- Signing: ad-hoc (unsigned for distribution). Set `APPLE_SIGNING_IDENTITY` and notarize
  before publishing.

The DMG contains the pinned macOS arm64 llama.cpp runtime with the Metal backend and
its support dylibs. Intel Macs are not supported.

## Build

Windows:

```powershell
pnpm runtime:fetch
pnpm test:rust
pnpm build
pnpm tauri build
```

Output:

```text
src-tauri\target\release\bundle\nsis\InferHearth_1.0.0_x64-setup.exe
```

macOS (Apple Silicon):

```bash
pnpm runtime:fetch:macos
pnpm test:rust
pnpm build:macos
```

Output:

```text
src-tauri/target/release/bundle/dmg/InferHearth_1.0.0_aarch64.dmg
```

`build:macos` wraps `tauri build --bundles app`, ad-hoc signs the app bundle and creates
the DMG with `hdiutil` (no Finder AppleScript, so it also works on headless CI Macs).

## Verification

- `pnpm check`, `pnpm build`, `cargo test` and `cargo fmt --check` pass.
- `pnpm tauri build` produces the installer above.
- Rust unit tests: 18 passed.
- Acceptance checks recorded during V1.0 verification:
  - Silent install to a temporary directory and launch.
  - Reinstall over the existing installation (upgrade path) and uninstall.
  - Runtime detection resolves from the installed `resources\runtime\llama.cpp` path.
  - CPU and CUDA servers load test GGUF models and pass `GET /health`.
  - Chat, embedding and rerank services run concurrently on separate ports.
  - Embedding `/v1/embeddings` returns 384-dimensional vectors; `/rerank` returns
    relevance scores.
  - Embedding/rerank context is fixed by GGUF metadata; llama-server is launched without
    `-c` for those service types.
  - Startup capability probes reject reranker models incorrectly configured as embedding
    services (`Pooling type 'none' is not OAI compatible`) instead of reporting Running.
  - GPU VRAM shows per-process usage when available and falls back to device-wide usage
    on WDDM drivers that return N/A; monitor cards keep labels on one line.
  - Embedding dimension is derived from GGUF metadata and shown on the card/detail page.
  - Logs page fixed for empty log stores (Zustand selector no longer creates a new array
    on every snapshot).
  - Close button prompts for tray/quit, reports running service count, and supports
    “remember my choice”; the tray menu can reopen or quit InferHearth.
  - Saved API keys can be copied from the deployment detail page via an explicit DPAPI
    decrypt action, without stopping a running service.
  - Enabling API-key authentication generates a random key server-side; the form no
    longer asks for manual key input.
  - Tray menu labels follow the UI language and update immediately.
  - On quit, the webview window is closed before process exit to avoid the benign
    Chromium `Chrome_WidgetWin_0` 1412 shutdown warning.
  - OpenAI-compatible chat and streaming chat, stop generation and token stats work.
  - API-key authentication returns 401 without a key and 200 with it; the key file is
    removed after the health check and never appears in the process command line.
  - Closing the app stops all managed llama-server processes.
  - Force-killing the app leaves managed servers; the next launch removes them by alias
    without touching unrelated llama-server processes.
  - A second application launch exits immediately and focuses the existing window.
  - Silent uninstall removes the installed files.

See `docs/testing.md` in the source tree for the acceptance matrix and known gaps.
