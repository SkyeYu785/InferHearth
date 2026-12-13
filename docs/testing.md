# Testing and Acceptance

## Automated tests

```bash
pnpm check                         # TypeScript type-check
pnpm build                         # production frontend build
pnpm test:rust                     # Rust unit tests
cargo check --manifest-path src-tauri/Cargo.toml
```

Rust unit tests cover:

| Test | Purpose |
| --- | --- |
| `gguf_parser::parses_header_and_metadata` | Header, architecture, file type→quantization, parameter count, layer metadata |
| `gguf_parser::rejects_non_gguf_file` | Invalid magic is rejected |
| `gguf_parser::keeps_header_when_metadata_is_truncated` | Unreadable metadata does not invalidate a good header |
| `gguf_parser::infers_from_filename_as_fallback` | Filename fallback is display-only |
| `model_manager::groups_shards_into_one_candidate` | 3 shards become one model |
| `model_manager::detects_missing_shard` | Missing shard is incomplete |
| `model_manager::keeps_single_model_separate` | Single files remain separate |
| `deployment_manager::builds_independent_arguments` | Argument array, no shell string, key file flag |
| `deployment_manager::cpu_uses_zero_gpu_layers` | CPU uses `-ngl 0` |
| `deployment_manager::metal_uses_gpu_layers` | Metal uses the same `-ngl` path as CUDA |
| `hardware_manager::classifies_mac_hardware_models` | MacBook / Mac mini / desktop classification |
| `hardware_manager::detects_apple_silicon_metal` | macOS system info includes Metal and reports CUDA unavailable |
| `security::aes_gcm_round_trip` (macOS) | Keychain-backed AES-256-GCM encryption round-trip |
| `deployment_manager::embedding_service_enables_embedding_endpoint` | Embedding adds `--embeddings` and omits `-c` |
| `deployment_manager::rerank_service_enables_rerank_endpoint` | Rerank adds `--reranking` and omits `-c` |
| `deployment_manager::rejects_hostnames_other_than_localhost` | Host validation |
| `database::migrates_legacy_deployments_without_service_type` | Existing V1 databases gain `service_type='chat'` |
| `security::dpapi_round_trip` (Windows) / `aes_gcm_round_trip` (macOS) | API-key encryption; randomized ciphertext |
| `hardware_manager` tests | Hardware detection, CUDA version parsing and driver major parsing |
| `hardware_manager::enforces_r580_driver_minimum` | CUDA 13.x is rejected below R580 |
| `hardware_manager::accepts_r580_minor_version_compatibility` | CUDA 13.x is allowed on R580–R615 for native architectures |
| `hardware_manager::warns_for_ptx_only_architectures_before_r620` | PTX-only GPUs get a compatibility warning below R620 |
| `hardware_manager::classifies_device_form_factors` | Laptop / desktop / mini PC classification from WMI chassis data |
| `runtime_manager::manifest_declares_macos_required_files` | macOS runtime manifest lists llama-server and Metal dylibs |
| `runtime_manager::bundled_macos_runtime_is_available` | Installed Metal/CPU runtime validates and reports its version |
| `hardware_manager::classifies_integrated_and_discrete_gpus` | NVIDIA, Intel and AMD adapter classification |

## Real runtime smoke test (performed)

Environment: Windows 11 x64 build 26300, NVIDIA GeForce RTX 4060 8 GB,
driver 610.60, CUDA 13.0 driver API.

> The tables below record the b12921 smoke test. After upgrading to b13098, the
> Windows CPU/CUDA `--version` output and all archive SHA-256 hashes were re-verified;
> the macOS binary was installed from the verified archive but not re-run here.

Model: `stories260K.gguf` (1.18 MB) placed in
`%LOCALAPPDATA%\InferHearth\models`.

| Check | Result |
| --- | --- |
| CPU `llama-server.exe --version` | `version: 1.1.0-dev (build 12921, commit 08dc1cea9)` |
| CPU server health `GET /health` | `{"status":"ok"}` within 0.5 s |
| CPU `POST /v1/chat/completions` | Returned choices + usage (44 prompt / 16 completion tokens) |
| CUDA `llama-server.exe -ngl all` | Loaded `ggml-cuda.dll`, `cudart64_13.dll`, `cublasLt64_13.dll`; health OK |
| CUDA chat completion | Returned text and timings; 196 tok/s prompt eval on tiny model |
| Embedding service | BGE Small, native context 512, `/v1/embeddings` returned 384-d vectors; no `-c` passed |
| Rerank service | BGE reranker, `/rerank` returned relevance scores; no `-c` passed |
| Incompatible embedding | Reranker used as embedding produced `Pooling type 'none' is not OAI compatible`; deployment marked Failed |
| Runtime archives SHA-256 | Verified (see `docs/runtime-packaging.md`) |
| Shard grouping | Unit-tested with synthetic 3-shard files |

> The tiny test model is intentionally **not** shipped with InferHearth.

### macOS Apple Silicon smoke test (performed)

