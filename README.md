<h1>
  <img src="website/assets/logo.svg" width="48" height="48" align="texttop" alt="InferHearth logo" />
  InferHearth
</h1>

**Local LLM deployment platform for Windows and Apple Silicon macOS — llama.cpp without
the command line.**

**English** | [简体中文](README.zh-CN.md)

InferHearth (炉边) is a Tauri 2 desktop app that finds the GGUF models on your disk,
launches bundled `llama-server` processes from a visual form, monitors them, and exposes an
OpenAI-compatible API with a built-in streaming chat client. Everything runs locally.

![status](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64%20%7C%20macOS%20Apple%20Silicon-0078D4)
![tauri](https://img.shields.io/badge/Tauri-2-24C8DB)
![runtime](https://img.shields.io/badge/llama.cpp-b13098-55F0C7)
![license](https://img.shields.io/badge/license-MIT-green)

> [Repository](https://github.com/SkyeYu785/InferHearth) ·
> [Website](https://skyeu785.github.io/InferHearth/) · 中文名：**炉边**

## Download

Grab the latest installer from [GitHub Releases](https://github.com/SkyeYu785/InferHearth/releases/latest):

| Platform | Artifact | Size | Bundled runtime |
| --- | --- | --- | --- |
| Windows 10/11 x64 | `InferHearth_<version>_x64-setup.exe` | ~595 MiB | CPU, CUDA 13.5, Vulkan |
| macOS 11+ Apple Silicon | `InferHearth_<version>_aarch64.dmg` | ~17 MiB | Metal, CPU |

Every installer includes its runtime and third-party license files. Model weights are
**not** bundled: InferHearth manages GGUF files that already exist on your disk. The macOS
build is ad-hoc signed only, so the first launch needs **right-click → Open**.

## Quick start

1. Install InferHearth and launch it.
2. Open **Settings** and check the model directory (or point it at the folder that holds
   your GGUF files).
3. Copy one or more `.gguf` files into that folder and press **Scan models** on the
   **Models** screen.
4. Open **Deployments**, choose the model, service type and runtime, then press **Start**.
5. When the status turns **Running**, use the built-in chat panel or call the endpoint shown
   on the deployment detail screen.

The first launch creates:

```text
Windows: %LOCALAPPDATA%\InferHearth\
macOS:   ~/Library/Application Support/InferHearth/
  models/                  <- put .gguf files here
  logs/                    app.log and per-deployment logs
  database/inferhearth.db
```

Screen-by-screen walkthrough: [user guide](docs/user-guide.md).

## What it does

- **Bundled llama.cpp** — pinned **b13098**: CPU, CUDA 13.5 and Vulkan on Windows, Metal and
  CPU on Apple Silicon. No separate runtime install, no Python or Docker.
- **Model library** — scans your folder, parses GGUF metadata, groups multi-shard models and
  blocks incomplete sets from starting.
- **Chat, embedding and rerank services** — one deployment form per service type, with
  context, GPU layers, threads, batch size, Flash Attention and KV-cache controls.
- **Real process management** — start/stop/restart, per-service logs, health checks with
  startup probes, crash handling and orphan cleanup. On Windows each service is tied to a
  job object, so it dies with the app.
- **Live monitoring** — CPU/RAM plus GPU utilization and memory from `nvidia-smi` or the
  Windows GPU performance counters, and Metal utilization with unified memory on macOS.
  Values the driver cannot provide are shown as **N/A**, never fabricated.
- **OpenAI-compatible API** — `/v1/chat/completions`, `/v1/embeddings` and `/rerank`, with a
  port and API key per service and several services running at once.
- **Built-in chat** — streaming, stop generation, per-request reasoning toggle, context
  gauge, first-token latency and measured throughput.
- **Desktop behaviour** — bilingual UI (English / 简体中文), dark and light themes, tray,
  single-instance launch, and confirmation before stopping running services.

## Requirements

- **Windows 10/11 x64** with the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)
  (included in current Windows 10/11 images).
- **macOS 11 Big Sur or newer on Apple Silicon** (M1 and later); Intel Macs are not
  supported.
- To build from source: Node.js 20+, pnpm 10+, Rust 1.80+, and on Windows Visual Studio Build
  Tools with the **Desktop development with C++** workload.

| Vendor | Bundled acceleration |
| --- | --- |
| NVIDIA | CUDA 13.5 (driver R580+), Vulkan |
| AMD, Intel | Vulkan (no ROCm or SYCL) |
| Apple Silicon | Metal |
| No usable GPU backend | CPU |

InferHearth enumerates adapters, checks the driver branch and compute capability, disables
backends that cannot run and shows the reason. Full matrices, the R580/R620 rules and
per-architecture notes: [GPU and driver compatibility](docs/gpu-compatibility.md).

## API

Each running deployment exposes its own host and port plus a model alias derived from the
file name (for example `inferhearth-qwen2-5-7b-instruct`); both are shown on the deployment
detail screen and in `GET /v1/models`.

```powershell
curl http://127.0.0.1:8080/v1/chat/completions `
  -H "Content-Type: application/json" `
  -d '{"model":"inferhearth-<model-slug>","messages":[{"role":"user","content":"Hello!"}]}'
```

Embedding and rerank deployments serve `/v1/embeddings` and `/rerank` instead; the endpoint
types are not interchangeable. With API-key authentication enabled, add
`-H "Authorization: Bearer <key>"`.

Any client that accepts a custom OpenAI base URL works — the OpenAI Python and JS SDKs,
LangChain, LlamaIndex, Open WebUI, LibreChat, AnythingLLM — by pointing it at
`http://127.0.0.1:8080/v1`. Endpoints, streaming, error shapes and SDK examples:
[API reference](docs/api.md).

## Privacy and offline use

- **No accounts, no telemetry, no cloud.** Nothing about your usage, crashes or models is
  sent anywhere.
- **No outbound requests.** The app talks only to the `llama-server` processes it starts;
  the pinned runtime archives are downloaded by build scripts, never by the installed app.
- **Local storage only.** Models, configuration, keys, logs and the SQLite database stay
  under the platform data directory, and uninstalling does not delete your GGUF files.
- **You supply the models.** InferHearth never downloads weights.
- Data can leave the machine only if you bind a service to `0.0.0.0` (the app warns you) or
  point your own client at a remote host.

## Security

- Services bind to `127.0.0.1` by default; choosing `0.0.0.0` shows a warning.
- API keys are generated automatically, encrypted at rest (DPAPI on Windows, Keychain-backed
  AES-256-GCM on macOS) and handed to `llama-server` through a short-lived file, never on the
  command line or in logs.
- All filesystem and process work happens in Rust; the frontend has no shell or raw
  filesystem access.

Report a vulnerability privately through GitHub Security Advisories — see
[SECURITY.md](SECURITY.md).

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
pnpm runtime:fetch:macos
pnpm tauri dev
```

`pnpm check` type-checks and `pnpm test:rust` runs the Rust unit tests. Toolchain, debugging,
installer builds and the repository layout: [Development](docs/development.md),
[Architecture](docs/architecture.md) and [Runtime packaging](docs/runtime-packaging.md).

## Roadmap

Planned, not promised: code signing and notarization, in-app model download and import,
per-service VRAM budgeting before launch, more runtimes, more UI languages.

## Current limitations

- Windows x64 and Apple Silicon macOS only; Intel Macs are not supported.
- llama.cpp is the only runtime. CUDA and Vulkan on Windows and Metal on macOS are bundled;
  ROCm and SYCL are not.
- Several services can run at once, but the host's RAM/VRAM is the practical limit;
  InferHearth does not pre-flight a VRAM budget across services.
- No model marketplace, training, RAG or agents.
- One instance per machine; launching again focuses the existing window. Closing stops
  managed services by default, and any leftover is cleaned up on the next launch.

## Documentation

- [User guide](docs/user-guide.md)
- [API reference](docs/api.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Architecture](docs/architecture.md)
- [Development](docs/development.md)
- [Runtime packaging](docs/runtime-packaging.md)
- [GPU and driver compatibility](docs/gpu-compatibility.md)
- [Testing and acceptance](docs/testing.md)
- [Screenshots](docs/screenshots)
- [Changelog](CHANGELOG.md)
- [Third-party licenses](THIRD_PARTY_LICENSES.md)
- [Website sources](website/README.md)

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first — it
covers the toolchain, the UI rules in [DESIGN.md](DESIGN.md), the checks CI runs, and the
commit conventions. This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md)
code of conduct.

## License

InferHearth is released under the MIT License. See [LICENSE](LICENSE).
llama.cpp is MIT-licensed; see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
