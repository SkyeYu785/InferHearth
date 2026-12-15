# Runtime Packaging

InferHearth bundles a **fixed** llama.cpp runtime on both platforms:

- Windows x64: CPU, CUDA 13.5 and Vulkan builds (`llama-server.exe` + DLLs).
- macOS Apple Silicon: the universal arm64 build with the Metal and CPU backends
  (`llama-server` + dylibs).

Never use `latest`.

## Pinned build

| Item | Value |
| --- | --- |
| Project | [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp) |
| Release | **b13098** (2026-12-09) |
| Version string | `1.1.1-dev (build 13098, commit 7b9a6d7ec)` |
| License | MIT |

Archives:

| Build | Archive | SHA-256 | Size |
| --- | --- | --- | --- |
| CPU (Windows) | `llama-b13098-bin-win-cpu-x64.zip` | `EDB9BEA2C1365F09508DBE6E1090E31C20BA4C3AF64540494DA4BEF56B120283` | 25.6 MB |
| CUDA 13.5 (Windows) | `llama-b13098-bin-win-cuda-13.5-x64.zip` | `520E94044CAA2FCD6C90C962C9BD0053DD2D32B617115E20254CEDB43D184105` | 224.5 MB |
| CUDA runtime DLLs (Windows) | `cudart-llama-bin-win-cuda-13.5-x64.zip` | `C2BF4CC202BFBAAA7A0B75F5082457C3811326947BB216059B72839D844E9CBA` | 426.3 MB |
| Vulkan (Windows) | `llama-b13098-bin-win-vulkan-x64.zip` | `5DB8455B6047FC7A17524B5244C9E1F5A3855BFEFF9E889A4C4B7EEB37EA4A95` | 36.9 MB |
| Universal arm64 (macOS) | `llama-b13098-bin-macos-arm64.tar.gz` | `2a67bba7a36e5be7a5ce371c7b78e6825ea11fc65e5c6d660bc57e7b8e4a087c` | 17.2 MB |

Source: <https://github.com/ggml-org/llama.cpp/releases/tag/b13098>

## Installation layout

```text
src-tauri/resources/runtime/llama.cpp/
  manifest.json
  cpu/
    llama-server.exe
    llama-server-impl.dll
    llama-common.dll
    llama.dll
    mtmd.dll
    ggml.dll
    ggml-base.dll
    ggml-cpu-*.dll
    libomp.dll
    LICENSE-LLVM-OpenMP
  cuda/
    (all CPU files)
    ggml-cuda.dll
    cudart64_13.dll
    cublas64_13.dll
    cublasLt64_13.dll
  vulkan/
    (all CPU files)
    ggml-vulkan.dll
```

Only the files required by `llama-server.exe` are installed. The official archives also
contain `llama-cli`, `llama-bench`, `llama-connect`, `ggml-rpc` and their implementation
DLLs; `scripts/fetch-runtime.ps1` skips them. This keeps the installer and antivirus
surface smaller without changing the server's capabilities.

`llama-server.exe` is a thin launcher. It still requires `llama-server-impl.dll`,
`llama-common.dll`, `llama.dll`, `mtmd.dll`, `ggml.dll`, `ggml-base.dll`, the
architecture-specific `ggml-cpu-*.dll` backends and `libomp.dll`. The CUDA build adds
`ggml-cuda.dll` plus the three CUDA runtime DLLs. The Vulkan build adds
`ggml-vulkan.dll` and relies on the Vulkan loader (`vulkan-1.dll`) that the graphics
driver installs into `System32`; the loader is never redistributed.

`cudart-llama-bin-win-cuda-13.5-x64.zip` contains only the CUDA runtime DLLs; both
archives are merged into `cuda/`. Installed size is about 47 MiB for CPU, 792 MiB for
CUDA (dominated by `cublasLt64_13.dll` and `ggml-cuda.dll`) and 89 MiB for Vulkan
(dominated by `ggml-vulkan.dll`).

### macOS layout

```text
src-tauri/resources/runtime/llama.cpp/
  metal/
    llama-server
    libllama-server-impl.dylib
    libllama-common.1.dylib
    libllama.1.dylib, libmtmd.1.dylib
    libggml.1.dylib, libggml-base.1.dylib
    libggml-cpu.1.dylib, libggml-metal.1.dylib, libggml-blas.1.dylib,
    libggml-rpc.1.dylib
    LICENSE-llama.cpp
```