Environment: macOS 15.8, Apple M1 Pro, arm64. Runtime installed with
`pnpm runtime:fetch:macos` into `src-tauri/resources/runtime/llama.cpp/metal`.

| Check | Result |
| --- | --- |
| `llama-server --version` (macOS arm64) | `version: 1.1.0-dev (build 12921, commit 08dc1cea9)` |
| `llama-server --list-devices` | `MTL0: Apple M1 Pro (10922 MiB, 10922 MiB free)` + `BLAS: Accelerate` |
| `otool -L` dependencies | All `@rpath` libraries resolve from the runtime directory |
| Metal backend present | `libggml-metal.dylib` loaded; Metal 3 reported by `system_profiler` |
| GPU metrics on macOS | `ioreg -r -c AGXAccelerator` reports `Device Utilization %` and `In use system memory`; monitor fills the GPU/unified-memory tiles and hardware detection fills GPU utilization |
| Utilization smoothing | A single 0% sample after a non-zero reading is held for three polls before showing idle |
| `RuntimeManager` bundled-runtime test | Metal and CPU builds both available; version parsed from `--version` |
| Keychain encryption | `security` round-trip stores/reads the AES key; AES-GCM round-trip test passes |
| CPU deployment | `-ngl 0` uses the same universal build |
| Metal deployment | `-ngl auto` / numeric layers |
| macOS DMG | `pnpm build:macos` produced a 16.8 MiB arm64 DMG; `hdiutil verify` and `codesign --verify --deep --strict` pass |
| DMG SHA-256 | `a05c7f9af7346691783a05e3050b139ca3a92626737e08e9da08f1a10f7e85cb` |

## V1.0 acceptance checklist

| # | Item | Expected | Verification |
| --- | --- | --- | --- |
| 01 | Install | NSIS installs and launches | **Passed** — silent install to a temp directory, app launched; reinstall over existing installation also passed |
| 02 | Data directories | `%LOCALAPPDATA%\InferHearth` created | **Passed** |
| 03 | Hardware detection | OS/CPU/RAM/GPU/driver shown | **Passed** — i5-14400F, 31.7 GiB, RTX 4060, driver 610.60, CUDA 13.3 |
| 04 | Runtime check | CPU/CUDA status and validation | **Passed** — both bundled builds available |
| 05 | Model scan | GGUF discovered after startup/scan | **Passed** — `stories260K.gguf` discovered on launch |
| 06 | Multi-shard | One model, correct shard count | Unit-tested with synthetic shard sets |
| 07 | Import | File picker streams file into model dir | **Passed** — backend import copied an external GGUF, scanned it, then deleted it |
| 08 | Parameters | Valid llama-server args generated | **Passed** — CPU `-ngl 0`, CUDA `-ngl all/auto`, key file flag |
| 09 | Start | Process starts, health passes, status Running | **Passed** — CPU and CUDA, real `/health` |
| 10 | Stop | Process exits, port released, status Stopped | **Passed** |
| 11 | Errors | Clear message shown, not a silent failure | Error paths implemented; e.g. port/runtime/model validation |
| 12 | Health check | Running only after `/health` 200 | **Passed** — `/props` context also read (2,048) |
| 13 | API | OpenAI-compatible response | **Passed** — `/v1/models`, `/v1/chat/completions`, usage |
| 14 | Chat | Streaming, stop, token stats | **Passed** — 2 ms first token, tok/s, stop returned partial output |
| 15 | Exit cleanup | Managed server stops with app | **Passed** — window close removed managed llama-server |
| 16 | Installer runtime | CPU/CUDA files present after install | **Passed** — installed `llama-server.exe`, `ggml-cuda.dll`, CUDA DLLs |
| 17 | API key | DPAPI at rest, key file handoff, 401/200 | **Passed** — key absent from command line, key file deleted after health |
| 18 | Uninstall | Removes installed executables/resources | **Passed** — silent uninstall removed the app |
| 19 | Orphan recovery | Force-killed app leaves a managed server; next launch removes it only by alias | **Passed** — alias-tagged process was killed; three unrelated user llama-server processes were untouched |
| 20 | Embedding service | `--embeddings`, `/v1/embeddings` returns vectors | **Passed** — BGE Small, 384 dimensions, tokens returned |
| 21 | Rerank service | `--reranking`, `/rerank` returns relevance scores | **Passed** — Jina Reranker Tiny, sorted scores |
| 22 | Multiple services | Independent concurrent services, ports and stop/start | **Passed** — embedding + rerank + chat ran simultaneously on 8080/8081/8082; stopping one left the others running |
| 23 | Single instance | Second launch exits and focuses existing window | **Passed** — second process exited with code 0; only one application process remained |
| 24 | Service type migration | Existing deployments become chat services | **Passed** — unit test on legacy SQLite schema |
| 25 | Fixed embedding context | Embedding/rerank context cannot be overridden by the user | **Passed** — request `1234` was normalized to the GGUF native `512`; llama-server was started without `-c` |
| 26 | Endpoint capability probe | Unusable embedding/rerank services are not reported Running | **Passed** — reranker-as-embedding failed with the pooling error; valid BGE Small reached Running and returned a 384-d embedding |
| 27 | Embedding dimension | Show GGUF `n_embd` on service card/detail | **Passed** — bge-m3 embedding shows 1024 dim; API returned 1024-d vectors |
| 28 | Logs page | Opening logs does not crash when log state is empty | **Passed** — fixed Zustand selector returning a new empty array; logs page renders |
| 29 | First close prompt | Ask minimize/quit, allow “remember my choice” | **Passed** — prompt showed, remember+tray hid window and persisted `close_behavior=tray` |
| 30 | Running service warning | Close/quit reports running service count | **Passed** — dialog reported “1 inference service(s) are running” |
| 31 | Tray quit / quit action | Quit stops managed services and exits | **Passed** — quit command stopped the service and terminated the app |
| 32 | WebView2 shutdown warning | No `Chrome_WidgetWin_0 / 1412` log on quit | **Passed** — window is closed before `app.exit(0)`; warning no longer emitted |
| 33 | Copy saved API key | Copy key from deployment detail without restarting | **Passed** — DPAPI decrypt/copy returned the exact saved key; no service restart needed |
| 34 | Auto-generated API key | Enabling auth generates a random key; edits preserve it; disabling clears it | **Passed** — 77-char `sk-inferhearth-…` key generated, preserved on edit, cleared on disable |
| 35 | Tray menu language | Tray labels follow the UI language | **Passed** — menu rebuilt on `language` change; English and Chinese labels |

