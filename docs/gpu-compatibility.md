# GPU and Driver Compatibility

InferHearth bundles a fixed llama.cpp **b13098** runtime. On Windows, the CUDA build is
compiled with **CUDA 13.5** and ships the matching CUDA runtime DLLs. On macOS, the
Apple Silicon build uses **Metal**. This page records which GPU and driver combinations
work.

## macOS / Apple Silicon

| Hardware | Backend | Notes |
| --- | --- | --- |
| M1, M1 Pro/Max/Ultra | Metal | Supported |
| M2 family | Metal | Supported |
| M3 family | Metal | Supported |
| M4 family | Metal | Supported |
| Intel Mac | — | Not supported |

- The app and runtime are arm64-only; an x64 build fails to compile by design.
- Metal shaders are compiled at runtime by ggml-metal (hence the `allow-jit`
  entitlement). The first model load may take a little longer while the shader library
  is built.
- Apple Silicon uses unified memory. The app reports system RAM as the GPU memory pool
  and deliberately does not report a fabricated per-process VRAM figure.
- `-ngl 0` runs the same universal build on the CPU. `-ngl auto` (or a number) uses
  Metal.
- GPU utilization and in-use unified memory are read device-wide from the AGX
  accelerator's `PerformanceStatistics` via `ioreg`. Hardware detection reads the same
  source, so the hardware panel reports a real utilization value (refreshed with the
  panel) instead of **N/A**. Per-process GPU memory is not exposed by public macOS APIs,
  so the app shows the device-wide value and labels it accordingly.
- The AGX driver's utilization counter is instantaneous and can report 0 between
  frames while the GPU is busy. InferHearth holds the last non-zero reading for three
  monitor samples (about 6 seconds) before reporting idle, so the UI does not flash
  between 0% and the actual value.

## Accelerator support at a glance

| GPU vendor | Examples | Bundled acceleration | Notes |
| --- | --- | --- | --- |
| NVIDIA | GeForce RTX 50/40/30, RTX 20, GTX 16 | **CUDA 13.5**, **Vulkan** | CUDA preferred when usable; Vulkan for older drivers |
| AMD | Radeon RX, Radeon Pro, Ryzen APU graphics | **Vulkan** | ROCm is not bundled |
| Intel | UHD/Iris Xe integrated graphics, Arc A/B discrete | **Vulkan** | SYCL is not bundled |
| Other / virtual | Microsoft Basic Display Adapter, remote display drivers | **CPU only** | Filtered out of the GPU list |
| Apple | M1/M2/M3/M4 Apple Silicon | **Metal** | macOS only; unified memory |

The CPU runtime works on any Windows x64 CPU. On Windows, the Vulkan build is the
cross-vendor GPU option for NVIDIA, AMD and Intel; it is enabled when the graphics driver
provides the Vulkan loader (`vulkan-1.dll`) and reports at least one Vulkan device. NVIDIA
systems still prefer CUDA when the driver satisfies the CUDA 13.5 requirement, and fall
back to Vulkan otherwise. ROCm, SYCL and CUDA on macOS are not bundled; Metal is the only
GPU backend on macOS.

## Machine types

InferHearth classifies the host as a **laptop**, **desktop**, **mini PC** or
**unknown** from Windows WMI chassis information, or from the Mac model identifier
(`MacBook*`, `Macmini*`, `MacStudio*`, `MacPro*`, `iMac*`) on macOS. The class is
shown on the Overview hardware card and is informational only:

- **Laptop** — usually one integrated GPU plus an optional NVIDIA Optimus dGPU. CUDA
  uses the NVIDIA dGPU when present. Shared system memory and thermal limits mean the
  8 GB/16 GB VRAM figures may be the practical ceiling for long contexts.
- **Desktop / mini PC** — usually one dGPU or an integrated GPU. Mini PCs often use
  mobile CPUs, shared memory and small power budgets; the CPU runtime may be slower
  than a full desktop with the same model.
- Chassis detection is best-effort. A device that Windows reports as a desktop may be
  a mini PC, and some virtual machines report `unknown`.

## Driver requirement

- **CUDA 13.x minimum: NVIDIA driver R580** (Windows).
- **Vulkan minimum: a Vulkan 1.2 capable driver** (Windows). The loader is installed by
  the graphics driver; InferHearth never redistributes `vulkan-1.dll`.
- **CUDA 13.5 branch: R620**. R620 is the driver branch that ships alongside CUDA 13.5,
  but it is not the hard minimum for the runtime.
- Drivers R580–R615 run CUDA 13.x applications through **CUDA minor version
  compatibility**. CUDA 13.5-only features and PTX JIT for architectures without native
  SASS need R620 or newer.

Check the installed branch with:

```powershell
nvidia-smi --query-gpu=name,driver_version,compute_cap --format=csv
```

InferHearth reads the installed driver from `nvidia-smi` and:

- disables the CUDA runtime when the driver is older than R580;
- shows a warning when the GPU architecture has no native kernels and the driver is
  older than R620;
- never bundles or installs an NVIDIA display driver.

## Native kernels in the pinned build

The pinned `ggml-cuda.dll` contains native SASS for these compute capabilities:

