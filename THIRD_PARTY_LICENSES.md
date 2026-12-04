# Third-Party Licenses

InferHearth V1.0 bundles the following third-party components. This file must be
included in every installer and redistributed alongside the application.

## llama.cpp

- Project: https://github.com/ggml-org/llama.cpp
- Version bundled by the official build script: **b12921**
- License: MIT
- Copyright: The llama.cpp contributors
- Redistribution: The official Windows x64 and macOS arm64 release archives are
  redistributed unmodified except for extraction into the application resource
  directory. The macOS fetch script re-signs the relocatable dylibs ad-hoc so they can
  be loaded from the application bundle.
- Source of binaries:
  - https://github.com/ggml-org/llama.cpp/releases/tag/b12921

The full MIT license text is available at:
https://github.com/ggml-org/llama.cpp/blob/master/LICENSE

## LLVM OpenMP runtime (`libomp.dll`)

- Project: https://openmp.llvm.org/
- License: Apache License 2.0 with LLVM Exceptions
- The file `LICENSE-LLVM-OpenMP` is copied from the official llama.cpp Windows
  release archive into `src-tauri/resources/runtime/llama.cpp/cpu/` and
  `src-tauri/resources/runtime/llama.cpp/cuda/`.
- The macOS archive does not use `libomp`; its llama.cpp `LICENSE` is installed as
  `src-tauri/resources/runtime/llama.cpp/metal/LICENSE-llama.cpp`.

## NVIDIA CUDA Runtime (only if the CUDA Runtime package is bundled)

- Component: NVIDIA CUDA Runtime redistributable DLLs (`cudart64_*.dll`,
  `cublas64_*.dll`, `cublasLt64_*.dll`), when present.
- License: NVIDIA CUDA Toolkit End User License Agreement (EULA).
- NVIDIA display drivers are **not** bundled or redistributed by InferHearth.
- Source: the `cudart-llama-bin-win-cuda-*` archive published with the pinned
  llama.cpp release.
- See https://docs.nvidia.com/cuda/eula/index.html

## Rust dependencies

A complete dependency tree and license metadata can be generated with:

```powershell
cargo install cargo-about
cargo about generate about.hbs -o THIRD_PARTY_RUST.md --manifest-path src-tauri/Cargo.toml
```

The primary Rust dependencies include Tauri (MIT/Apache-2.0), rusqlite
(MIT), reqwest (MIT/Apache-2.0), sysinfo (MIT), serde (MIT/Apache-2.0),
tokio (MIT), and the `windows-sys` crate (MIT/Apache-2.0).

## JavaScript dependencies

Frontend dependencies are declared in `package.json` and are predominantly
licensed under MIT. Their license files are installed under `node_modules/`
and are not redistributed in the application bundle except as compiled
JavaScript.

## Model weights

InferHearth does **not** distribute GGUF model weights. Users are responsible for
the models they add and for complying with each model's license.
