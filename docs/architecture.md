# Architecture

InferHearth 1.1 is a desktop application: a React webview and a Rust core inside a single
Tauri 2 process, plus one or more managed `llama-server` child processes
(`llama-server.exe` on Windows, `llama-server` on macOS). A single-instance plugin
guarantees only one InferHearth backend runs; a second launch focuses the existing
window.

```text
React 19 + TypeScript
        │  typed Tauri commands / events
        ▼
Tauri IPC
        ▼
Rust Core
├── HardwareManager      sysinfo + platform probes (WMI/nvidia-smi or system_profiler)
├── ModelManager         scan, group shards, import, delete
├── GgufParser           header + metadata parser with safety limits
├── RuntimeManager       bundled CPU/CUDA/Vulkan/Metal inspection and validation
├── DeploymentManager    validation, argument generation, lifecycle orchestration
├── ProcessManager       child process, logs, health, status events
├── MonitorManager       1-second process/GPU metrics loop
├── ChatManager          cancellation flags for streaming chat
└── Database (SQLite)    models, ignored_models, deployments, app_settings
        ▼
llama-server  (CPU/CUDA/Vulkan on Windows, CPU/Metal on macOS, pinned b13098)
        ▼
http://127.0.0.1:<port>   OpenAI-compatible API
```

## Repository layout

```text
src/                           React 19 + TypeScript UI
  app/                         router and Zustand stores
  components/                  layout, common UI, model/deployment components
  pages/                       Overview, Models, Deployments, Settings
  services/                    typed Tauri command wrappers
  i18n/                        English and Chinese dictionaries
src-tauri/
  src/commands/                Tauri IPC commands
  src/core/                    hardware, GGUF, model, runtime, process, deployment,
                               monitoring, chat and security managers
  src/database/                SQLite schema and queries
  resources/runtime/llama.cpp/ bundled CPU/CUDA/Vulkan/Metal runtime + manifest
  tauri.macos.conf.json        macOS DMG bundle config
  Entitlements.plist           hardened-runtime entitlements for bundled dylibs
docs/                          architecture, development, API, user guide, tests
scripts/                       verified runtime downloaders and the macOS DMG packager
website/                       static landing and download site
```

## Frontend

- **React Router** (`HashRouter`) with Overview, Models, Deployments, Deployment detail
  and Settings.
- **Zustand** stores hold server state (`useAppStore`) and transient toasts.
- **Tailwind CSS 4** with semantic CSS variables for dark/light themes.
- Typed service wrappers in `src/services` are the only place that calls
  `invoke()`; UI components never touch system APIs directly.
- Backend events are registered once in `useBackendEvents`:
  `deployment-status-changed`, `deployment-metrics`, `deployment-log`,
  `deployment-config-changed`, `deployment-deleted`, `models-changed`,
  `model-scan-progress`, `model-import-progress`, `hardware-info-updated`,
  `runtime-info-updated`, `settings-changed`, `app-ready`.
- The chat stream uses a Tauri `Channel<ChatEvent>`; the frontend never receives the
  stored API key.

## Rust core boundaries

Each manager owns a single concern:

| Module | Responsibility | Must not |
| --- | --- | --- |
| `hardware_manager` | Detect CPU/RAM/GPU/CUDA/Metal, device class, adapter type, driver branch and compute capability | Spawn inference |
| `gguf_parser` | Validate header, read selected metadata | Decide deployment validity alone |
| `model_manager` | Scan/group/import/delete files | Launch processes |
| `runtime_manager` | Locate/validate bundled builds, estimate GPU layers | Manage deployments |
| `deployment_manager` | Validate config, build argument arrays, orchestrate start/stop | Read stdout directly |
| `process_manager` | Spawn child, pipes, health, log files, status events | Build CLI arguments |
| `monitor_manager` | Emit CPU/RAM/GPU metrics; per-process VRAM via nvidia-smi on Windows, device-wide utilization/unified memory via ioreg on macOS | Persist history |
| `chat_manager` | Track cancellation per deployment | Proxy HTTP |

## Model scanning

1. Walk the configured model directory (depth ≤ 8), filter `.gguf` case-insensitively,
   skip `mmproj-*` projectors.
