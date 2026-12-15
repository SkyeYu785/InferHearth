# Development

## Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Windows | 10/11 x64 | WebView2 required |
| macOS | 11+ on Apple Silicon | Intel Macs are not supported |
| Node.js | 20+ | 24.x tested |
| pnpm | 10+ | npm works too, but scripts use pnpm |
| Rust | 1.80+ | stable toolchain |
| Windows: Visual Studio Build Tools | 2022+ | “Desktop development with C++” |
| Windows: WebView2 Runtime | current | preinstalled on modern Windows |
| macOS: Xcode Command Line Tools | current | provides clang, SDK, codesign |

Verify:

```bash
node --version
pnpm --version
rustc --version
cargo --version
```

On Windows, if `link.exe` is not on `PATH`, Tauri/Cargo will still find it through the
Visual Studio developer environment. Install the C++ workload if the Rust build fails with
`link.exe not found`.

On macOS, confirm the target and tooling:

```bash
rustup target add aarch64-apple-darwin
xcode-select -p
clang --version
```

## Install and run

Windows:

```powershell
pnpm install
pnpm runtime:fetch
pnpm tauri dev
```

macOS (Apple Silicon):

```bash
pnpm install
pnpm runtime:fetch:macos
pnpm tauri dev
```

- `runtime:fetch` downloads the pinned Windows CPU, CUDA 13.5 and Vulkan archives.
- `runtime:fetch:macos` downloads the pinned macOS arm64 archive, verifies its SHA-256,
  installs it under `src-tauri/resources/runtime/llama.cpp/metal` and ad-hoc signs the
  bundled dylibs.
- In development, the Rust runtime resolver also accepts
  `INFERHEARTH_RUNTIME_DIR=/path/to/llama.cpp` if you want to test a custom runtime.
- Vite runs on `http://localhost:1420`. The Tauri window loads it automatically.

## Useful commands

```bash
pnpm build             # tsc -b + vite production build
pnpm check             # type-check only
pnpm test:rust         # Rust unit tests
pnpm tauri build       # Windows NSIS installer
pnpm build:macos       # macOS .app + DMG via scripts/build-dmg-macos.sh
pnpm runtime:fetch     # reinstall/verify pinned Windows runtime
pnpm runtime:fetch:macos  # reinstall/verify pinned macOS runtime
```

Rust-only commands:

```bash
cargo check --manifest-path src-tauri/Cargo.toml
cargo test  --manifest-path src-tauri/Cargo.toml
cargo fmt   --manifest-path src-tauri/Cargo.toml
```

## Build the installers

Windows:

```powershell
pnpm runtime:fetch      # pinned runtime archives
pnpm test:rust          # unit tests
pnpm build              # TypeScript + Vite production build
pnpm tauri build        # NSIS installer
```

Output: `src-tauri\target\release\bundle\nsis\InferHearth_<version>_x64-setup.exe`

The Windows installer installs per user and never prompts for administrator rights. It
targets `%LOCALAPPDATA%\InferHearth` by default; a custom folder must be writable by the
current user, otherwise the file copy step fails. The installer UI follows the system
language, while the application language is set in Settings → Language. There is no
installer license page: `LICENSE` and `THIRD_PARTY_LICENSES.md` are installed with the app
and can be opened from Settings → Licenses.

macOS (Apple Silicon):

```bash
pnpm runtime:fetch:macos
pnpm test:rust
pnpm build:macos
```

Output: `src-tauri/target/release/bundle/dmg/InferHearth_<version>_aarch64.dmg`

`pnpm build:macos` builds `InferHearth.app`, ad-hoc signs it (or uses
`APPLE_SIGNING_IDENTITY`) and creates the DMG with `hdiutil`, so it also works on
headless/CI Macs. `tauri.macos.conf.json` provides the bundle metadata and entitlements; see
[Runtime packaging](runtime-packaging.md) for signing and notarization notes.

The installers bundle the runtime and third-party license files; model weights are **not**
bundled. Build artifacts stay out of the repository: pushing a `v*` tag builds the Windows
and macOS installers in CI and publishes them to GitHub Releases
([`release.yml`](../.github/workflows/release.yml)). The tag must match the version in
`package.json`, `Cargo.toml` and `tauri.conf.json`.

