# Development

## Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Windows | 10/11 x64 | WebView2 required |
| Node.js | 20+ | 24.x tested |
| pnpm | 10+ | npm works too, but scripts use pnpm |
| Rust | 1.80+ | stable MSVC toolchain |
| Visual Studio Build Tools | 2022+ | “Desktop development with C++” |
| WebView2 Runtime | current | preinstalled on modern Windows |

Verify:

```powershell
node --version
pnpm --version
rustc --version
cargo --version
```

If `link.exe` is not on `PATH`, Tauri/Cargo will still find it through the Visual Studio
developer environment. Install the C++ workload if the Rust build fails with
`link.exe not found`.

## Install and run

```powershell
pnpm install
pnpm runtime:fetch
pnpm tauri dev
```

- `runtime:fetch` downloads the pinned CPU and CUDA archives, verifies their SHA-256
  hashes and installs them under `src-tauri/resources/runtime/llama.cpp/{cpu,cuda}`.
- In development, the Rust runtime resolver also accepts
  `INFERHEARTH_RUNTIME_DIR=/path/to/llama.cpp` if you want to test a custom runtime.
- Vite runs on `http://localhost:1420`. The Tauri window loads it automatically.

## Useful commands

```powershell
pnpm build          # tsc -b + vite production build
pnpm check          # type-check only
pnpm test:rust      # Rust unit tests
pnpm tauri build    # NSIS installer
pnpm runtime:fetch  # reinstall/verify pinned runtime
```

Rust-only commands:

```powershell
cargo check --manifest-path src-tauri/Cargo.toml
cargo test  --manifest-path src-tauri/Cargo.toml
cargo fmt   --manifest-path src-tauri/Cargo.toml
```

## Data directories

The app deliberately uses `%LOCALAPPDATA%\InferHearth` rather than Tauri's identifier
folder so that paths match the product specification.

```text
%LOCALAPPDATA%\InferHearth\
  models\                 user GGUF files
  configs\                reserved
  logs\app.log            application events
  logs\deployments\*.log  per-deployment llama-server output
  cache\api-keys\*.key    short-lived API key handoff files
  database\inferhearth.db   SQLite
```

To reset the app during development, close it and remove that directory. Do not delete
the runtime folder in `src-tauri/resources`.

## Debugging

### Backend

Rust logs are written to `%LOCALAPPDATA%\InferHearth\logs\app.log` and per-deployment log
files. `deployment-log` events also stream into the UI’s Logs tab.

To test llama-server manually:

```powershell
cd src-tauri\resources\runtime\llama.cpp\cpu
.\llama-server.exe -m C:\path\to\model.gguf --host 127.0.0.1 --port 8080 -c 4096 -ngl 0 --no-webui
```

Then:

```powershell
Invoke-RestMethod http://127.0.0.1:8080/health
```

### Frontend

Open devtools with `F12` in the Tauri window (debug builds). For WebView2 remote
debugging:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"
pnpm tauri dev
```

Then connect a Chromium DevTools client to `http://127.0.0.1:9222`.

### Common problems

| Symptom | Cause / fix |
| --- | --- |
| `Runtime missing` | Run `pnpm runtime:fetch`; check `src-tauri/resources/runtime/llama.cpp/manifest.json` |
| CUDA unavailable | NVIDIA driver missing or CUDA runtime DLLs absent; use CPU runtime |
| `port_unavailable` | Another process owns the port; pick another (1024–65535) |
| `model_incomplete` | Multi-shard model is missing files or has inconsistent numbering |
| Model not discovered | File must be `.gguf`, inside the configured directory, not `mmproj-*` |
| `link.exe not found` | Install Visual Studio Build Tools C++ workload |
| App window blank in dev | Vite port 1420 busy, or CSP console errors |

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