2. Parse shard names `prefix-00001-of-00003.gguf`. Group by parent directory + prefix.
3. Validate shard continuity, totals and duplicates. Missing shards produce an
   **incomplete** model that is visible but cannot be started.
4. Parse the first shard's GGUF header and selected metadata. A valid header with
   unreadable metadata is still deployable and surfaces a warning.
5. Upsert records keyed by the first shard path; prune records under the scan root that
   disappeared. Records removed by the user go to `ignored_models` so they do not
   reappear on the next scan.

## Deployment lifecycle

```text
Stopped ──start──▶ Starting ──/health 200──▶ Running
   ▲                   │                        │
   │                   │ timeout 300s           │ 5 failed health checks
   │                   ▼                        ▼
   └──── Stopping ◀── Failed ◀─────────────────┘
```

Start sequence:

1. Validate deployment, model record, shard files and GGUF status.
2. Validate the selected bundled runtime (files, dependencies, executable).
3. On CUDA, confirm the cached hardware detection reports a usable NVIDIA GPU; on Metal,
   confirm the Apple Silicon GPU is available.
4. Bind-test the configured host/port.
5. Decrypt the API key with DPAPI (Windows) or the Keychain-backed AES-GCM key (macOS)
   and write a short-lived key file.
6. Build an argument **vec** (never a shell string), spawn `llama-server` (hidden
   console window on Windows), pipe stdout/stderr.
7. Record PID in SQLite, emit status, start stdout/stderr reader threads.
8. Poll `GET /health` every second. On success, fetch `/props` for the actual context
   size, delete the key file and emit **Running**.
9. A monitor thread calls `try_wait()` every 250 ms. Unexpected exits become **Failed**
   with the exit code; user-requested exits become **Stopped**.

Only one managed server per deployment may be active, but multiple deployments can run
at the same time. Each process is keyed by deployment ID and has its own port, log file,
API key and metrics stream. New deployments choose a free port automatically.

### Orphan handling

PIDs are persisted in `deployments.last_pid`. On startup, WMI (Windows) or `sysinfo`
(macOS) is queried for llama-server command lines. A process is killed only when its
command line contains the unique `--alias inferhearth-<slug>` marker. PIDs are then
cleared.
This avoids harming manually launched llama.cpp servers. On Windows every child is also
assigned to a job object, so the OS terminates it even if InferHearth crashes or is
force-killed.

## Monitoring

`monitor_manager` emits CPU and RAM for the host and for each running service. On Windows,
GPU utilization and memory come from `nvidia-smi` on NVIDIA adapters and from the Windows GPU
performance counters (the source behind Task Manager) on Intel and AMD adapters, including
integrated GPUs, which report their shared-memory working set because dedicated usage alone
is near zero. Per-process VRAM is used when the driver exposes it, otherwise device-wide
VRAM. macOS reports device-wide utilization and in-use unified memory from the AGX driver
via `ioreg`, holding the last non-zero reading for three consecutive samples to avoid
0%/peak flicker; per-process GPU attribution is not available there. Anything that cannot
be measured is reported as **N/A** instead of being estimated.

## Service types

Each deployment has a `service_type` persisted in SQLite:

| Type | llama-server flag | Primary endpoint | UI test panel |
| --- | --- | --- | --- |
| `chat` | — (user `-c`) | `POST /v1/chat/completions` | Streaming chat |
| `embedding` | `--embeddings` (no `-c`) | `POST /v1/embeddings` | Vector dimension/preview |
| `rerank` | `--reranking` (no `-c`) | `POST /rerank` (fallback `/v1/rerank`) | Ranked relevance scores |

Embedding and rerank context is fixed by the model GGUF metadata. InferHearth deliberately
does not pass `-c` for these service types, so llama.cpp uses the model's native context;
the UI displays it read-only. Chat deployments keep a user-configurable context.

After `/health` succeeds, an embedding/rerank deployment performs a small capability
probe against its actual endpoint before being marked Running. This catches reranker
models used as embedding models (for example
`Pooling type 'none' is not OAI compatible`) and marks the deployment Failed with a clear
error instead of leaving a healthy-but-unusable process.