`THIRD_PARTY_LICENSES.md` contains the full license text of every bundled Rust crate and
frontend production dependency, and is shown in Settings → Licenses. Regenerate it with
`pnpm licenses:generate` after changing dependencies; the Rust half requires
`cargo install cargo-about --locked --features cli`.

## Data directories

The app deliberately uses a product folder rather than Tauri's identifier folder so that
paths match the product specification.

Windows: `%LOCALAPPDATA%\InferHearth`

macOS: `~/Library/Application Support/InferHearth`

```text
InferHearth/
  models/                 user GGUF files
  configs/                reserved
  logs/app.log            application events
  logs/deployments/*.log  per-deployment llama-server output
  cache/api-keys/*.key    short-lived API key handoff files
  database/inferhearth.db   SQLite
```

To reset the app during development, close it and remove that directory. Do not delete
the runtime folder in `src-tauri/resources`.

## Debugging

### Backend

Rust logs are written to `<data dir>/logs/app.log` and per-deployment log files.
`deployment-log` events also stream into the UI's Logs tab.

To test llama-server manually:

Windows:

```powershell
cd src-tauri\resources\runtime\llama.cpp\cpu
.\llama-server.exe -m C:\path\to\model.gguf --host 127.0.0.1 --port 8080 -c 4096 -ngl 0 --no-webui
```

macOS:

```bash
cd src-tauri/resources/runtime/llama.cpp/metal
./llama-server -m ~/Models/model.gguf --host 127.0.0.1 --port 8080 -c 4096 -ngl 99 --no-webui
```

Then:

```bash
curl http://127.0.0.1:8080/health
```

### Frontend

Open devtools with `F12` in the Tauri window (debug builds). On Windows, WebView2 remote
debugging is available through:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"
pnpm tauri dev
```

Then connect a Chromium DevTools client to `http://127.0.0.1:9222`.

On macOS, use the Web Inspector from the app's context menu, or run the Tauri app with
`WEBKIT_INSPECTOR_SERVER=127.0.0.1:9222` and open `http://127.0.0.1:9222` in Safari.

### Common problems

| Symptom | Cause / fix |
| --- | --- |
| `Runtime missing` | Run the platform runtime script; check `src-tauri/resources/runtime/llama.cpp/manifest.json` |
| CUDA unavailable | NVIDIA driver missing or older than R580; use Vulkan, or the CPU runtime |
| Vulkan unavailable | Graphics driver without a Vulkan 1.2 loader/device; run `pnpm runtime:fetch -Runtime vulkan`, then the CPU runtime as fallback |
| Metal unavailable | Non-Apple-Silicon Mac, or the Metal runtime was not installed; run `pnpm runtime:fetch:macos` |
| `port_unavailable` | Another process owns the port; pick another (1024–65535) |
| `model_incomplete` | Multi-shard model is missing files or has inconsistent numbering |
| Model not discovered | File must be `.gguf`, inside the configured directory, not `mmproj-*` |
| `link.exe not found` | Install Visual Studio Build Tools C++ workload |
| App window blank in dev | Vite port 1420 busy, or CSP console errors |
| macOS app blocked on first open | The DMG is unsigned/not notarized; right-click → Open, or sign with `APPLE_SIGNING_IDENTITY` |
| `library not loaded` from llama-server | Re-run `pnpm runtime:fetch:macos`; its dylibs must stay next to the executable |

## Code conventions

- Keep Rust managers separated by concern; do not put filesystem, process and hardware
  logic in the same module.
- All frontend system access goes through `src/services/*` → Tauri commands.
- Use argument arrays with `Command`, never shell strings.
- Never fabricate hardware or inference metrics; use `N/A` when unavailable.
- Never return API keys to the frontend.
- Every user-visible action must have an explicit success/error toast or inline error.
- Add a Rust unit test for parsers, grouping and argument generation when changing them.
- UI strings must exist in both `src/i18n/index.ts` dictionaries.