Windows installer produced: `InferHearth_1.0.0_x64-setup.exe` (594.46 MiB), including
both runtimes.

macOS Apple Silicon DMG produced: `InferHearth_1.0.0_aarch64.dmg` (16.8 MiB), including
the pinned Metal runtime. It is ad-hoc signed and not notarized.

## Manual E2E script

1. `pnpm runtime:fetch` (Windows) or `pnpm runtime:fetch:macos` (macOS)
2. `pnpm tauri dev`
3. Confirm Overview shows CPU/GPU information, the device class (laptop / desktop /
   mini PC), every detected adapter with vendor and integrated/discrete label, and
   “CPU Runtime available”.
4. Copy a GGUF model into the displayed model directory.
5. Models → Scan. Verify one card (shard sets show a shard badge).
6. Open model details and verify metadata, path, shard list.
7. Deployments → New deployment. Select the model.
8. Keep CPU, port 8080, context 8192. Create.
9. Start. Watch status progress Starting → Running.
10. Open chat, ask a question. Verify streaming text and token stats.
11. Copy the API URL; run the displayed curl command.
12. Open Logs; verify llama-server output and auto-scroll.
13. Stop the deployment; verify status Stopped and no process remains.
14. Repeat with CUDA and Vulkan on Windows if the GPUs are available, or Metal on Apple
    Silicon.
15. On an Intel/AMD-only Windows machine, verify the Vulkan option is enabled and the CUDA
    option is disabled; on macOS verify the Metal option is selected by default and the
    CPU option still works.
16. Verify a Vulkan deployment starts with `--device Vulkan0` and that the Overview card
    reports the Vulkan device and its memory.
16. Close InferHearth; verify no managed `llama-server` / `llama-server.exe` remains.

## Security checks

- API key is absent from `deployments` command line (check Process Explorer after start).
- API key is not present in log files.
- `api-keys/*.key` disappears after the health check succeeds.
- `0.0.0.0` shows the network exposure warning.
- Deleting a model file requires confirmation and does not touch other files.
- Deleting a model record keeps the files and hides the record (restorable).
- A manually launched `llama-server` / `llama-server.exe` not carrying the InferHearth
  alias is never killed.
- On macOS, the Keychain item `io.inferhearth.desktop` / `api-key-encryption-v1` exists
  after enabling API-key auth, and the database blob is not plaintext.

## Performance/limits

- Model import streams in 1 MiB chunks; RAM usage stays flat for multi-GB files.
- Metrics refresh every second for every active deployment.
- Logs keep the last 2,000 lines in memory and read the last 4 MiB from disk.
- Multiple inference servers can run concurrently; each needs its own port and sufficient
  RAM/VRAM. Per-process VRAM is read from nvidia-smi compute apps where supported.
- Startup health timeout: 300 seconds.

## Known gaps in V1.0

- No automated UI-level test (Tauri webview); manual E2E is required.
- Clean-VM testing should be repeated on a fresh Windows installation, an Intel/AMD-only
  machine validating Vulkan, a laptop or mini PC (integrated + optional NVIDIA Optimus
  GPU), and a clean Apple Silicon Mac.
- Token throughput comes from llama.cpp timings/usage when available; otherwise N/A.
- Context **usage** is not exposed by llama-server, so it is not shown; only context size.
- Per-process VRAM is read from `nvidia-smi --query-compute-apps`; on some WDDM drivers
  this returns `[N/A]`, in which case InferHearth falls back to device-wide VRAM usage and
  labels it as device memory.
- Multi-shard models are covered by unit tests but should also be exercised with a real
  large model during release QA.