| Compute capability | Typical GPU family |
| --- | --- |
| `8.6` | GeForce RTX 30 (Ampere), RTX A-series mobile/workstation |
| `8.9` | GeForce RTX 40 (Ada), RTX 4090 / 4080 / 4070 / 4060 |
| `10.3` | RTX PRO 6000 Blackwell |
| `12.0` / `12.1` | GeForce RTX 50 (Blackwell) |

The binary also contains `compute_61` PTX. Other architectures fall back to PTX JIT.
Because the PTX was produced by CUDA 13.5, that fallback requires **R620 or newer**.

## Consumer GPU support matrix

| GPU family | Architecture | R580–R615 driver | R620+ driver |
| --- | --- | --- | --- |
| GeForce RTX 50 | Blackwell `12.0 / 12.1` | **CUDA** (native) | **CUDA** |
| GeForce RTX 40 | Ada `8.9` | **CUDA** (native) | **CUDA** |
| GeForce RTX 30 | Ampere `8.6` | **CUDA** (native) | **CUDA** |
| GeForce RTX 20 / GTX 16 | Turing `7.5` | **Vulkan** recommended* | **CUDA** (PTX) |
| GeForce GTX 10 | Pascal `6.1` | **Vulkan** (driver permitting)** | **Vulkan** / CPU** |
| GeForce GTX 900 | Maxwell `5.x` | **Vulkan** (driver permitting)** | **Vulkan** / CPU** |
| A100 / H100 (data center) | Ampere `8.0` / Hopper `9.0` | CPU recommended* | **CUDA** (PTX) |

\* No native kernels in the pinned CUDA build. The GPU may fail to initialize with CUDA
on R580–R615 because the CUDA 13.5 PTX cannot be JIT-compiled by those drivers. Use
Vulkan, update to R620+ for CUDA, or use the CPU runtime.

\** CUDA 13 dropped Maxwell, Pascal and Volta support. These GPUs cannot use the bundled
CUDA 13.5 runtime even with a newer driver. They can use the Vulkan build when the
installed NVIDIA driver exposes a Vulkan 1.2+ device; otherwise use the CPU runtime.

## Integrated and discrete GPUs

- Standard desktop PCs do not have NVIDIA integrated graphics. Intel and AMD integrated
  GPUs are not CUDA devices; they use the Vulkan runtime when the driver exposes
  Vulkan 1.2+, otherwise the CPU runtime.
- Intel Arc A/B and AMD Radeon RX/Pro discrete GPUs use the Vulkan runtime. Intel SYCL
  and AMD ROCm are not bundled.
- Laptops with **NVIDIA Optimus** have both an integrated GPU and a discrete NVIDIA GPU.
  CUDA uses the discrete GPU; Vulkan pins the device with the most free memory and passes
  `--device Vulkan{n}`, so a deployment does not silently land on the integrated GPU.
- Windows may report the integrated GPU first. InferHearth selects the NVIDIA device
  reported by `nvidia-smi` for CUDA, the Vulkan device with the most free memory for
  Vulkan, while still listing every GPU, its vendor and best-effort
  integrated/discrete classification on the Overview card.
- Integrated GPU memory is shared with system RAM. For a single AMD/Intel adapter the
  app reads dedicated usage from the Windows GPU performance counters and keeps the
  Vulkan device total, so the figure matches Task Manager; WMI `AdapterRAM` is no longer
  used for planning.
- Software/virtual display adapters (for example remote-desktop or screen-sharing
  drivers) are filtered out and never selected for inference.

## What InferHearth detects

- GPU inventory from `nvidia-smi` (when present) and `Win32_VideoController` for Intel,
  AMD and other adapters.
- Adapter vendor and a best-effort `integrated` / `discrete` / `unknown` classification.
- Host class (`laptop`, `desktop`, `mini_pc`, `unknown`) from Windows
  `Win32_ComputerSystem` and `Win32_SystemEnclosure`.
- NVIDIA driver branch, CUDA version and compute capability.
- Vulkan availability, the device list reported by `llama-server --list-devices`, and the
  selected device's memory.
- A clear reason when CUDA is disabled: no NVIDIA GPU, no `nvidia-smi`, driver older
  than R580, or a PTX-only architecture below R620.
- A clear reason when Vulkan is disabled: runtime files missing, no `vulkan-1.dll`, or no
  Vulkan-capable device.

## What to do if CUDA is unavailable

1. Update the NVIDIA driver to R580 or newer. For Turing, Ampere data-center or Hopper
   GPUs, use R620 or newer to enable the PTX fallback.
2. If the GPU is Pascal/Maxwell, or an Intel/AMD GPU (integrated or discrete), use the
   **Vulkan** runtime; it needs a Vulkan 1.2+ driver.
3. If Vulkan is also unavailable, use the **CPU** runtime.
3. Check **Settings → Runtime** and the **Overview → Hardware** card. InferHearth shows
   the detected driver, CUDA version, compute capability and a reason when CUDA is
   disabled.

The CUDA 12.4 build from llama.cpp supports older drivers and architectures, but it is
not bundled by default because it adds several hundred megabytes to the installer and
does not contain native Blackwell kernels.
