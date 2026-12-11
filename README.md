# InferHearth

**Local LLM deployment platform for Windows and Apple Silicon macOS — llama.cpp without
the command line.**

InferHearth is a Tauri 2 desktop application that discovers local GGUF models, configures
and launches bundled `llama-server` processes, monitors them, serves an
OpenAI-compatible API, and provides a built-in streaming chat client.

![status](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64%20%7C%20macOS%20Apple%20Silicon-0078D4)
![tauri](https://img.shields.io/badge/Tauri-2-24C8DB)
![runtime](https://img.shields.io/badge/llama.cpp-b13098-55F0C7)
![license](https://img.shields.io/badge/license-MIT-green)
![github](https://img.shields.io/badge/github-SkyeYu785%2FInferHearth-181717)

> Repository: [SkyeYu785/InferHearth](https://github.com/SkyeYu785/InferHearth)

> 中文名：**炉边** · Local inference, by your hearth.

## Website

The official site lives in [`website/`](website/README.md) — a dependency-free static site
with English and Chinese landing pages and a download page.

```powershell
npx serve website
```

Deployment is handled by [`.github/workflows/deploy-website.yml`](.github/workflows/deploy-website.yml)
(GitHub Pages). The download page's primary button points at the repository's latest
GitHub Release; update the `REPO` constant in `website/main.js` if the repository moves.

---

## What V1.0 does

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
  Flash Attention, API key.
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
  avoid 0%/peak flicker; per-process GPU attribution is not available
- **Chat** — streamed through a Rust-side proxy to `/v1/chat/completions`, with stop
  generation, first-token latency and measured token throughput.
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

More in [`docs/screenshots/`](docs/screenshots) (model metadata). Chinese UI variants use
the `.zh.png` suffix.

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

## Quick start (development)

Windows:

```powershell
pnpm install
pnpm runtime:fetch      # pinned CPU + CUDA runtime, ~840 MiB installed
pnpm tauri dev
```

macOS (Apple Silicon):

```bash
pnpm install
pnpm runtime:fetch:macos   # pinned macOS arm64 Metal runtime, ~30 MiB installed
pnpm tauri dev
```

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

Copy a GGUF file into the model directory shown in Settings, click **Scan models**, then
create a deployment and press **Start**.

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
src-tauri\target\release\bundle\nsis\InferHearth_1.0.0_x64-setup.exe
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
src-tauri/target/release/bundle/dmg/InferHearth_1.0.0_aarch64.dmg
```

`pnpm build:macos` builds `InferHearth.app`, ad-hoc signs it (or uses
`APPLE_SIGNING_IDENTITY`), and creates the DMG with `hdiutil` so it also works on
headless/CI Macs. `tauri.macos.conf.json` provides the bundle metadata and entitlements.
The DMG is unsigned unless
`APPLE_SIGNING_IDENTITY` (and, for distribution, notarization credentials) are set;
see [Runtime packaging](docs/runtime-packaging.md) for signing notes.

The installers bundle the runtime and third-party license files. Model weights are
**not** bundled. Build artifacts stay out of the repository; installers are distributed
manually.

`THIRD_PARTY_LICENSES.md` contains the full license text of every bundled Rust crate and
frontend production dependency, and is shown in Settings → Licenses. Regenerate it with
`pnpm licenses:generate` after changing dependencies; the Rust half requires
`cargo install cargo-about --locked --features cli`.

## Using the API

When a deployment is running, InferHearth exposes an endpoint and the model alias shown
on the deployment detail screen.

### Chat

```powershell
curl http://127.0.0.1:8080/v1/chat/completions `
  -H "Content-Type: application/json" `
  -d '{"model":"inferhearth-<deployment-id>","messages":[{"role":"user","content":"Hello!"}]}'
```

### Embedding

```powershell
curl http://127.0.0.1:8080/v1/embeddings `
  -H "Content-Type: application/json" `
  -d '{"model":"inferhearth-<deployment-id>","input":"Hello from InferHearth"}'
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
  resources/runtime/llama.cpp/  Bundled CPU/CUDA/Metal runtime + manifest
  tauri.macos.conf.json        macOS DMG bundle config
  Entitlements.plist           Hardened-runtime entitlements for bundled dylibs
docs/                        Architecture, development, runtime packaging, tests
scripts/fetch-runtime.ps1    Verified pinned Windows runtime downloader
scripts/fetch-runtime-macos.sh  Verified pinned macOS arm64 runtime downloader
scripts/build-dmg-macos.sh   Headless-safe macOS .app + DMG packager
website/                     Official static website (landing + download)
```

## Security notes

- llama-server binds to `127.0.0.1` by default. Choosing `0.0.0.0` shows a warning.
- API keys are generated automatically when authentication is enabled, encrypted at rest
  with Windows DPAPI or the macOS Keychain-backed AES-256-GCM key, and never included in
  normal deployment payloads. An explicit “Copy API key” action decrypts one for the
  clipboard only.
- All filesystem/process operations go through Rust commands; the frontend has no shell
  or raw filesystem access.
- Only processes carrying InferHearth's unique `--alias inferhearth-<id>` marker are
  considered for orphan cleanup.

## V1.0 limitations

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

- [Architecture](docs/architecture.md)
- [Development](docs/development.md)
- [Runtime packaging](docs/runtime-packaging.md)
- [GPU and driver compatibility](docs/gpu-compatibility.md)
- [Testing and acceptance](docs/testing.md)
- [Third-party licenses](THIRD_PARTY_LICENSES.md)

## License

InferHearth is released under the MIT License. See [LICENSE](LICENSE).
llama.cpp is MIT-licensed; see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