Chat completion requests are rejected for non-chat deployments. Embedding and rerank
tests are proxied through Rust commands so the frontend never reads the API key.

## Single instance

`tauri-plugin-single-instance` is registered before all other plugins. If a second
InferHearth process starts, it exits immediately and the existing window is restored,
unminimized and focused. This prevents duplicate databases, duplicate managed
`llama-server` processes and competing runtime state.

## Tray and window close

InferHearth keeps a system-tray icon. The close button is intercepted:

| `close_behavior` | Behavior |
| --- | --- |
| `ask` (default) | Show a dialog: Minimize to tray / Quit and stop services / Cancel |
| `tray` | Hide the window; services continue in the background |
| `quit` | Quit directly if idle; if services are running, ask before stopping and exiting |

The first close can persist the choice with “Remember my choice”. Settings exposes the
same three options at any time. The tray menu provides “Show InferHearth” and “Quit
InferHearth”; tray quit also requests confirmation when services are running. The close
dialog always reports how many inference services are currently running. Tray menu
labels are localized and update immediately when the UI language changes.

## API key handling

- Creation/update encrypts the key with Windows DPAPI, or AES-256-GCM with a random key
  stored in the macOS login Keychain. Enabling API-key auth generates a
  strong random key on the backend; the form never asks the user to type one.
- Existing keys are preserved when editing unrelated settings. Disabling authentication
  removes the stored key; enabling it again generates a new key.
- The plaintext is never included in normal deployment payloads; the UI normally only
  sees `apiKeySet`. An explicit “Copy API key” command decrypts it for the clipboard.
- Before launch, the key is written to the platform data directory
  (`%LOCALAPPDATA%\InferHearth` or `~/Library/Application Support/InferHearth`) under
  `cache/api-keys/<id>.key` and passed via `--api-key-file`. The file is deleted as soon as the health check
  passes, or when the process exits.
- log lines are additionally scrubbed for the key value.

## SQLite

```sql
models(id, name, path UNIQUE, format, size, architecture, parameter_size,
       quantization, shard_count, status, created_at, updated_at)
ignored_models(path PRIMARY KEY, created_at)
deployments(id, name, model_id, runtime_type, runtime_version, service_type, host, port,
            context_size, gpu_layers, threads, batch_size, flash_attention,
            api_key_enabled, api_key_encrypted BLOB, last_pid,
            created_at, updated_at)
app_settings(key PRIMARY KEY, value, updated_at)
```

Runtime state is intentionally **not** stored as truth in SQLite. Every launch
re-validates processes and the filesystem.

## Events and payloads

All payloads are camelCase. See `src-tauri/src/models.rs` for the exact structs.

| Event | Payload |
| --- | --- |
| `deployment-status-changed` | deployment id + runtime status/pid/health/error |
| `deployment-metrics` | CPU, RAM, device GPU utilization, per-process or device-wide VRAM, system memory |
| `deployment-log` | deployment id, timestamp, stream, line |
| `deployment-config-changed` | full `DeploymentView` |
| `deployment-deleted` | deployment id string |
| `models-changed` | `Model[]` |
| `model-scan-progress` | phase/current/total/message |
| `model-import-progress` | file name/copied bytes/total/percent |
| `hardware-info-updated` | `SystemInfo` |
| `runtime-info-updated` | `RuntimeInfo` |
| `settings-changed` | `AppSettings` |
| `app-ready` | pinned runtime version |

## Platform decisions

- Tauri 2 rather than Electron (smaller runtime, native IPC, Rust core).
- `std::process::Child` for inference processes, Tokio for async HTTP and timers.
- `rusqlite` with bundled SQLite; WAL journal mode.
- `sysinfo` for CPU/RAM/process metrics; `nvidia-smi`/WMI for NVIDIA metrics and GPU
  enumeration on Windows; `system_profiler` and `sysctl` for Apple GPU/Metal and Mac
  model detection.
- Runtime files live in the install directory (`Program Files` or the `.app` bundle) and
  are never modified by the app. Logs, config and models live under `%LOCALAPPDATA%` on
  Windows and `~/Library/Application Support` on macOS.
