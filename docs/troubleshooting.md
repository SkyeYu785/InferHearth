# Troubleshooting

Start with the log files — most failures are explained there:

| Platform | Logs |
| --- | --- |
| Windows | `%LOCALAPPDATA%\InferHearth\logs\app.log` and `logs\deployments\*.log` |
| macOS | `~/Library/Application Support/InferHearth/logs/app.log` and `logs/deployments/*.log` |

`app.log` records application events (scans, runtime validation, lifecycle). Each
deployment writes to its own `logs/deployments/<id>.log` and mirrors the same output in the
**Logs** tab of the deployment detail screen.

- [Installation and launch](#installation-and-launch)
- [Models](#models)
- [Starting a service](#starting-a-service)
- [GPU and runtime problems](#gpu-and-runtime-problems)
- [Memory and performance](#memory-and-performance)
- [API and connectivity](#api-and-connectivity)
- [Tray, shutdown and orphan processes](#tray-shutdown-and-orphan-processes)
- [Reset, upgrade and uninstall](#reset-upgrade-and-uninstall)
- [Common questions](#common-questions)

## Installation and launch

### Windows shows “Windows protected your PC”

The installer is not code-signed yet. Choose **More info → Run anyway**. Verify the
download came from the official [releases page](https://github.com/SkyeYu785/InferHearth/releases)
before bypassing the warning.

### The installer fails when choosing a custom folder

The Windows installer runs per user. The target folder must be writable by the current
user without elevation. Install to the default location or pick a folder under your user
profile.

### The window is blank or does not appear

- Confirm the WebView2 Runtime is installed (Windows 10/11 images normally include it).
  Install it from Microsoft if missing.
- A second launch only focuses the existing window; check the tray and the taskbar.
- If the window stays blank, check `logs/app.log` for a backend start failure.

### macOS says the app is damaged or cannot be opened

The DMG is ad-hoc signed only. Right-click the app and choose **Open**, then confirm. If
macOS still refuses, clear the quarantine attribute:

```bash
xattr -dr com.apple.quarantine /Applications/InferHearth.app
```

Only do this for a build you obtained from the official releases page.

### “Runtime missing” in Settings

The bundled runtime was not installed with the app, or the installation is incomplete.
Reinstall InferHearth. In a development checkout, run `pnpm runtime:fetch` (Windows) or
`pnpm runtime:fetch:macos`, then press **Validate** again.

## Models

### A model never appears in the library

- Confirm the file is inside the directory shown in Settings → Model library and ends in
  `.gguf` (case-insensitive).
- Press **Scan models**; the scan covers subdirectories up to 8 levels deep.
- Check **Hidden models** — a model removed with **Remove from library** stays hidden until
  restored.
- Files named `mmproj-*` are projector files and are skipped by design.

### The model is marked Incomplete

A multi-shard model is missing one or more shards, or the shard numbering is inconsistent.
Restore every file of the set (`…-00001-of-0000N.gguf`) in the same folder, then rescan. An
incomplete model is listed but cannot be started.

### The model shows a metadata warning or parse error

The GGUF header is valid but some metadata could not be read (warning) or the header itself
is malformed (error). A warning still allows starting the model; a parse error does not.
Re-download the model if the file is truncated.

### Memory estimates look wrong

Estimates are derived from GGUF metadata and the selected runtime. They are guidance, not a
guarantee — actual usage depends on the context size, KV cache type, batch size and driver
overheads.

## Starting a service

### Status goes from Starting to Failed

Open the deployment's **Logs** tab. Typical causes:

| Log hint | Meaning |
| --- | --- |
| `port_unavailable` / address in use | Another process owns the port; pick another |
| `model_incomplete` | See above |
| `Pooling type 'none' is not OAI compatible` | A reranker model was deployed as **Embedding**, or the model cannot serve that endpoint |
| CUDA/Vulkan/Metal library errors | Runtime or driver problem; see the next section |
| Allocation failure | The configuration does not fit in RAM/VRAM; see memory |

Startup waits for `/health` and then runs a capability probe: chat deployments send a
one-token completion, embedding and rerank deployments send a real request to their own
endpoint. A process that answers `/health` but fails the probe is marked **Failed**, which
is intentional — llama.cpp keeps serving after a failed warmup compute.

### The service stops by itself

Check the log for the exit code and the last lines before termination. Common causes are
out-of-memory kills by the OS and driver resets. If InferHearth itself was closed, the
service was stopped as part of the close behavior.

## GPU and runtime problems

### CUDA is disabled in the deployment form

InferHearth disables CUDA and shows the reason when:

- There is no NVIDIA GPU, or the adapter is not driven by NVIDIA.
- The driver is older than **R580** (the hard minimum for CUDA 13.x).
- The GPU architecture needs R620+ for PTX JIT (Turing, A100/H100) and the installed
  driver is older.

Use **Vulkan** in the first two cases and for drivers in the R580–R615 range on Turing or
data-center parts.

### Vulkan is unavailable

The graphics driver does not expose a Vulkan 1.2 device, or the Vulkan runtime files are
missing. Update the GPU driver; on a development checkout run
`pnpm runtime:fetch -Runtime vulkan`. Without Vulkan, use the CPU runtime.

### Metal is unavailable

Metal requires Apple Silicon and the bundled macOS runtime. Run
`pnpm runtime:fetch:macos` in a development checkout and press **Validate**. Intel Macs are
not supported.

### GPU utilization or VRAM shows N/A

Only measurements the driver actually exposes are shown.

- On Windows, NVIDIA figures come from `nvidia-smi`, AMD/Intel from the Windows GPU
  performance counters. If the counters are unavailable, the panel shows **N/A**.
- Integrated GPUs report their shared-memory working set; dedicated usage alone is near
  zero and would be misleading.
- On macOS, utilization and unified memory are device-wide; per-process GPU memory is not
  available, so the per-service GPU memory figure is N/A.

### The service runs but is much slower than expected

- Confirm the runtime: the deployment must not be on **CPU** when a GPU backend is
  available.
- Raise **GPU layers** (or set **Auto**) so fewer layers stay on the CPU.
- Keep **KV cache in VRAM** on unless you need the memory back for a longer context.
- Check whether another running service is competing for VRAM.

## Memory and performance

### The model does not fit

In order of impact:

1. Lower **GPU layers** until the model fits, or switch to a smaller quantization
   (Q4_K_M before Q8_0).
2. Set **KV cache type** to `q8_0` (about half the KV memory) with Flash Attention on Auto.
3. Turn **KV cache in VRAM** off to move the KV cache to system memory.
4. Reduce the chat **Context size**.
5. For MoE models, lowering **GPU layers** keeps expert weights in system memory
   (`--n-cpu-moe`); the estimate applies this automatically when the model does not fit.

InferHearth does not pre-flight a VRAM budget across services; the host machine's total
RAM/VRAM is the practical limit.

### Long prompts fail

Exceeding the context window returns a `400` from the server. Lower the prompt size or
raise **Context size** for chat deployments; embedding and rerank context is fixed by the
model.

## API and connectivity

### Connection refused

The deployment is stopped or has crashed. Check the status and the logs.

### 401 Unauthorized

Authentication is enabled and the request is missing `Authorization: Bearer <key>` or uses
the wrong key. Copy the current key from the deployment detail screen (**Copy API key**).
Changing the key requires stopping the service first.

### 404 on an endpoint

Each deployment exposes only its own service type: chat uses `/v1/chat/completions`,
embedding `/v1/embeddings`, rerank `/rerank` (with `/v1/rerank` as an alias). A chat
deployment does not serve embeddings.

### Another machine cannot reach the API

The default listen host is `127.0.0.1`, which is local-only by design. Binding `0.0.0.0`
exposes the API to the network — the UI warns before saving — and you should then enable an
API key and use a trusted network. Also check the host firewall.

## Tray, shutdown and orphan processes

### Closing the window did not quit

The close behavior is set to **Minimize to tray** (or the “remember my choice” option was
used). Quit from the tray menu or change the setting in Settings → Application behavior.

### A leftover service is still running

If **Stop services when InferHearth closes** is disabled, a service can outlive the app.
Launch InferHearth again: startup cleanup terminates only `llama-server` processes whose
command line carries the matching `--alias inferhearth-<slug>` marker, so manually started
servers are never touched.

### The tray icon is missing

Windows keeps new tray icons in the overflow area; drag it out to pin it. The icon is
recreated on the next launch.

## Reset, upgrade and uninstall

### Reset application state

Quit InferHearth, then delete the data directory:

- Windows: `%LOCALAPPDATA%\InferHearth`
- macOS: `~/Library/Application Support/InferHearth`

This removes the database, settings, logs and **the `models/` folder** — move GGUF files out
first if you want to keep them. The bundled runtime lives with the installation and is not
affected.

### Upgrade

Install the newer package over the existing one. The data directory, deployments, encrypted
API keys and logs are preserved. Stop running services before upgrading.

### Uninstall

Uninstall from Windows Settings → Apps, or move the macOS app to the Trash. Uninstalling does
not delete the data directory; remove it manually if you want a clean slate. Model files
inside `models/` are not removed by the uninstaller.

## Common questions

### Does InferHearth download models?

No. It scans a folder you control and only manages GGUF files you place there; there is no
model marketplace and no in-app download.

### Does it need internet access?

No. The installed app makes no outbound requests, collects no telemetry and requires no
account. See [Privacy and offline use](../README.md#privacy-and-offline-use).

### Can I run several models at once?

Yes. Every deployment is an independent process with its own port, log file, API key and
metrics. The practical limit is the host's RAM/VRAM — see
[Memory and performance](#memory-and-performance).

### Which quantization formats work?

Any GGUF the bundled llama.cpp build can load. Multi-shard models are grouped automatically;
a missing shard marks the model **Incomplete** and blocks starting it.
