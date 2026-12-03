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
    ggml.dll
    ggml-base.dll
    ggml-cpu-*.dll
    libomp.dll
    ...other CLI tools and DLLs from the official archive
  cuda/
    (all CPU files)
    ggml-cuda.dll
    cudart64_13.dll
    cublas64_13.dll
    cublasLt64_13.dll
```

The entire archive is extracted (not just `llama-server.exe`) because the official
Windows build splits implementation code into `llama-server-impl.dll`, `llama-common.dll`,
`llama.dll`, and architecture-specific backend DLLs.

`cudart-llama-bin-win-cuda-13.5-x64.zip` contains only the three runtime DLLs; both
archives are merged into `cuda/`.

## Reproduce

```powershell
pnpm runtime:fetch                 # CPU + CUDA
pnpm runtime:fetch -Runtime cpu    # CPU only
pnpm runtime:fetch -Force          # reinstall
```

The script:

1. Downloads into `.runtime-cache/`.
2. Verifies SHA-256 before extraction (refuses unverified files).
3. Extracts and flattens the archives into the runtime directories.
4. Confirms `llama-server.exe` exists.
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
  the driver version and CUDA version.
- If CUDA runtime files are missing, deployment creation remains possible but starting a
  CUDA deployment returns a clear error and suggests the CPU runtime.
- Do not assume every GGUF/model combination supports Flash Attention; llama.cpp may
  downgrade it automatically, and the Logs tab will show the warning.

## Upgrading the runtime

1. Pick a specific llama.cpp release and test it on CPU **and** CUDA.
2. Read the release notes for changed CLI flags (`llama-server --help`).
3. Update `scripts/fetch-runtime.ps1` URLs, SHA-256 values and version.
4. Update `src-tauri/resources/runtime/llama.cpp/manifest.json` (version, source,
   hashes, required files).
5. Update `RuntimeManager` argument generation if flags changed. Never assume old flags
   are still valid.
6. Run `pnpm runtime:fetch -Force`, `cargo test`, and the acceptance tests in
   `docs/testing.md`.
7. Confirm NSIS installer size and run a clean-VM install/uninstall test.
8. Update `THIRD_PARTY_LICENSES.md` and the About screen if needed.

## Licensing

- llama.cpp is MIT. Keep its license and copyright notice.
- `libomp.dll` is the LLVM OpenMP runtime; the archive includes `LICENSE-LLVM-OpenMP`.
  Keep it in both `cpu/` and `cuda/`.
- The CUDA runtime DLLs are redistributable under the NVIDIA CUDA Toolkit EULA. Review
  the EULA before publishing an installer.
- Never bundle NVIDIA display drivers.
- InferHearth does not distribute GGUF model weights.