`llama-server` loads the libraries through `@rpath/@loader_path` using the
major-versioned names shown above, so they must remain in the same directory. The fetch
script copies each real dylib once under its `.1.dylib` name instead of installing the
archive's three symlink aliases (which Tauri would materialise as full copies). There is
deliberately one
shared `metal/` directory: the macOS build contains both the Metal and CPU backends, and
a CPU deployment is the same executable launched with `-ngl 0`. This avoids shipping the
~32 MiB runtime twice. Metal shaders are embedded in `libggml-metal.dylib`; no `.metallib`
file is needed at runtime.

The macOS archive is Apple Silicon (arm64) only and requires macOS 11 or newer. Intel
Macs are rejected at build time and at runtime.

## Reproduce

Windows:

```powershell
pnpm runtime:fetch                       # CPU + CUDA + Vulkan
pnpm runtime:fetch -Runtime cpu          # CPU only
pnpm runtime:fetch -Runtime cuda         # CUDA only
pnpm runtime:fetch -Runtime vulkan       # Vulkan only
pnpm runtime:fetch -Force                # reinstall
```

macOS:

```bash
pnpm runtime:fetch:macos           # Metal/CPU universal build
bash scripts/fetch-runtime-macos.sh --force   # reinstall after deleting .runtime-cache
```

The Windows script:

1. Downloads into `.runtime-cache/`.
2. Verifies SHA-256 before extraction (refuses unverified files).
3. Extracts the archives and copies only the server runtime files into the runtime
   directories.
4. Confirms `llama-server.exe`, the common DLLs, the CPU backend and, for CUDA, the CUDA
   runtime DLLs exist; for Vulkan it confirms `ggml-vulkan.dll`.
5. Prints `llama-server --version` for each build.

The macOS script verifies the SHA-256, copies only the server libraries, re-signs every
Mach-O image ad-hoc with `codesign --force --sign -`, and prints
`llama-server --version`. The ad-hoc signature is required on Apple Silicon and lets the
runtime load inside a signed `.app` bundle.

> The archives are intentionally not committed to source control (see `.gitignore`).
> Run the platform runtime script after cloning. The installer build requires it.

## Runtime validation in the app

`RuntimeManager` static-checks required files and patterns, then (on demand and before
start) executes `llama-server --version` (hidden console on Windows). A runtime is
`available` only when all common files and the backend patterns are present.

Vulkan has one extra check: hardware detection runs the bundled Vulkan
`llama-server --list-devices` and parses lines such as
`Vulkan0: NVIDIA GeForce RTX 4060 (7956 MiB, 7188 MiB free)`. That both proves the
driver can initialize the backend and yields the device index and memory the app uses
for GPU-layer estimates and the `--device Vulkan{n}` launch argument. If the Vulkan
loader (`vulkan-1.dll`) or a usable device is missing, the Vulkan runtime is reported
unavailable and deployments fall back to CPU.

On Windows, the CPU runtime is always required; CUDA and Vulkan are optional for users
without a compatible GPU. On macOS, the shared `metal/` build provides both the CPU and
Metal runtimes; Metal is optional only in the sense that CPU deployments can run without
GPU layers.

## macOS bundle, signing and notarization

- `src-tauri/tauri.macos.conf.json` sets `bundle.targets = ["dmg"]`,
  `minimumSystemVersion = "11.0"` and the DMG layout.
- `src-tauri/Entitlements.plist` enables `com.apple.security.cs.disable-library-validation`
  (the bundled dylibs are not Developer ID signed individually) and
  `com.apple.security.cs.allow-jit` (ggml-metal compiles shaders at runtime).
- A local `pnpm build:macos` produces the `.app` and an ad-hoc/unsigned DMG. The script
  uses `hdiutil` instead of Tauri's Finder/AppleScript DMG layout so it works on
  headless/CI Macs. The DMG runs locally, but Gatekeeper requires right-click → Open on
  other machines.
- For distribution, set `APPLE_SIGNING_IDENTITY` and notarize the `.app`/DMG. The
  runtime dylibs are ad-hoc signed by `scripts/fetch-runtime-macos.sh`; the
  library-validation entitlement is what allows them to load in the notarized app.
- The build is `aarch64-apple-darwin` only. Do not publish a universal or x64 DMG.

