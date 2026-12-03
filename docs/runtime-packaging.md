# Runtime Packaging

InferHearth V1.0 bundles a **fixed** llama.cpp runtime. Never use `latest`.

## Pinned build

| Item | Value |
| --- | --- |
| Project | [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp) |
| Release | **b12921** (2026-12-02) |
| Version string | `1.1.0-dev (build 12921, commit 08dc1cea9)` |
| License | MIT |

Archives:

| Build | Archive | SHA-256 | Size |
| --- | --- | --- | --- |
| CPU | `llama-b12921-bin-win-cpu-x64.zip` | `808655544475B6902463826516D6A7095E1C6F5CF10F13407DC73396006A5687` | 25.6 MB |
| CUDA 13.5 | `llama-b12921-bin-win-cuda-13.5-x64.zip` | `DD5D768D35B606C438358D734BC8088946074D53AA07CC313FFFB3C876F67238` | 234.3 MB |
| CUDA runtime DLLs | `cudart-llama-bin-win-cuda-13.5-x64.zip` | `C2BF4CC202BFBAAA7A0B75F5082457C3811326947BB216059B72839D844E9CBA` | 426.3 MB |

Source: <https://github.com/ggml-org/llama.cpp/releases/tag/b12921>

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
```

Only the files required by `llama-server.exe` are installed. The official archives also
contain `llama-cli`, `llama-bench`, `llama-connect`, `ggml-rpc` and their implementation
DLLs; `scripts/fetch-runtime.ps1` skips them. This keeps the installer and antivirus
surface smaller without changing the server's capabilities.

`llama-server.exe` is a thin launcher. It still requires `llama-server-impl.dll`,
`llama-common.dll`, `llama.dll`, `mtmd.dll`, `ggml.dll`, `ggml-base.dll`, the
architecture-specific `ggml-cpu-*.dll` backends and `libomp.dll`. The CUDA build adds
`ggml-cuda.dll` plus the three CUDA runtime DLLs.

`cudart-llama-bin-win-cuda-13.5-x64.zip` contains only the CUDA runtime DLLs; both
archives are merged into `cuda/`. Installed size is about 47 MiB for CPU and 791 MiB for
CUDA (dominated by `cublasLt64_13.dll` and `ggml-cuda.dll`).

## Reproduce

```powershell
pnpm runtime:fetch                 # CPU + CUDA
pnpm runtime:fetch -Runtime cpu    # CPU only
pnpm runtime:fetch -Force          # reinstall
```

The script:

1. Downloads into `.runtime-cache/`.
2. Verifies SHA-256 before extraction (refuses unverified files).
3. Extracts the archives and copies only the server runtime files into the runtime
   directories.
4. Confirms `llama-server.exe`, the common DLLs, the CPU backend and, for CUDA, the CUDA
   runtime DLLs exist.
5. Prints `llama-server --version` for each build.

> The archives are intentionally not committed to source control (see `.gitignore`).
> Run `pnpm runtime:fetch` after cloning. The installer build requires them.

## Runtime validation in the app

`RuntimeManager` static-checks required files and patterns, then (on demand and before
start) executes `llama-server.exe --version` with a hidden console. A runtime is
`available` only when all common files, the CPU/CUDA backend pattern, and the CUDA
runtime DLL patterns are present.

CPU runtime is always required. CUDA is optional for users without an NVIDIA GPU.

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

See [GPU and driver compatibility](gpu-compatibility.md) for the full consumer GPU
support matrix.

## Upgrading the runtime

1. Pick a specific llama.cpp release and test it on CPU **and** CUDA.
2. Read the release notes for changed CLI flags (`llama-server --help`).
3. Update `scripts/fetch-runtime.ps1` URLs, SHA-256 values and version.
4. Update `src-tauri/resources/runtime/llama.cpp/manifest.json` (version, source,
   hashes, required files and `cudaCompatibility`).
5. Inspect the new `ggml-cuda.dll` for native compute capabilities and update
   `NATIVE_CUDA_COMPUTE_CAPABILITIES` in `hardware_manager.rs`, the manifest and
   `docs/gpu-compatibility.md`. The Windows CI binary usually only contains a subset
   of NVIDIA architectures.
6. Update `RuntimeManager` argument generation if flags changed. Never assume old flags
   are still valid.
7. Run `pnpm runtime:fetch -Force`, `cargo test`, and the acceptance tests in
   `docs/testing.md`.
8. Confirm NSIS installer size and run a clean-VM install/uninstall test.
9. Update `THIRD_PARTY_LICENSES.md` and the About screen if needed.

## Licensing

- llama.cpp is MIT. Keep its license and copyright notice.
- `libomp.dll` is the LLVM OpenMP runtime; the archive includes `LICENSE-LLVM-OpenMP`.
  Keep it in both `cpu/` and `cuda/`.
- The CUDA runtime DLLs are redistributable under the NVIDIA CUDA Toolkit EULA. Review
  the EULA before publishing an installer.
- Never bundle NVIDIA display drivers.
- InferHearth does not distribute GGUF model weights.
