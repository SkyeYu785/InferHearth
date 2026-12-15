# InferHearth

**Local LLM deployment platform for Windows and Apple Silicon macOS — llama.cpp without
the command line.**

**English** | [简体中文](README.zh-CN.md)

InferHearth is a Tauri 2 desktop application that discovers local GGUF models, configures
and launches bundled `llama-server` processes, monitors them, serves an
OpenAI-compatible API, and provides a built-in streaming chat client.

![status](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64%20%7C%20macOS%20Apple%20Silicon-0078D4)
![tauri](https://img.shields.io/badge/Tauri-2-24C8DB)
![runtime](https://img.shields.io/badge/llama.cpp-b13098-55F0C7)
![license](https://img.shields.io/badge/license-MIT-green)
![github](https://img.shields.io/badge/github-SkyeYu785%2FInferHearth-181717)

> Repository: [SkyeYu785/InferHearth](https://github.com/SkyeYu785/InferHearth)
> · Website: [skyeu785.github.io/InferHearth](https://skyeu785.github.io/InferHearth/)

> 中文名：**炉边** · Local inference, by your hearth.

## Download

Grab the installer from [GitHub Releases](https://github.com/SkyeYu785/InferHearth/releases/latest):

| Platform | Artifact | Size | Bundled runtime |
| --- | --- | --- | --- |
| Windows 10/11 x64 | `InferHearth_1.1.0_x64-setup.exe` | ~595 MiB | CPU, CUDA 13.5, Vulkan |
| macOS 11+ Apple Silicon | `InferHearth_1.1.0_aarch64.dmg` | ~17 MiB | Metal, CPU |

Every installer includes its runtime and third-party license files. Model weights are
**not** bundled: InferHearth manages GGUF files that already exist on your disk. The macOS
build is ad-hoc signed only, so the first launch needs **right-click → Open**; see
[troubleshooting](docs/troubleshooting.md).

## What 1.1 does

- **Bundled llama.cpp Runtime** — pinned **b13098**: CPU, CUDA 13.5 and Vulkan Windows
  x64 builds, plus the universal macOS arm64 build with the Metal backend. Only the files
  required by `llama-server` are installed; the bundled CLI tools and RPC backend are
  omitted.
- **Model library** — scans `%LOCALAPPDATA%\InferHearth\models` (Windows) or
  `~/Library/Application Support/InferHearth/models` (macOS) for single-file and
  multi-shard GGUF models, parses GGUF headers/metadata, and groups shards correctly.
- **Chat, Embedding and Rerank services** — each deployment chooses `chat`,
  `embedding` or `rerank`; llama-server is launched with the matching
  `--embeddings` / `--reranking` endpoint flag. Chat context is configurable;
  embedding/rerank context is fixed by the model GGUF.
- **Multiple concurrent services** — every service has its own port, logs, process,
  API key and metrics. New deployments automatically pick a free port.
- **Deployments** — visual llama-server configuration: model, service type,
  CPU/CUDA/Vulkan/Metal runtime, host, port, context, GPU layers, threads, batch size,
  Flash Attention, KV-cache type and location, API key.
  Enabling API-key auth generates a strong random key automatically; copy it from the
  deployment detail page without restarting the service.
- **Real process management** — spawn, stop, restart, stdout/stderr capture, per-session
  log files, PID tracking, crash handling and orphan cleanup. On Windows every service is
  assigned to a job object, so it is terminated by the OS even if the app crashes or is
  force-killed.
- **Health checks** — polls `GET /health`; a process is only marked **Running** after the
  server responds and a startup probe proves it can serve its own endpoint: a one-token
  completion for chat, an embedding or rerank request for the other service types. The
  chat probe matters because llama.cpp keeps serving after a failed warmup compute and
  only fails on the first real request. `/props` is used to read the actual context size.
- **Monitoring** — CPU/RAM from the host OS. On Windows, device GPU utilization and memory
  come from `nvidia-smi` on NVIDIA adapters and from the Windows GPU performance counters
  (the source behind Task Manager) on Intel and AMD adapters, including integrated GPUs;
  integrated GPUs report their shared-memory working set because dedicated usage alone is
  near zero. Per-process VRAM is used when the driver exposes it, otherwise device-wide
  VRAM, plus system memory. Metrics that cannot be measured are shown as **N/A**, never
  fabricated. macOS reports device-wide GPU utilization and in-use unified memory from
  the AGX driver via `ioreg`, holding the last non-zero sample for about 6 seconds to
  avoid 0%/peak flicker; per-process GPU attribution is not available.
- **Chat** — streamed through a Rust-side proxy to `/v1/chat/completions`, with stop
  generation, a per-request reasoning toggle, an output limit, a context-window gauge,
  first-token latency and measured token throughput.
- **Embedding/Rerank test panels** — call `/v1/embeddings` and `/rerank`, inspect vector
  dimensions and ranked relevance scores. Embedding dimension is read from GGUF metadata
  and shown on the service card/detail before the first request. Startup probes verify
  the endpoint works before the service is reported as running.
- **Single instance** — a second InferHearth launch focuses the existing window instead of
  starting a second backend or duplicate service.
- **Tray and close behavior** — first close asks whether to minimize to the tray or quit;
  “remember my choice” is honored, and Settings can switch between Ask / Tray / Quit.
  Closing while services are running shows the service count and warns before stopping them.
  Tray menu labels follow the application language.
- **Security** — API keys encrypted at rest with Windows DPAPI, or AES-256-GCM with a
  random key stored in the macOS login Keychain; the key is handed to llama-server through
  a short-lived file, never on the process command line or in logs.
- **Bilingual UI** — English and 简体中文, dark/light themes.

## Privacy and offline use

- **No accounts, no telemetry, no cloud.** InferHearth does not send usage data, crash
  reports or model information anywhere.
- **No outbound network calls.** The application talks only to the local
  `llama-server` processes it starts. The pinned runtime archives are downloaded by the
  build scripts (`pnpm runtime:fetch*`), not by the installed app.
- **Nothing leaves the machine** unless you bind a service to `0.0.0.0` (the app warns
  when you do) or point your own client at a remote host.
- **Local storage only** — models, configuration, keys, logs and the SQLite database stay
  under the platform data directory. Uninstalling does not delete your GGUF files.
- **No model downloads** — you supply the GGUF files.

## Screens

| Screen | Purpose |
| --- | --- |
| Overview | Hardware, model statistics, active services, quick actions |
| Models | Search, filter, inspect, reveal and delete GGUF models |
| Deployments | Create/start/stop/restart chat, embedding and rerank services |
| Deployment detail | Live status, metrics, API endpoint, chat or API test panel, logs |
| Settings | Model directory, runtime validation, service defaults, language/theme |

![Overview — hardware, running services and the model library](docs/screenshots/01-overview.png)

| | |
| --- | --- |
| ![Models](docs/screenshots/02-models.png) | ![Deployments](docs/screenshots/03-deployments.png) |
| ![New deployment](docs/screenshots/05-deployment-new.png) | ![Deployment detail](docs/screenshots/04-deployment-detail.png) |
| ![Chat](docs/screenshots/06-deployment-chat.png) | ![Embedding test](docs/screenshots/07-embedding-test.png) |
| ![Logs](docs/screenshots/09-deployment-logs.png) | ![Settings](docs/screenshots/10-settings.png) |
| ![Model detail](docs/screenshots/11-model-detail.png) | |

More in [`docs/screenshots/`](docs/screenshots) (model metadata). Chinese UI variants use
the `.zh.png` suffix; the [Chinese README](README.zh-CN.md) embeds them.

## Requirements

Windows:

- Windows 10/11 x64
- [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) (included
  in current Windows 10/11 images)
- For development: Node.js 20+, pnpm 10+, Rust 1.80+, Visual Studio Build Tools with
  the **Desktop development with C++** workload

macOS:

- macOS 11 Big Sur or newer
- Apple Silicon (M1/M2/M3/M4 and later); Intel Macs are not supported
- For development: Xcode Command Line Tools, Node.js 20+, pnpm 10+, Rust 1.80+
  (`rustup target add aarch64-apple-darwin`)

No Python, Docker or separate Node backend is required at runtime.

### GPU vendors and machine types

| Vendor | Examples | Bundled acceleration |
| --- | --- | --- |
| NVIDIA | GeForce RTX 50/40/30, RTX 20, GTX 16 | CUDA 13.5 (driver R580+), Vulkan |
| AMD | Radeon RX, Radeon Pro, Ryzen APU graphics | Vulkan (ROCm is not bundled) |
| Intel | UHD/Iris Xe integrated, Arc A/B discrete | Vulkan (SYCL is not bundled) |
| Other | Microsoft Basic Display Adapter, remote displays | CPU runtime |
| Apple | M1/M2/M3/M4 (all Apple Silicon Macs) | Metal (llama.cpp Metal backend) |

On Windows, InferHearth enumerates every adapter via `nvidia-smi` and Windows WMI, labels
each as integrated/discrete/unknown where possible, and classifies the host as a laptop,
desktop or mini PC. GPU utilization and in-use memory for AMD and Intel adapters (including
integrated GPUs) are read from the Windows GPU performance counters, so the hardware panel
and service metrics show live figures without `nvidia-smi`. CUDA is preferred on NVIDIA;
AMD and Intel GPUs use the bundled Vulkan build, which also covers NVIDIA systems whose
driver is too old for CUDA 13.5. When no usable GPU backend is detected, deployments use
the CPU runtime.
On macOS, InferHearth reports the Apple GPU, its Metal family, device-wide GPU utilization
and unified memory, so the hardware panel shows a real load figure instead of **N/A**. The
Metal option is selected by default when the Metal runtime is available.

### NVIDIA GPU support

The bundled CUDA 13.5 runtime requires **NVIDIA driver R580 or newer**. R580 is the
hard minimum for CUDA 13.x; the R620 branch is not required for the runtime itself.
The pinned build contains native kernels for these architectures:

| GPU family | Compute capability | Driver R580–R615 | Driver R620+ |
| --- | --- | --- | --- |
| GeForce RTX 50 (Blackwell) | 12.0 / 12.1 | CUDA (native) | CUDA |
| GeForce RTX 40 (Ada) | 8.9 | CUDA (native) | CUDA |
| GeForce RTX 30 (Ampere) | 8.6 | CUDA (native) | CUDA |
| GeForce RTX 20 / GTX 16 (Turing) | 7.5 | Vulkan recommended* | CUDA (PTX) |
| GeForce GTX 10 (Pascal) and older | ≤ 6.1 | Vulkan / CPU** | Vulkan / CPU** |
| Data center A100 / H100 | 8.0 / 9.0 | CPU recommended* | CUDA (PTX) |

\* These architectures have no native SASS in the pinned `ggml-cuda.dll`. They rely on
PTX JIT, and the CUDA 13.5 PTX ISA requires R620 or newer. See
[GPU compatibility](docs/gpu-compatibility.md).

\** CUDA 13 dropped Maxwell, Pascal and Volta support. Use the Vulkan runtime when the
driver exposes a Vulkan 1.2+ device, or the CPU runtime.

Laptops with NVIDIA Optimus use their discrete NVIDIA GPU and follow the table above.
Intel/AMD integrated graphics, Intel Arc and AMD Radeon dGPUs use the Vulkan runtime.
InferHearth disables the CUDA option and shows a clear reason when there is no NVIDIA
GPU, the driver is older than R580, or the architecture needs R620+.

## Getting started

1. Install InferHearth and launch it.
2. Open **Settings** and note the model directory (or point it at the folder that holds
   your GGUF files).
3. Copy one or more `.gguf` files into that folder and press **Scan models** on the
   **Models** screen.
4. Open **Deployments**, choose the model, service type and runtime, then press **Start**.
5. When the status turns **Running**, use the built-in chat panel or call the endpoint
   shown on the deployment detail screen.

The first launch creates:

```text
Windows: %LOCALAPPDATA%\InferHearth\
macOS:   ~/Library/Application Support/InferHearth/
  models/        <- put .gguf files here
  configs/
  logs/
    deployments/
  cache/
  database/inferhearth.db
```

See the [user guide](docs/user-guide.md) for a screen-by-screen walkthrough.

## Using the API

When a deployment is running, InferHearth exposes an endpoint and the model alias shown
on the deployment detail screen. The `model` value is the alias derived from the model
file name (for example `inferhearth-qwen2-5-7b-instruct`); the deployment detail screen and
`GET /v1/models` both show it.

### Chat

```powershell
curl http://127.0.0.1:8080/v1/chat/completions `
  -H "Content-Type: application/json" `
  -d '{"model":"inferhearth-<model-slug>","messages":[{"role":"user","content":"Hello!"}]}'
```

### Embedding

```powershell
curl http://127.0.0.1:8080/v1/embeddings `
  -H "Content-Type: application/json" `
  -d '{"model":"inferhearth-<model-slug>","input":"Hello from InferHearth"}'
```

### Rerank

```powershell
curl http://127.0.0.1:8080/rerank `
  -H "Content-Type: application/json" `
  -d '{"query":"What is machine learning?","documents":["A machine is physical.","Machine learning learns from data."]}'
```

If API-key authentication is enabled, add:

```text
-H "Authorization: Bearer <your-key>"
```

Full endpoint list, streaming, error shapes and SDK examples:
[API reference](docs/api.md).

## Integrations

InferHearth speaks the OpenAI HTTP API, so any client that accepts a custom base URL
works; nothing needs to be configured inside InferHearth.

| Client | Configuration |
| --- | --- |
| OpenAI Python SDK | `OpenAI(base_url="http://127.0.0.1:8080/v1", api_key="<key or any string>")` |
| OpenAI JS SDK | `new OpenAI({ baseURL: "http://127.0.0.1:8080/v1", apiKey: "<key or any string>" })` |
| LangChain / LlamaIndex | OpenAI-compatible chat model pointed at the same base URL |
| AnythingLLM, Open WebUI, LibreChat and similar | Custom OpenAI-compatible provider |
| curl / HTTP tooling | Call the endpoint directly (see above) |

Embedding and rerank deployments expose `/v1/embeddings` and `/rerank`; those endpoints are
not interchangeable with chat. See the [API reference](docs/api.md) for request and
response details.

## Project structure

```text
src/                         React 19 + TypeScript UI
  app/                       Router and Zustand stores
  components/                Layout, common UI, model/deployment components
  pages/                     Overview, Models, Deployments, Settings
  services/                  Typed Tauri command wrappers
  i18n/                      English/Chinese dictionaries
src-tauri/
  src/commands/              Tauri IPC commands
  src/core/                  Hardware, GGUF, model, runtime, process, deployment,
                             monitoring, chat and security managers
  src/database/              SQLite schema and queries
  resources/runtime/llama.cpp/  Bundled CPU/CUDA/Vulkan/Metal runtime + manifest
  tauri.macos.conf.json        macOS DMG bundle config
  Entitlements.plist           Hardened-runtime entitlements for bundled dylibs
docs/                        Architecture, development, API, user guide, tests
scripts/fetch-runtime.ps1    Verified pinned Windows runtime downloader
scripts/fetch-runtime-macos.sh  Verified pinned macOS arm64 runtime downloader
scripts/build-dmg-macos.sh   Headless-safe macOS .app + DMG packager
website/                     Official static website (landing + download)
```

## Development

```powershell
# Windows
pnpm install
pnpm runtime:fetch      # pinned CPU, CUDA and Vulkan runtimes
pnpm tauri dev
```

```bash
# macOS (Apple Silicon)
pnpm install
pnpm runtime:fetch:macos   # pinned macOS arm64 Metal runtime, ~30 MiB installed
pnpm tauri dev
```

`pnpm check` type-checks, `pnpm test:rust` runs the Rust unit tests. See
[Development](docs/development.md) for the toolchain, debugging and data layouts.

## Build the installers

Windows:

```powershell
pnpm runtime:fetch      # pinned runtime archives
pnpm test:rust          # unit tests
pnpm build              # TypeScript + Vite production build
pnpm tauri build        # NSIS installer
```

Output:

```text
src-tauri\target\release\bundle\nsis\InferHearth_1.1.0_x64-setup.exe
```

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

Output:

```text
src-tauri/target/release/bundle/dmg/InferHearth_1.1.0_aarch64.dmg
```

`pnpm build:macos` builds `InferHearth.app`, ad-hoc signs it (or uses
`APPLE_SIGNING_IDENTITY`), and creates the DMG with `hdiutil` so it also works on
headless/CI Macs. `tauri.macos.conf.json` provides the bundle metadata and entitlements.
The DMG is unsigned unless
`APPLE_SIGNING_IDENTITY` (and, for distribution, notarization credentials) are set;
see [Runtime packaging](docs/runtime-packaging.md) for signing notes.

The installers bundle the runtime and third-party license files. Model weights are
**not** bundled. Build artifacts stay out of the repository: pushing a `v*` tag builds the
Windows and macOS installers in CI and publishes them to GitHub Releases
([`release.yml`](.github/workflows/release.yml)). The tag must match the version in
`package.json`, `Cargo.toml` and `tauri.conf.json`.

`THIRD_PARTY_LICENSES.md` contains the full license text of every bundled Rust crate and
frontend production dependency, and is shown in Settings → Licenses. Regenerate it with
`pnpm licenses:generate` after changing dependencies; the Rust half requires
`cargo install cargo-about --locked --features cli`.

## Security notes

- llama-server binds to `127.0.0.1` by default. Choosing `0.0.0.0` shows a warning.
- API keys are generated automatically when authentication is enabled, encrypted at rest
  with Windows DPAPI or the macOS Keychain-backed AES-256-GCM key, and never included in
  normal deployment payloads. An explicit “Copy API key” action decrypts one for the
  clipboard only.
- All filesystem/process operations go through Rust commands; the frontend has no shell
  or raw filesystem access.
- Only processes carrying InferHearth's unique `--alias inferhearth-<slug>` marker are
  considered for orphan cleanup.

Report a vulnerability privately through GitHub Security Advisories — see
[SECURITY.md](SECURITY.md).

## FAQ

**Does InferHearth download models?**
No. It scans a folder you control and only manages GGUF files you place there.

**Does it need internet access?**
No. The installed app makes no outbound requests; the runtime archives are fetched at
development/build time only.

**Can I run several models at once?**
Yes. Each deployment is an independent process with its own port, logs and API key,
limited by your RAM/VRAM.

**Which quantization formats work?**
Any GGUF that the bundled llama.cpp build can load. Multi-shard models are grouped
automatically; a missing shard marks the model **incomplete** and blocks starting it.

**Windows shows a SmartScreen warning.**
The installers are not code-signed yet. Choose **More info → Run anyway**, or build from
source. On macOS use **right-click → Open** on first launch.

**The port is already in use.**
Pick another port (1024–65535); new deployments choose a free port automatically.

**Where are the logs?**
`logs/app.log` and `logs/deployments/*.log` under the platform data directory, plus the
**Logs** tab on each deployment.

More in [Troubleshooting](docs/troubleshooting.md).

## Roadmap

Planned, not promised:

- Code signing and notarization for the Windows and macOS installers.
- In-app model download/import helpers.
- Per-service VRAM budgeting before launch.
- More runtimes in addition to llama.cpp.
- Additional UI languages.

The full history and current limitations are tracked in the
[changelog](CHANGELOG.md) and the issue tracker.

## 1.1 limitations

- Windows x64 and Apple Silicon macOS only. Intel Macs are not supported.
- llama.cpp is the only runtime.
- GPU acceleration uses CUDA, Vulkan or Metal. On Windows, NVIDIA prefers CUDA when the
  driver supports it and otherwise falls back to Vulkan; AMD and Intel GPUs use Vulkan.
  ROCm, SYCL and CUDA on macOS are not bundled. Machines without a usable Vulkan 1.2+
  driver fall back to the CPU runtime.
- Multiple services are supported, but the host machine's RAM/VRAM is the practical
  limit; InferHearth does not pre-flight a full VRAM budget across all services.
- No model download marketplace, training, RAG or agents.
- Closing InferHearth stops managed services by default. If you disable that setting,
  a leftover service is cleaned up on the next launch.
- Only one InferHearth instance can run; launching it again focuses the existing window.

## Documentation

- [User guide](docs/user-guide.md)
- [API reference](docs/api.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Architecture](docs/architecture.md)
- [Development](docs/development.md)
- [Runtime packaging](docs/runtime-packaging.md)
- [GPU and driver compatibility](docs/gpu-compatibility.md)
- [Testing and acceptance](docs/testing.md)
- [Changelog](CHANGELOG.md)
- [Third-party licenses](THIRD_PARTY_LICENSES.md)

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first — it
covers the toolchain, the UI rules in [DESIGN.md](DESIGN.md), the checks CI runs, and the
commit conventions. This project follows the
[Contributor Covenant](CODE_OF_CONDUCT.md) code of conduct.

## License

InferHearth is released under the MIT License. See [LICENSE](LICENSE).
llama.cpp is MIT-licensed; see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

## Website

The official site lives in [`website/`](website/README.md) — a dependency-free static site
with English and Chinese landing pages and a download page.

```powershell
npx serve website
```

Deployment is handled by [`.github/workflows/deploy-website.yml`](.github/workflows/deploy-website.yml)
(GitHub Pages). The download page's primary button points at the repository's latest
GitHub Release; update the `REPO` constant in `website/main.js` if the repository moves.