## CUDA and drivers

- The app bundles the **CUDA runtime libraries**, not the NVIDIA display driver.
- The user must have a compatible NVIDIA driver. At startup, `nvidia-smi` is queried for
  the driver version, CUDA version and compute capability.
- CUDA 13.x requires **NVIDIA driver R580 or newer**. R580–R615 use CUDA minor version
  compatibility; the CUDA 13.5 PTX fallback needs R620+.
- The pinned build has native kernels for compute capabilities `8.6`, `8.9`, `10.3`,
  `12.0` and `12.1`. Other NVIDIA architectures rely on PTX JIT and need R620+.
- If CUDA runtime files are missing or the driver is older than R580, deployment
  creation remains possible but starting a CUDA deployment returns a clear error and
  suggests the CPU runtime.
- Do not assume every GGUF/model combination supports Flash Attention; llama.cpp may
  downgrade it automatically, and the Logs tab will show the warning.

## Vulkan and drivers

- The Vulkan build is the cross-vendor option for **NVIDIA, AMD and Intel** GPUs. It
  needs a Vulkan 1.2+ capable graphics driver. Every current NVIDIA, AMD and Intel
  Windows driver installs the Vulkan loader into `System32`; the app checks for
  `vulkan-1.dll` and falls back to CPU when it is missing.
- The app pins one Vulkan device per deployment. On laptops with an integrated GPU plus
  a discrete GPU, it selects the device with the most free memory and passes
  `--device Vulkan{n}`; both adapters remain visible on the hardware panel.
- Vulkan memory figures are aligned with the operating system: for NVIDIA adapters the
  app uses `nvidia-smi` (the same dedicated-VRAM source as the NVIDIA app and Task
  Manager); for a single AMD/Intel adapter it uses the Windows GPU performance counters
  (`Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory`). The Vulkan
  `--list-devices` memory budget is only the fallback and drives device selection.
- CUDA remains the preferred backend when both CUDA and Vulkan are usable on an NVIDIA
  GPU; Vulkan is the fallback for AMD/Intel and for NVIDIA systems whose driver is too
  old for the bundled CUDA 13.5 runtime.
- GPU utilization monitoring uses `nvidia-smi` on NVIDIA adapters and the Windows GPU
  performance counters on AMD and Intel adapters, including integrated GPUs.

See [GPU and driver compatibility](gpu-compatibility.md) for the full consumer GPU
support matrix.

## Upgrading the runtime

1. Pick a specific llama.cpp release and test it on CPU, **CUDA and Vulkan**.
2. Read the release notes for changed CLI flags (`llama-server --help`).
3. Update `scripts/fetch-runtime.ps1` **and** `scripts/fetch-runtime-macos.sh` URLs,
   SHA-256 values and version.
4. Update `src-tauri/resources/runtime/llama.cpp/manifest.json` (version, source,
   Windows and macOS hashes, required files and `cudaCompatibility`).
5. Inspect the new `ggml-cuda.dll` for native compute capabilities and update
   `NATIVE_CUDA_COMPUTE_CAPABILITIES` in `hardware_manager.rs`, the manifest and
   `docs/gpu-compatibility.md`. The Windows CI binary usually only contains a subset
   of NVIDIA architectures.
6. Update `RuntimeManager` argument generation if flags changed. Never assume old flags
   are still valid.
7. Run `pnpm runtime:fetch -Force`, `cargo test`, and the acceptance tests in
   `docs/testing.md`.
8. Confirm NSIS/DMG installer size and run a clean-VM install/uninstall test.
9. Run `pnpm licenses:generate` so `THIRD_PARTY_LICENSES.md` matches the new dependency
   graph. Settings → Licenses reads that bundled file.

## Licensing

- llama.cpp is MIT. Keep its license and copyright notice.
- `libomp.dll` is the LLVM OpenMP runtime; the Windows archive includes
  `LICENSE-LLVM-OpenMP`. Keep it in both `cpu/` and `cuda/`.
- The macOS archive includes the llama.cpp `LICENSE`; the fetch script installs it as
  `metal/LICENSE-llama.cpp`.
- The CUDA runtime DLLs are redistributable under the NVIDIA CUDA Toolkit EULA. Review
  the EULA before publishing an installer.
- Never bundle NVIDIA display drivers.
- InferHearth does not distribute GGUF model weights.
