# User Guide

This guide walks through InferHearth screen by screen. For installation problems see
[Troubleshooting](troubleshooting.md); for HTTP details see the [API reference](api.md).

- [First run](#first-run)
- [Window shell](#window-shell)
- [Overview](#overview)
- [Models](#models)
- [Deployments](#deployments)
- [Deployment detail](#deployment-detail)
- [Chat panel](#chat-panel)
- [Embedding and rerank test panels](#embedding-and-rerank-test-panels)
- [Settings](#settings)
- [Tray and close behavior](#tray-and-close-behavior)
- [Data directories and reset](#data-directories-and-reset)

## First run

1. Run the installer (`InferHearth_1.1.0_x64-setup.exe` on Windows,
   `InferHearth_1.1.0_aarch64.dmg` on macOS). The Windows installer installs per user and
   does not require administrator rights.
2. On macOS, the first launch needs **right-click → Open** because the DMG is ad-hoc
   signed only.
3. InferHearth creates its data directory, copies in nothing else, and opens the
   **Overview** screen. No account, sign-in or network access is required.
4. Put at least one `.gguf` file in the model directory (`models/` inside the data
   directory) — or point Settings at the folder where your models already live — then press
   **Scan models**.

Model weights are never bundled or downloaded by the app.

## Window shell

- The sidebar switches between **Overview**, **Models**, **Deployments** and **Settings**
  and shows how many services are currently running.
- The title bar area shows the current screen and its primary action; each screen has at
  most one primary action.
- The UI language (English / 简体中文) and theme (system / light / dark) are set in
  Settings and apply immediately.
- A second launch focuses the existing window instead of starting a new instance.

## Overview

The landing screen answers three questions at a glance.

**Hardware** — processor and core/thread count, system memory, and each detected GPU with
its utilization, memory and driver. On Windows every adapter is listed, labelled
integrated or discrete, and the host is classified as laptop, desktop or mini PC. On
Apple Silicon the GPU shows its Metal family, GPU-utilization and unified memory.
Values that cannot be measured are shown as **N/A** rather than guessed.

**Running services** — one row per active service with its model, runtime, port, uptime
and live CPU/GPU figures. **Create deployment** and **View deployments** lead to the same
screen as the sidebar entry.

**Model library** — the model count plus the most recent models, with the time of the last
detection.

## Models

The library lists every GGUF file under the model directory, discovered by scanning:

- Subdirectories are scanned (up to 8 levels); `mmproj-*` projector files are skipped.
- Multi-shard models (`prefix-00001-of-00003.gguf`) are grouped into a single entry.
- A missing shard marks the model **Incomplete**; it stays visible but cannot be started.
- Unreadable metadata still yields a deployable entry with a metadata warning.
- Models removed with **Remove from library** are remembered in the **Hidden models**
  section and do not reappear on the next scan. **Restore** brings them back.

Toolbar actions: **Search**, **Filter** (by status and by service type compatibility),
**Sort** (name, size, recently added) and **Scan models**.

Each row opens **Model details**: parameters, architecture, quantization, shard count and
size, GGUF version, tensor count, metadata entries, native context, layer count, embedding
dimension and attention heads, plus MoE expert counts when present. From the details you
can **Show file** in the OS file manager, **Remove from library** (keeps the file) or
**Delete from disk** (permanent, confirmed).

## Deployments

The list shows every saved configuration — the saved thing is a *deployment* (推理服务);
starting it creates a *service* (运行实例). Each card shows the model, service type,
runtime, port, status and quick actions for the selected deployment.

### Create or edit a deployment

| Field | Meaning |
| --- | --- |
| Service type | **Chat** (`/v1/chat/completions`), **Embedding** (`/v1/embeddings`) or **Rerank** (`/rerank`) |
| Model | GGUF model to load; the list is filtered to models that look compatible with the chosen type |
| Deployment name | Shown in the list and used as the alias fallback when the model name has no usable characters |
| Runtime | **CPU**, **CUDA**, **Vulkan** or **Metal**, depending on what the machine and the bundled runtime support |
| Listen host | `127.0.0.1` (local only, default) or `0.0.0.0` (network; a warning is shown) |
| Port | 1024–65535; the form starts from a free port |
| Context size | Chat only. Embedding and rerank use the model's native context, shown read-only |
| GPU layers | Number of layers offloaded to the GPU, or **Auto**. CPU deployments force 0 |
| CPU threads | Worker threads passed to llama-server |
| Batch size | Prompt batch size, 512 is a safe default |
| Flash attention | **Auto**, **On** or **Off**; quantized KV cache requires Auto or On |
| KV cache type | `f16` (lossless), `q8_0` (about half the KV memory) or `q4_0` (smallest) |
| KV cache in VRAM | On keeps the KV cache on the GPU; off (`-nkvo`) moves it to system memory |
| Require API key | Generates a random key automatically; copy it later from the detail screen |

While editing, the form estimates memory use for the selected model, runtime and GPU, and
offers **Recommend layers** for the detected VRAM. Invalid combinations are blocked with a
reason instead of being saved.

Starting a deployment walks through: validation → runtime validation → port bind test →
spawn `llama-server` → poll `/health` → capability probe → **Running**. A failure leaves
the deployment **Failed** with the reason on the detail screen and the server output in the
log.

Available actions depend on status: **Start**, **Stop** and **Restart**. Editing an API
key or port requires the service to be stopped.

## Deployment detail

The detail screen is organized around the selected deployment:

**Overview** — status, model, runtime, endpoint and API key controls, uptime, **Live
metrics** (CPU, RAM, GPU utilization and VRAM, refreshed every second), **Configuration**
summary, and the endpoint block with the base URL and OpenAI model alias. Use **Copy** on
the base URL or alias, and **Copy API key** when authentication is enabled.

**Chat** (chat deployments) or **API test** (embedding/rerank deployments) — see below.

**Logs** — the process stdout/stderr stream, line by line, with the active session's log
file. Logs persist per deployment under `logs/deployments/`.

## Chat panel

The chat tab streams replies through the Rust backend, so the API key never reaches the
frontend.

- **Enter** sends, **Shift+Enter** inserts a new line.
- **Stop** aborts generation; the partial reply stays readable.
- The header shows the context size and a gauge of the used context; **Output limit** caps
  the tokens of one reply inside that window.
- **Reasoning** toggles chain-of-thought for models that support it, per request, without
  restarting the service. Thinking output is shown separately from the answer.
- After each reply: first-token latency, measured throughput, input/output token counts
  and KV-cache hit rate.
- **Clear chat** discards the transcript for that deployment after confirmation. Sessions
  live in memory and survive navigation but not an application restart.

If the deployment is not running, the panel explains how to start it.

## Embedding and rerank test panels

**Embedding test** sends text to `/v1/embeddings` and shows the dimension, token count and
the first values of the returned vector. Use it to confirm a model produces the vector size
your application expects.

**Rerank test** takes a query and one document per line (up to 100 documents), calls
`/rerank`, and lists the documents ordered by relevance score.

Both panels require the service to be running; they run through Rust commands, so they work
with API-key authentication enabled without exposing the key.

## Settings

| Section | Contents |
| --- | --- |
| Model library | Current model directory, **Change directory** (system folder picker) |
| llama.cpp Runtime | Pinned llama.cpp version plus per-backend availability and **Validate** for CPU, CUDA, Vulkan and Metal |
| Application behavior | **Stop services when InferHearth closes**, language (Follow system / English / 简体中文), theme (Follow system / Dark / Light), close button behavior |
| Licenses | InferHearth's MIT license and the bundled third-party license inventory |

Runtime validation checks that the files and shared libraries for a backend are present and
callable, and reports missing files or missing dependencies.

## Tray and close behavior

The tray icon keeps InferHearth reachable while the window is hidden:

| Close behavior | Result |
| --- | --- |
| Ask every time (default) | A dialog offers **Minimize to tray**, **Quit and stop services** or cancel, with a “remember my choice” option |
| Minimize to tray | The window hides; running services keep serving |
| Quit and stop services | The app exits; running services are stopped first |

If services are running, the dialog states how many will be stopped. The tray menu provides
**Show InferHearth** and **Quit InferHearth** and follows the UI language. With **Stop
services when InferHearth closes** disabled, a service left behind is cleaned up on the next
launch by matching its `inferhearth-` process alias.

## Data directories and reset

| Platform | Path |
| --- | --- |
| Windows | `%LOCALAPPDATA%\InferHearth` |
| macOS | `~/Library/Application Support/InferHearth` |

```text
InferHearth/
  models/                   your GGUF files
  configs/                  reserved
  logs/app.log              application events
  logs/deployments/*.log    per-deployment llama-server output
  cache/api-keys/*.key      short-lived API key handoff files
  database/inferhearth.db   SQLite: models, deployments, settings
```

To reset the application state, quit InferHearth and delete the data directory. Model files
inside `models/` are deleted with it; move them out first if you want to keep them. The
bundled runtime lives inside the installation and is not affected.
