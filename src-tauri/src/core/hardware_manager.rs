use crate::core::runtime_manager::RuntimeManager;
use crate::database::now_rfc3339;
use crate::error::{AppError, AppResult};
#[cfg(windows)]
use crate::models::VulkanInfo;
use crate::models::{CudaInfo, GpuInfo, MetalInfo, SystemInfo};
#[cfg(windows)]
use std::collections::HashMap;
use std::process::Command;
use sysinfo::System;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// CUDA 13.x applications run on R580+ drivers through CUDA minor version
/// compatibility. R620 is the branch that ships with CUDA 13.5.
#[cfg(windows)]
const MIN_CUDA_DRIVER_MAJOR: u32 = 580;
#[cfg(windows)]
const FULL_FEATURE_CUDA_DRIVER_MAJOR: u32 = 620;

/// Native SASS architectures found in the pinned b13098 CUDA 13.5
/// `ggml-cuda.dll`. Keep this list in sync with
/// `resources/runtime/llama.cpp/manifest.json` when upgrading llama.cpp.
#[cfg(windows)]
const NATIVE_CUDA_COMPUTE_CAPABILITIES: &[&str] = &["8.6", "8.9", "10.3", "12.0", "12.1"];

/// Apple Silicon shares system RAM with the GPU. Keep one third in reserve for
/// macOS and the rest of the application when estimating a Metal GPU budget.
#[cfg(target_os = "macos")]
const APPLE_UNIFIED_MEMORY_BUDGET_NUMERATOR: u64 = 2;
#[cfg(target_os = "macos")]
const APPLE_UNIFIED_MEMORY_BUDGET_DENOMINATOR: u64 = 3;

pub fn detect_system_info(runtime: Option<&RuntimeManager>) -> AppResult<SystemInfo> {
    let mut system = System::new_all()
        .map_err(|err| AppError::new("hardware_detection_failed", err.to_string()))?;
    system.refresh_all();
    let cpu_brand = system
        .cpus()
        .first()
        .map(|cpu| cpu.brand().trim().to_string())
        .filter(|brand| !brand.is_empty())
        .unwrap_or_else(|| "Unknown CPU".to_string());
    let cpu_threads = system.cpus().len();
    let cpu_cores = System::physical_core_count().unwrap_or(cpu_threads);
    let device_type = detect_device_type();
    let memory_total = system.total_memory();

    #[cfg(windows)]
    let mut windows_usage = windows_gpu_usage();
    #[cfg(windows)]
    if windows_usage.utilization.is_none() {
        // The GPU engine counters begin reporting shortly after the performance provider
        // is first queried. Sample once more so the hardware card does not open on N/A.
        std::thread::sleep(std::time::Duration::from_millis(300));
        windows_usage = windows_gpu_usage();
    }
    #[cfg(windows)]
    let (mut gpus, cuda, metal) = detect_windows_acceleration(memory_total);
    #[cfg(windows)]
    apply_windows_gpu_usage(&mut gpus, &windows_usage);
    #[cfg(target_os = "macos")]
    let (gpus, cuda, metal) = detect_macos_acceleration(memory_total);
    #[cfg(not(any(windows, target_os = "macos")))]
    let (gpus, cuda, metal) = {
        let _ = &mut system;
        (Vec::new(), unsupported_cuda_info(), None)
    };
    // The Vulkan build itself enumerates devices, so detection needs the runtime. Before
    // the runtime manager exists (the very first startup pass) skip the probe and let the
    // refresh after startup fill it in.
    #[cfg(windows)]
    let mut vulkan = Some(match runtime {
        Some(runtime) => runtime.vulkan_info(),
        None => unprobed_vulkan_info(),
    });
    #[cfg(not(windows))]
    let vulkan = {
        let _ = runtime;
        None
    };
    // The Vulkan probe reports a driver memory budget, which is not the same metric as
    // the dedicated VRAM figure Task Manager and the NVIDIA app show. Prefer the system
    // counters so the estimate, the hardware panel and the OS agree.
    #[cfg(windows)]
    if let Some(info) = vulkan.as_mut() {
        apply_system_gpu_memory(info, &gpus, &windows_usage);
    }

    Ok(SystemInfo {
        os_name: System::name().unwrap_or_else(|_| platform_name().into()),
        os_version: System::long_os_version()
            .or_else(|_| System::os_version())
            .unwrap_or_else(|_| "Unknown".into()),
        architecture: std::env::consts::ARCH.to_string(),
        device_type,
        cpu_brand,
        cpu_cores,
        cpu_threads,
        memory_total,
        memory_available: system.available_memory(),
        gpus,
        cuda,
        vulkan,
        metal,
        detected_at: now_rfc3339(),
    })
}

/// Adapter name and memory capacity of the GPU the bundled runtime targets. The Windows
/// GPU counters expose usage but not capacity, so the monitor pairs them with this
/// snapshot from hardware detection.
pub fn primary_gpu_hint(info: &SystemInfo) -> (Option<String>, Option<u64>) {
    #[cfg(windows)]
    if let Some(vulkan) = info.vulkan.as_ref().filter(|vulkan| vulkan.available) {
        return (vulkan.device_name.clone(), vulkan.device_memory_total);
    }
    let gpu = info
        .gpus
        .iter()
        .find(|gpu| gpu.vendor.eq_ignore_ascii_case("Apple"))
        .or_else(|| {
            info.gpus
                .iter()
                .find(|gpu| gpu.vendor.eq_ignore_ascii_case("NVIDIA"))
        })
        .or_else(|| info.gpus.first());
    (
        gpu.map(|gpu| gpu.name.clone()),
        gpu.and_then(|gpu| gpu.vram_total),
    )
}

#[cfg(windows)]
fn unprobed_vulkan_info() -> VulkanInfo {
    VulkanInfo {
        available: false,
        loader_available: false,
        devices: Vec::new(),
        selected_device_index: None,
        device_name: None,
        device_memory_total: None,
        device_memory_free: None,
        warning: None,
        error: None,
    }
}

/// Align the Vulkan memory figures with the numbers the operating system reports.
///
/// NVIDIA: `nvidia-smi` is the same source as the NVIDIA app and Task Manager's dedicated
/// VRAM, so use it whenever the selected Vulkan device is an NVIDIA adapter.
///
/// AMD/Intel: Windows exposes usage through the GPU performance counters, but the counter
/// instances are keyed by LUID and cannot be mapped to a Vulkan device name reliably. The
/// figures are therefore only trusted when there is a single physical adapter.
#[cfg(windows)]
fn apply_system_gpu_memory(
    vulkan: &mut VulkanInfo,
    gpus: &[GpuInfo],
    usage: &WindowsGpuUsage,
) {
    if !vulkan.available {
        return;
    }
    let Some(device_name) = vulkan.device_name.as_deref() else {
        return;
    };
    if let Some(gpu) = gpus
        .iter()
        .find(|gpu| gpu.source == "nvidia-smi" && gpu_names_match(&gpu.name, device_name))
    {
        if let Some(total) = gpu.vram_total {
            vulkan.device_memory_total = Some(total);
            vulkan.device_memory_free = Some(total.saturating_sub(gpu.vram_used.unwrap_or(0)));
        }
        return;
    }
    if gpus.len() != 1 {
        return;
    }
    let (Some(total), Some(used)) = (
        vulkan.device_memory_total,
        usage.memory_used(is_integrated(gpus.first())),
    ) else {
        return;
    };
    vulkan.device_memory_free = Some(total.saturating_sub(used));
}

#[cfg(windows)]
fn is_integrated(gpu: Option<&GpuInfo>) -> bool {
    gpu.map(|gpu| gpu.adapter_type == "integrated")
        .unwrap_or(false)
}

/// Fill the fields only the Windows counters can supply. Counters aggregate every adapter,
/// so they are attributed only when the machine exposes a single physical GPU.
#[cfg(windows)]
fn apply_windows_gpu_usage(gpus: &mut [GpuInfo], usage: &WindowsGpuUsage) {
    if gpus.len() != 1 {
        return;
    }
    let gpu = &mut gpus[0];
    if gpu.utilization.is_none() {
        gpu.utilization = usage.utilization;
    }
    if gpu.vram_used.is_none() {
        gpu.vram_used = usage.memory_used(is_integrated(Some(gpu)));
    }
}

/// Device-wide GPU telemetry from the Windows performance counters that back Task
/// Manager. nvidia-smi covers NVIDIA adapters only; these counters also cover Intel and
/// AMD integrated GPUs.
#[cfg(windows)]
#[derive(Debug, Default)]
struct WindowsGpuUsage {
    /// Busiest engine, as a percentage of one engine's capacity.
    utilization: Option<f32>,
    dedicated_used: Option<u64>,
    shared_used: Option<u64>,
}

#[cfg(windows)]
impl WindowsGpuUsage {
    /// Memory in use on this adapter. Integrated GPUs keep their working set in shared
    /// system memory, so dedicated usage alone reads as 0 B on Intel and AMD iGPUs.
    fn memory_used(&self, integrated: bool) -> Option<u64> {
        if integrated {
            match (self.dedicated_used, self.shared_used) {
                (None, None) => None,
                (dedicated, shared) => {
                    Some(dedicated.unwrap_or(0).saturating_add(shared.unwrap_or(0)))
                }
            }
        } else {
            self.dedicated_used
        }
    }
}

#[cfg(windows)]
fn windows_gpu_usage() -> WindowsGpuUsage {
    #[derive(Debug, serde::Deserialize)]
    struct GpuEngine {
        #[serde(rename = "UtilizationPercentage")]
        utilization: Option<u32>,
    }
    #[derive(Debug, serde::Deserialize)]
    struct GpuAdapterMemory {
        #[serde(rename = "DedicatedUsage")]
        dedicated_usage: Option<u64>,
        #[serde(rename = "SharedUsage")]
        shared_usage: Option<u64>,
    }
    let Ok(connection) = wmi::WMIConnection::new() else {
        return WindowsGpuUsage::default();
    };
    let engines: Vec<GpuEngine> = connection
        .raw_query(
            "SELECT UtilizationPercentage FROM Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine",
        )
        .unwrap_or_default();
    let memories: Vec<GpuAdapterMemory> = connection
        .raw_query(
            "SELECT DedicatedUsage, SharedUsage FROM Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory",
        )
        .unwrap_or_default();
    WindowsGpuUsage {
        utilization: max_engine_utilization(
            &engines
                .iter()
                .filter_map(|engine| engine.utilization)
                .collect::<Vec<_>>(),
        ),
        dedicated_used: sum_counter(memories.iter().filter_map(|row| row.dedicated_usage)),
        shared_used: sum_counter(memories.iter().filter_map(|row| row.shared_usage)),
    }
}

/// Each `GPUEngine` instance is one engine of one process; the busiest engine is the
/// device-wide load Task Manager reports.
#[cfg(any(windows, test))]
fn max_engine_utilization(values: &[u32]) -> Option<f32> {
    values
        .iter()
        .copied()
        .max()
        .map(|value| value.min(100) as f32)
}

#[cfg(any(windows, test))]
fn sum_counter(values: impl Iterator<Item = u64>) -> Option<u64> {
    let mut total: Option<u64> = None;
    for value in values {
        total = Some(total.unwrap_or(0).saturating_add(value));
    }
    total
}

#[cfg(windows)]
fn gpu_names_match(left: &str, right: &str) -> bool {
    fn normalize(value: &str) -> String {
        value
            .to_ascii_lowercase()
            .replace("(r)", "")
            .replace("(tm)", "")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    }
    let left = normalize(left);
    let right = normalize(right);
    !left.is_empty()
        && !right.is_empty()
        && (left == right || left.contains(&right) || right.contains(&left))
}

fn platform_name() -> &'static str {
    if cfg!(windows) {
        "Windows"
    } else if cfg!(target_os = "macos") {
        "macOS"
    } else {
        std::env::consts::OS
    }
}

#[cfg(windows)]
fn detect_windows_acceleration(_memory_total: u64) -> (Vec<GpuInfo>, CudaInfo, Option<MetalInfo>) {
    let mut gpus = detect_nvidia_gpus();
    let (cuda_version, nvidia_smi_available) = detect_cuda_version(&gpus);
    if gpus.is_empty() || gpus.iter().all(|gpu| gpu.source != "wmi") {
        gpus.extend(detect_wmi_gpus());
    }
    deduplicate_gpus(&mut gpus);

    let nvidia_gpu = gpus
        .iter()
        .find(|gpu| gpu.vendor.eq_ignore_ascii_case("NVIDIA"));
    // WMI reports a Windows driver version (for example 32.0.15.6109), not the
    // NVIDIA branch, so only trust nvidia-smi for CUDA compatibility checks.
    let nvidia_smi_gpu = gpus
        .iter()
        .find(|gpu| gpu.vendor.eq_ignore_ascii_case("NVIDIA") && gpu.source == "nvidia-smi");
    let cuda_device = nvidia_gpu.map(|gpu| gpu.name.clone());
    let driver_version = nvidia_smi_gpu.and_then(|gpu| gpu.driver_version.clone());
    let compute_capability = nvidia_smi_gpu.and_then(|gpu| gpu.compute_capability.clone());
    let driver_major = driver_version.as_deref().and_then(parse_driver_major);
    let driver_compatible = cuda_driver_compatible(driver_version.as_deref());
    let cuda_warning = cuda_architecture_warning(driver_major, compute_capability.as_deref())
        .or_else(|| {
            if nvidia_smi_available && driver_version.is_none() {
                Some(format!(
                    "The NVIDIA driver version could not be detected. The bundled CUDA 13.5 runtime requires driver R{MIN_CUDA_DRIVER_MAJOR} or newer."
                ))
            } else {
                None
            }
        });
    let cuda_error = if nvidia_gpu.is_none() {
        Some(if gpus.is_empty() {
            "No GPU was detected. The CPU runtime works on any Windows x64 machine.".into()
        } else {
            "No NVIDIA GPU was detected. CUDA requires an NVIDIA GPU; AMD and Intel GPUs can use the Vulkan runtime."
                .into()
        })
    } else if !nvidia_smi_available {
        Some("An NVIDIA GPU was detected, but nvidia-smi was not found. Update or reinstall the NVIDIA driver; CUDA requires a working NVIDIA driver.".into())
    } else if cuda_version.is_none() {
        Some("nvidia-smi is available but the CUDA version could not be parsed.".into())
    } else if !driver_compatible {
        Some(format!(
            "The bundled CUDA 13.5 runtime requires NVIDIA driver R{} or newer. Detected driver {}. Update the NVIDIA driver or switch this deployment to the CPU Runtime.",
            MIN_CUDA_DRIVER_MAJOR,
            driver_version.as_deref().unwrap_or("unknown")
        ))
    } else {
        None
    };
    let cuda = CudaInfo {
        available: nvidia_smi_available && cuda_version.is_some() && driver_compatible,
        driver_cuda_version: cuda_version,
        driver_version,
        minimum_driver_version: format!("{MIN_CUDA_DRIVER_MAJOR}.00"),
        driver_compatible,
        device_name: cuda_device,
        nvidia_smi_available,
        warning: cuda_warning,
        error: cuda_error,
    };
    (gpus, cuda, None)
}

#[cfg(target_os = "macos")]
fn detect_macos_acceleration(memory_total: u64) -> (Vec<GpuInfo>, CudaInfo, Option<MetalInfo>) {
    let (mut gpus, gpu_cores, metal_family) = detect_apple_gpu_details(memory_total);
    deduplicate_gpus(&mut gpus);
    apply_apple_gpu_snapshot(&mut gpus);
    let gpu = gpus.first();
    let device_name = gpu.map(|gpu| gpu.name.clone());
    let available = cfg!(target_arch = "aarch64") && gpu.is_some();
    let recommended_memory_bytes = if available {
        Some(
            memory_total / APPLE_UNIFIED_MEMORY_BUDGET_DENOMINATOR
                * APPLE_UNIFIED_MEMORY_BUDGET_NUMERATOR,
        )
    } else {
        None
    };
    let error = if !cfg!(target_arch = "aarch64") {
        Some(
            "InferHearth for macOS supports Apple Silicon (arm64) only. This Mac is running an Intel processor."
                .into(),
        )
    } else if gpu.is_none() {
        Some("No Metal-capable GPU was detected. Metal requires Apple Silicon.".into())
    } else {
        None
    };
    let metal = MetalInfo {
        available,
        device_name,
        gpu_cores,
        metal_family,
        unified_memory: true,
        recommended_memory_bytes,
        error,
    };
    (
        gpus,
        CudaInfo {
            available: false,
            driver_cuda_version: None,
            driver_version: None,
            minimum_driver_version: "N/A".into(),
            driver_compatible: false,
            device_name: None,
            nvidia_smi_available: false,
            warning: None,
            error: Some(
                "CUDA is not available on macOS. InferHearth uses llama.cpp's Metal backend for GPU acceleration on Apple Silicon."
                    .into(),
            ),
        },
        Some(metal),
    )
}

#[cfg(not(any(windows, target_os = "macos")))]
fn unsupported_cuda_info() -> CudaInfo {
    CudaInfo {
        available: false,
        driver_cuda_version: None,
        driver_version: None,
        minimum_driver_version: "N/A".into(),
        driver_compatible: false,
        device_name: None,
        nvidia_smi_available: false,
        warning: None,
        error: Some("Unsupported platform.".into()),
    }
}

#[cfg(windows)]
fn nvidia_smi_candidates() -> Vec<String> {
    let mut candidates = vec!["nvidia-smi".to_string()];
    if let Some(program_files) = std::env::var_os("ProgramFiles") {
        candidates.push(
            std::path::Path::new(&program_files)
                .join("NVIDIA Corporation")
                .join("NVSMI")
                .join("nvidia-smi.exe")
                .display()
                .to_string(),
        );
    }
    candidates
}

#[cfg(windows)]
fn run_nvidia_smi(args: &[&str]) -> Option<String> {
    for candidate in nvidia_smi_candidates() {
        let output = Command::new(&candidate)
            .args(args)
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        if let Ok(output) = output {
            if output.status.success() {
                return Some(String::from_utf8_lossy(&output.stdout).to_string());
            }
        }
    }
    None
}

#[cfg(windows)]
fn detect_nvidia_gpus() -> Vec<GpuInfo> {
    // `compute_cap` is not available on very old nvidia-smi versions; retry
    // without it so hardware detection still works there.
    let output = run_nvidia_smi(&[
        "--query-gpu=name,memory.total,memory.used,utilization.gpu,driver_version,compute_cap",
        "--format=csv,noheader,nounits",
    ])
    .or_else(|| {
        run_nvidia_smi(&[
            "--query-gpu=name,memory.total,memory.used,utilization.gpu,driver_version",
            "--format=csv,noheader,nounits",
        ])
    });
    let Some(output) = output else {
        return Vec::new();
    };
    output
        .lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.split(',').map(str::trim).collect();
            if parts.len() < 5 {
                return None;
            }
            let to_mb = |value: &str| {
                value
                    .parse::<f64>()
                    .ok()
                    .map(|mb| (mb * 1024.0 * 1024.0) as u64)
            };
            Some(GpuInfo {
                name: parts[0].to_string(),
                vendor: "NVIDIA".into(),
                vram_total: to_mb(parts[1]),
                vram_used: to_mb(parts[2]),
                utilization: parts[3].parse::<f32>().ok(),
                driver_version: Some(parts[4].to_string()),
                adapter_type: "discrete".into(),
                compute_capability: parts
                    .get(5)
                    .map(|value| value.trim().to_string())
                    .filter(|value| !value.is_empty() && !value.eq_ignore_ascii_case("n/a")),
                source: "nvidia-smi".into(),
            })
        })
        .collect()
}

#[cfg(any(windows, test))]
fn parse_driver_major(version: &str) -> Option<u32> {
    version.trim().split('.').next()?.parse::<u32>().ok()
}

/// Unknown driver versions are allowed through; the CUDA availability check
/// still requires `nvidia-smi`, so an unknown version is reported separately.
#[cfg(windows)]
fn cuda_driver_compatible(version: Option<&str>) -> bool {
    version
        .and_then(parse_driver_major)
        .map(|major| major >= MIN_CUDA_DRIVER_MAJOR)
        .unwrap_or(true)
}

/// Warn when the bundled CUDA 13.5 build has no native SASS for this GPU and the
/// installed driver is older than the R620 branch. Such GPUs rely on PTX JIT,
/// and the CUDA 13.5 PTX ISA is only supported by R620+ drivers.
#[cfg(windows)]
fn cuda_architecture_warning(
    driver_major: Option<u32>,
    compute_capability: Option<&str>,
) -> Option<String> {
    if driver_major
        .map(|major| major >= FULL_FEATURE_CUDA_DRIVER_MAJOR)
        .unwrap_or(false)
    {
        return None;
    }
    let capability = compute_capability?.trim();
    if capability.is_empty()
        || capability.eq_ignore_ascii_case("n/a")
        || NATIVE_CUDA_COMPUTE_CAPABILITIES.contains(&capability)
    {
        return None;
    }
    Some(format!(
        "The bundled CUDA 13.5 build has no native kernels for compute capability {capability}. This GPU relies on PTX JIT, which requires NVIDIA driver R{FULL_FEATURE_CUDA_DRIVER_MAJOR} or newer; on R580-R615 it may fail to initialize with CUDA. Update the driver or use the CPU Runtime."
    ))
}

#[cfg(windows)]
fn detect_cuda_version(gpus: &[GpuInfo]) -> (Option<String>, bool) {
    if gpus.is_empty() && run_nvidia_smi(&["--query-gpu=name", "--format=csv,noheader"]).is_none() {
        return (None, false);
    }
    let output = run_nvidia_smi(&[]);
    let Some(output) = output else {
        return (None, !gpus.is_empty());
    };
    let re = regex::Regex::new(r"CUDA(?:\s+UMD)?\s+Version:\s*([0-9.]+)").ok();
    let version = re
        .and_then(|re| re.captures(&output))
        .and_then(|caps| caps.get(1))
        .map(|m| m.as_str().to_string());
    (version, true)
}

#[allow(non_snake_case)]
#[cfg(windows)]
#[derive(Debug, serde::Deserialize)]
struct Win32ComputerSystem {
    #[serde(rename = "PCSystemType")]
    pc_system_type: Option<u16>,
}

#[allow(non_snake_case)]
#[cfg(windows)]
#[derive(Debug, serde::Deserialize)]
struct Win32SystemEnclosure {
    #[serde(rename = "ChassisTypes")]
    chassis_types: Option<Vec<u16>>,
}

#[cfg(windows)]
fn detect_device_type() -> String {
    let Ok(connection) = wmi::WMIConnection::new() else {
        return "unknown".into();
    };
    let computer: Vec<Win32ComputerSystem> = connection
        .raw_query("SELECT PCSystemType FROM Win32_ComputerSystem")
        .unwrap_or_default();
    let enclosure: Vec<Win32SystemEnclosure> = connection
        .raw_query("SELECT ChassisTypes FROM Win32_SystemEnclosure")
        .unwrap_or_default();
    classify_device(
        computer.first().and_then(|row| row.pc_system_type),
        enclosure
            .first()
            .and_then(|row| row.chassis_types.as_deref()),
    )
    .to_string()
}

#[cfg(target_os = "macos")]
fn detect_device_type() -> String {
    let model = run_mac_command("/usr/sbin/sysctl", &["-n", "hw.model"]).unwrap_or_default();
    classify_mac_device(&model).to_string()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn detect_device_type() -> String {
    "unknown".into()
}

/// Chassis types follow the SMBIOS/WMI `Win32_SystemEnclosure.ChassisTypes` list.
#[cfg(any(windows, test))]
fn classify_device(pc_system_type: Option<u16>, chassis_types: Option<&[u16]>) -> &'static str {
    let has_chassis = |values: &[u16]| {
        chassis_types
            .map(|types| types.iter().any(|value| values.contains(value)))
            .unwrap_or(false)
    };
    if pc_system_type == Some(2) || has_chassis(&[8, 9, 10, 14, 30, 31, 32]) {
        "laptop"
    } else if has_chassis(&[35, 36]) {
        "mini_pc"
    } else if matches!(pc_system_type, Some(1 | 3 | 4 | 5 | 6 | 7 | 8))
        || has_chassis(&[3, 4, 5, 6, 7, 13, 15, 16, 23, 24])
    {
        "desktop"
    } else {
        "unknown"
    }
}

/// Classify a Mac from its `hw.model` identifier, for example `MacBookPro18,3`.
#[cfg(any(target_os = "macos", test))]
fn classify_mac_device(model: &str) -> &'static str {
    let model = model.trim().to_ascii_lowercase();
    if model.starts_with("macbook") {
        "laptop"
    } else if model.starts_with("macmini") {
        "mini_pc"
    } else if model.starts_with("macpro")
        || model.starts_with("macstudio")
        || model.starts_with("imac")
    {
        "desktop"
    } else {
        "unknown"
    }
}

/// Best-effort classification from the adapter name. Windows does not expose a
/// reliable integrated/discrete flag, so this is used only for display and hints.
fn classify_adapter(vendor: &str, name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    match vendor {
        "NVIDIA" => "discrete",
        "Apple" => "integrated",
        "Intel" => {
            if lower.contains("data center")
                || (lower.contains("iris") && lower.contains("max"))
                || (lower.contains("arc") && intel_arc_model_is_discrete(&lower))
            {
                "discrete"
            } else if lower.contains("intel") || lower.contains("graphics") {
                "integrated"
            } else {
                "unknown"
            }
        }
        "AMD" => {
            if lower.contains("radeon rx")
                || lower.contains("radeon pro")
                || lower.contains("radeon hd")
                || lower.contains("radeon r7")
                || lower.contains("radeon r9")
                || lower.contains("firepro")
                || lower.contains("instinct")
            {
                "discrete"
            } else if lower.contains("radeon") || lower.contains("vega") || lower.contains("gfx") {
                "integrated"
            } else {
                "unknown"
            }
        }
        _ => "unknown",
    }
}

fn intel_arc_model_is_discrete(lower: &str) -> bool {
    lower
        .split(|value: char| !value.is_ascii_alphanumeric())
        .any(|token| {
            let bytes = token.as_bytes();
            if bytes.len() < 4 || (bytes[0] != b'a' && bytes[0] != b'b') {
                return false;
            }
            let digits = &bytes[1..];
            let digits = if digits.last() == Some(&b'm') {
                &digits[..digits.len() - 1]
            } else {
                digits
            };
            !digits.is_empty() && digits.iter().all(u8::is_ascii_digit)
        })
}

#[allow(non_snake_case)]
#[cfg(windows)]
#[derive(Debug, serde::Deserialize)]
struct Win32VideoController {
    #[serde(rename = "Name")]
    name: Option<String>,
    #[serde(rename = "DriverVersion")]
    driver_version: Option<String>,
    #[serde(rename = "AdapterRAM")]
    adapter_ram: Option<u64>,
    #[serde(rename = "PNPDeviceID")]
    pnp_device_id: Option<String>,
}

#[cfg(windows)]
fn detect_wmi_gpus() -> Vec<GpuInfo> {
    let result = (|| -> Result<Vec<GpuInfo>, String> {
        let connection = wmi::WMIConnection::new().map_err(|err| err.to_string())?;
        let rows: Vec<Win32VideoController> = connection
            .raw_query(
                "SELECT Name, DriverVersion, AdapterRAM, PNPDeviceID FROM Win32_VideoController",
            )
            .map_err(|err| err.to_string())?;
        Ok(rows
            .into_iter()
            .filter_map(|row| {
                let name = row.name?;
                // Software / virtual display adapters are not GPUs. Real adapters
                // (including Intel/AMD integrated GPUs) are PCI or USB devices.
                if row
                    .pnp_device_id
                    .as_deref()
                    .map(|id| {
                        let id = id.to_ascii_uppercase();
                        id.starts_with("ROOT\\") || id.starts_with("SWD\\")
                    })
                    .unwrap_or(false)
                {
                    return None;
                }
                let vendor = if name.to_ascii_lowercase().contains("nvidia") {
                    "NVIDIA"
                } else if name.to_ascii_lowercase().contains("amd")
                    || name.to_ascii_lowercase().contains("radeon")
                {
                    "AMD"
                } else if name.to_ascii_lowercase().contains("intel") {
                    "Intel"
                } else {
                    "Unknown"
                };
                let adapter_type = classify_adapter(vendor, &name).to_string();
                Some(GpuInfo {
                    name,
                    vendor: vendor.to_string(),
                    vram_total: row
                        .adapter_ram
                        .filter(|value| *value > 0 && *value < 128 * 1024 * 1024 * 1024),
                    vram_used: None,
                    driver_version: row.driver_version,
                    adapter_type,
                    compute_capability: None,
                    utilization: None,
                    source: "wmi".into(),
                })
            })
            .collect())
    })();
    result.unwrap_or_default()
}

#[cfg(target_os = "macos")]
#[derive(Debug, serde::Deserialize)]
struct SpDisplaysResponse {
    #[serde(default, rename = "SPDisplaysDataType")]
    displays: Vec<SpDisplay>,
}

#[cfg(target_os = "macos")]
#[derive(Debug, serde::Deserialize)]
struct SpDisplay {
    #[serde(default, rename = "_name")]
    name: Option<String>,
    #[serde(default, rename = "sppci_model")]
    model: Option<String>,
    #[serde(default, rename = "sppci_cores")]
    cores: Option<String>,
    #[serde(default, rename = "spdisplays_mtlgpufamilysupport")]
    metal_family: Option<String>,
    #[serde(default, rename = "spdisplays_vendor")]
    vendor: Option<String>,
    #[serde(default, rename = "sppci_device_type")]
    device_type: Option<String>,
}

#[cfg(target_os = "macos")]
fn run_mac_command(program: &str, args: &[&str]) -> Option<String> {
    let output = Command::new(program).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[cfg(target_os = "macos")]
fn detect_apple_gpu_details(memory_total: u64) -> (Vec<GpuInfo>, Option<u32>, Option<String>) {
    let Some(output) = run_mac_command(
        "/usr/sbin/system_profiler",
        &["SPDisplaysDataType", "-json"],
    ) else {
        return (Vec::new(), None, None);
    };
    let Ok(response) = serde_json::from_str::<SpDisplaysResponse>(&output) else {
        return (Vec::new(), None, None);
    };
    let mut gpu_cores = None;
    let mut metal_family = None;
    let mut gpus = Vec::new();
    for display in response.displays {
        if !display
            .device_type
            .as_deref()
            .map(|value| value.eq_ignore_ascii_case("spdisplays_gpu"))
            .unwrap_or(true)
        {
            continue;
        }
        if gpu_cores.is_none() {
            gpu_cores = display
                .cores
                .as_deref()
                .and_then(|value| value.trim().parse::<u32>().ok());
        }
        if metal_family.is_none() {
            metal_family = display
                .metal_family
                .as_deref()
                .map(|value| value.trim())
                .filter(|value| !value.is_empty())
                .map(|value| value.trim_start_matches("spdisplays_").replace('_', " "));
        }
        let name = match display.model.or(display.name) {
            Some(name) if !name.trim().is_empty() => name,
            _ => continue,
        };
        let vendor = display
            .vendor
            .as_deref()
            .map(|value| value.trim_start_matches("sppci_vendor_"))
            .unwrap_or("Apple");
        let vendor = if vendor.eq_ignore_ascii_case("apple") {
            "Apple"
        } else {
            vendor
        };
        gpus.push(GpuInfo {
            name: name.clone(),
            vendor: vendor.to_string(),
            // Apple Silicon uses unified memory; report system memory as the
            // addressable GPU budget and never invent a separate VRAM value.
            vram_total: Some(memory_total),
            vram_used: None,
            driver_version: Some(System::os_version().unwrap_or_else(|_| "Unknown".to_string())),
            adapter_type: classify_adapter(vendor, &name).to_string(),
            compute_capability: None,
            utilization: None,
            source: "system_profiler".into(),
        });
    }
    (gpus, gpu_cores, metal_family)
}

/// `system_profiler` describes the adapter but carries no load information, so a
/// fresh detection would otherwise report N/A for GPU utilization. Read the AGX
/// driver statistics once here; the monitor refreshes them while a service runs.
#[cfg(target_os = "macos")]
fn apply_apple_gpu_snapshot(gpus: &mut [GpuInfo]) {
    let Some(gpu) = gpus
        .iter_mut()
        .find(|gpu| gpu.vendor.eq_ignore_ascii_case("Apple"))
    else {
        return;
    };
    if let Some(utilization) = gpu_snapshot().and_then(|snapshot| snapshot.utilization) {
        gpu.utilization = Some(utilization);
    }
}

fn deduplicate_gpus(gpus: &mut Vec<GpuInfo>) {
    let mut seen = std::collections::HashSet::new();
    gpus.retain(|gpu| {
        let key = gpu.name.to_ascii_lowercase();
        if seen.contains(&key) {
            false
        } else {
            seen.insert(key);
            true
        }
    });
}

pub struct GpuSnapshot {
    pub name: String,
    pub utilization: Option<f32>,
    pub memory_used: Option<u64>,
    pub memory_total: Option<u64>,
}

#[cfg(windows)]
pub fn gpu_snapshot() -> Option<GpuSnapshot> {
    if let Some(snapshot) = nvidia_smi_snapshot() {
        return Some(snapshot);
    }
    // Integrated and non-NVIDIA adapters have no nvidia-smi. The Windows counters still
    // report device-wide load and memory; the adapter capacity comes from the hardware
    // detection snapshot because the counters expose usage only.
    let usage = windows_gpu_usage();
    if usage.utilization.is_none() && usage.dedicated_used.is_none() && usage.shared_used.is_none()
    {
        return None;
    }
    let primary = primary_windows_gpu();
    let integrated = primary.map(|gpu| gpu.adapter_type == "integrated").unwrap_or(false);
    Some(GpuSnapshot {
        name: primary.map(|gpu| gpu.name.clone()).unwrap_or_default(),
        utilization: usage.utilization,
        memory_used: usage.memory_used(integrated),
        memory_total: if integrated {
            None
        } else {
            primary.and_then(|gpu| gpu.vram_total)
        },
    })
}

#[cfg(windows)]
fn nvidia_smi_snapshot() -> Option<GpuSnapshot> {
    let output = run_nvidia_smi(&[
        "--query-gpu=name,utilization.gpu,memory.used,memory.total",
        "--format=csv,noheader,nounits",
    ])?;
    let first = output.lines().next()?;
    let parts: Vec<&str> = first.split(',').map(str::trim).collect();
    if parts.len() < 4 {
        return None;
    }
    let to_bytes = |value: &str| {
        value
            .parse::<f64>()
            .ok()
            .map(|mb| (mb * 1024.0 * 1024.0) as u64)
    };
    Some(GpuSnapshot {
        name: parts[0].to_string(),
        utilization: parts[1].parse().ok(),
        memory_used: to_bytes(parts[2]),
        memory_total: to_bytes(parts[3]),
    })
}

/// The WMI adapter list never changes while the app runs, so query it once and reuse it
/// for the monitor loop.
#[cfg(windows)]
fn primary_windows_gpu() -> Option<&'static GpuInfo> {
    static PRIMARY: std::sync::OnceLock<Option<GpuInfo>> = std::sync::OnceLock::new();
    PRIMARY
        .get_or_init(|| detect_wmi_gpus().into_iter().next())
        .as_ref()
}

/// Apple Silicon exposes device-wide GPU statistics through the AGXAccelerator
/// driver's `PerformanceStatistics` dictionary. `ioreg` reads it without root and
/// takes a few milliseconds, which is cheap enough for the 2-second monitor loop.
#[cfg(target_os = "macos")]
pub fn gpu_snapshot() -> Option<GpuSnapshot> {
    let output = run_mac_command(
        "/usr/sbin/ioreg",
        &["-r", "-c", "AGXAccelerator", "-d", "1", "-l"],
    )?;
    let raw_utilization =
        mac_ioreg_number(&output, "Device Utilization %").map(|value| value as f32);
    let utilization = GPU_UTIL_SMOOTHER
        .lock()
        .map(|mut smoother| smoother.push(raw_utilization))
        .unwrap_or(raw_utilization);
    let memory_used = mac_ioreg_number(&output, "In use system memory")
        .or_else(|| mac_ioreg_number(&output, "Alloc system memory"))
        .map(|value| value as u64);
    if utilization.is_none() && memory_used.is_none() {
        return None;
    }
    Some(GpuSnapshot {
        name: mac_ioreg_string(&output, "model").unwrap_or_else(|| "Apple GPU".into()),
        utilization,
        memory_used,
        memory_total: mac_total_memory(),
    })
}

/// The AGX driver reports an instantaneous utilization percentage that can drop
/// to 0 between frames even while the GPU is busy, which made the UI flash
/// between 0% and a real value every poll. Hold the last non-zero reading for
/// three monitor samples (about 6 seconds) before reporting idle.
#[cfg(target_os = "macos")]
struct GpuUtilSmoother {
    last: Option<f32>,
    zero_reads: u8,
}

#[cfg(target_os = "macos")]
impl GpuUtilSmoother {
    const ZERO_HOLD_SAMPLES: u8 = 3;

    fn push(&mut self, raw: Option<f32>) -> Option<f32> {
        match raw {
            Some(value) if value > 0.0 => {
                self.last = Some(value);
                self.zero_reads = 0;
                Some(value)
            }
            Some(_) => {
                self.zero_reads = self.zero_reads.saturating_add(1);
                if self.zero_reads >= Self::ZERO_HOLD_SAMPLES {
                    self.last = Some(0.0);
                    Some(0.0)
                } else {
                    Some(self.last.unwrap_or(0.0))
                }
            }
            None => self.last,
        }
    }
}

#[cfg(target_os = "macos")]
static GPU_UTIL_SMOOTHER: std::sync::Mutex<GpuUtilSmoother> =
    std::sync::Mutex::new(GpuUtilSmoother {
        last: None,
        zero_reads: 0,
    });

#[cfg(not(any(windows, target_os = "macos")))]
pub fn gpu_snapshot() -> Option<GpuSnapshot> {
    None
}

#[cfg(target_os = "macos")]
fn mac_ioreg_number(output: &str, key: &str) -> Option<f64> {
    let pattern = format!(r#""{}"\s*=\s*([0-9]+(?:\.[0-9]+)?)"#, regex::escape(key));
    regex::Regex::new(&pattern)
        .ok()?
        .captures(output)?
        .get(1)?
        .as_str()
        .parse()
        .ok()
}

#[cfg(target_os = "macos")]
fn mac_ioreg_string(output: &str, key: &str) -> Option<String> {
    let pattern = format!(r#""{}"\s*=\s*"([^"]*)""#, regex::escape(key));
    Some(
        regex::Regex::new(&pattern)
            .ok()?
            .captures(output)?
            .get(1)?
            .as_str()
            .to_string(),
    )
}

#[cfg(target_os = "macos")]
fn mac_total_memory() -> Option<u64> {
    static TOTAL: std::sync::OnceLock<Option<u64>> = std::sync::OnceLock::new();
    *TOTAL.get_or_init(|| {
        run_mac_command("/usr/sbin/sysctl", &["-n", "hw.memsize"])
            .and_then(|value| value.trim().parse::<u64>().ok())
    })
}

/// Per-process VRAM usage, keyed by Windows PID. nvidia-smi exposes used memory per
/// compute process; GPU utilization itself remains device-wide.
#[cfg(windows)]
pub fn gpu_process_memory_map() -> HashMap<u32, u64> {
    let mut map = HashMap::new();
    for field in ["used_memory", "used_gpu_memory"] {
        let query = format!("--query-compute-apps=pid,{field}");
        let Some(output) = run_nvidia_smi(&[query.as_str(), "--format=csv,noheader,nounits"])
        else {
            continue;
        };
        for line in output.lines() {
            let parts: Vec<&str> = line.split(',').map(str::trim).collect();
            if parts.len() < 2 {
                continue;
            }
            let Ok(pid) = parts[0].parse::<u32>() else {
                continue;
            };
            if let Ok(mb) = parts[1].parse::<f64>() {
                map.insert(pid, (mb * 1024.0 * 1024.0) as u64);
            }
        }
        if !map.is_empty() {
            break;
        }
    }
    map
}

/// Apple Silicon unified memory cannot be attributed to a single process through
/// public APIs, so the map is empty. The monitor reports device-wide GPU memory
/// from `ioreg` instead.
#[cfg(not(windows))]
pub fn gpu_process_memory_map() -> std::collections::HashMap<u32, u64> {
    std::collections::HashMap::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_basic_system_information() {
        let info = detect_system_info(None).expect("hardware detection");
        assert!(info.memory_total > 0);
        assert!(!info.cpu_brand.is_empty());
        assert!(info.cpu_threads > 0);
        assert!(!info.detected_at.is_empty());
        assert!(!info.device_type.is_empty());
        assert!(info.gpus.iter().all(|gpu| !gpu.name.is_empty()));
        assert!(info.gpus.iter().all(|gpu| !gpu.adapter_type.is_empty()));
    }

    #[test]
    fn parses_modern_cuda_version_format() {
        let sample = "| NVIDIA-SMI 610.60 KMD Version: 610.60 CUDA UMD Version: 13.3 |";
        let re = regex::Regex::new(r"CUDA(?:\s+UMD)?\s+Version:\s*([0-9.]+)").unwrap();
        let version = re
            .captures(sample)
            .and_then(|caps| caps.get(1))
            .map(|m| m.as_str().to_string());
        assert_eq!(version.as_deref(), Some("13.3"));
    }

    #[test]
    fn parses_nvidia_driver_major() {
        assert_eq!(parse_driver_major("580.196.07"), Some(580));
        assert_eq!(parse_driver_major(" 610.60 "), Some(610));
        assert_eq!(parse_driver_major("unknown"), None);
    }

    #[cfg(windows)]
    #[test]
    fn aligns_vulkan_memory_with_nvidia_smi() {
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let manager = RuntimeManager::new(Some(&root));
        if !manager
            .build_dir(crate::models::RuntimeType::Vulkan)
            .join("llama-server.exe")
            .is_file()
        {
            return;
        }
        let info = detect_system_info(Some(&manager)).expect("hardware detection");
        let Some(vulkan) = info.vulkan else {
            return;
        };
        if !vulkan.available {
            return;
        }
        let Some(nvidia) = info.gpus.iter().find(|gpu| gpu.source == "nvidia-smi") else {
            return;
        };
        let device_name = vulkan.device_name.as_deref().unwrap_or_default();
        if !gpu_names_match(&nvidia.name, device_name) {
            return;
        }
        assert_eq!(vulkan.device_memory_total, nvidia.vram_total);
        assert_eq!(
            vulkan.device_memory_free,
            Some(
                nvidia
                    .vram_total
                    .unwrap_or(0)
                    .saturating_sub(nvidia.vram_used.unwrap_or(0))
            )
        );
    }

    #[cfg(windows)]
    #[test]
    fn reads_windows_gpu_counters() {
        // The GPU performance counter classes exist on Windows 10+; absence is tolerated
        // so the app still builds and runs in minimal VMs.
        let usage = windows_gpu_usage();
        if let Some(utilization) = usage.utilization {
            assert!((0.0..=100.0).contains(&utilization));
        }
        println!(
            "gpu counters: utilization={:?} dedicated={:?} shared={:?}",
            usage.utilization, usage.dedicated_used, usage.shared_used
        );
    }

    #[cfg(windows)]
    #[test]
    fn reports_busiest_engine_as_device_utilization() {
        assert_eq!(max_engine_utilization(&[]), None);
        assert_eq!(max_engine_utilization(&[0]), Some(0.0));
        assert_eq!(max_engine_utilization(&[3, 42, 7]), Some(42.0));
        assert_eq!(max_engine_utilization(&[120]), Some(100.0));
    }

    #[test]
    fn sums_counter_rows() {
        assert_eq!(sum_counter([].into_iter()), None);
        assert_eq!(sum_counter([0u64].into_iter()), Some(0));
        assert_eq!(sum_counter([1u64, 2, 3].into_iter()), Some(6));
    }

    #[cfg(windows)]
    #[test]
    fn includes_shared_memory_on_integrated_gpus() {
        let usage = WindowsGpuUsage {
            utilization: Some(12.0),
            dedicated_used: Some(128 * 1024 * 1024),
            shared_used: Some(512 * 1024 * 1024),
        };
        assert_eq!(usage.memory_used(true), Some(640 * 1024 * 1024));
        assert_eq!(usage.memory_used(false), Some(128 * 1024 * 1024));
        let empty = WindowsGpuUsage::default();
        assert_eq!(empty.memory_used(true), None);
        assert_eq!(empty.memory_used(false), None);
    }

    #[cfg(windows)]
    #[test]
    fn matches_vulkan_and_nvidia_smi_device_names() {
        assert!(gpu_names_match(
            "NVIDIA GeForce RTX 4060",
            "NVIDIA GeForce RTX 4060"
        ));
        assert!(gpu_names_match(
            "NVIDIA GeForce RTX 4060 Laptop GPU",
            "NVIDIA GeForce RTX 4060"
        ));
        assert!(gpu_names_match(
            "AMD Radeon(TM) Graphics",
            "AMD Radeon Graphics"
        ));
        assert!(!gpu_names_match(
            "Intel(R) Arc(TM) A770 Graphics",
            "NVIDIA GeForce RTX 4060"
        ));
    }

    #[cfg(windows)]
    #[test]
    fn enforces_r580_driver_minimum() {
        assert!(cuda_driver_compatible(Some("580.196.07")));
        assert!(cuda_driver_compatible(Some("610.60")));
        assert!(!cuda_driver_compatible(Some("575.57.08")));
        assert!(cuda_driver_compatible(None));
    }

    #[cfg(windows)]
    #[test]
    fn accepts_r580_minor_version_compatibility() {
        let warning = cuda_architecture_warning(Some(580), Some("8.9"));
        assert!(warning.is_none());
        let warning = cuda_architecture_warning(Some(610), Some("8.6"));
        assert!(warning.is_none());
    }

    #[cfg(windows)]
    #[test]
    fn warns_for_ptx_only_architectures_before_r620() {
        assert!(cuda_architecture_warning(Some(580), Some("7.5")).is_some());
        assert!(cuda_architecture_warning(Some(610), Some("8.0")).is_some());
        assert!(cuda_architecture_warning(Some(620), Some("7.5")).is_none());
    }

    #[test]
    fn classifies_device_form_factors() {
        assert_eq!(classify_device(Some(1), Some(&[3])), "desktop");
        assert_eq!(classify_device(Some(2), Some(&[10])), "laptop");
        assert_eq!(classify_device(Some(1), Some(&[35])), "mini_pc");
        assert_eq!(classify_device(None, Some(&[9])), "laptop");
        assert_eq!(classify_device(None, None), "unknown");
    }

    #[test]
    fn classifies_mac_hardware_models() {
        assert_eq!(classify_mac_device("MacBookPro18,3"), "laptop");
        assert_eq!(classify_mac_device("MacBookAir10,1"), "laptop");
        assert_eq!(classify_mac_device("Macmini9,1"), "mini_pc");
        assert_eq!(classify_mac_device("MacStudio1,1"), "desktop");
        assert_eq!(classify_mac_device("MacPro7,1"), "desktop");
        assert_eq!(classify_mac_device("iMac21,1"), "desktop");
        assert_eq!(classify_mac_device("VirtualMac2,1"), "unknown");
    }

    #[test]
    fn classifies_integrated_and_discrete_gpus() {
        assert_eq!(
            classify_adapter("NVIDIA", "NVIDIA GeForce RTX 4060"),
            "discrete"
        );
        assert_eq!(
            classify_adapter("Intel", "Intel(R) UHD Graphics 630"),
            "integrated"
        );
        assert_eq!(
            classify_adapter("Intel", "Intel(R) Arc(TM) Graphics"),
            "integrated"
        );
        assert_eq!(
            classify_adapter("Intel", "Intel(R) Arc(TM) A770 Graphics"),
            "discrete"
        );
        assert_eq!(
            classify_adapter("AMD", "AMD Radeon(TM) Graphics"),
            "integrated"
        );
        assert_eq!(
            classify_adapter("AMD", "AMD Radeon RX 7900 XTX"),
            "discrete"
        );
        assert_eq!(
            classify_adapter("Unknown", "Microsoft Basic Display Adapter"),
            "unknown"
        );
        assert_eq!(classify_adapter("Apple", "Apple M1 Pro"), "integrated");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn parses_ioreg_gpu_statistics() {
        let sample = r#"+-o AGXAcceleratorG13X
      "model" = "Apple M1 Pro"
      "PerformanceStatistics" = {"In use system memory (driver)"=0,"Alloc system memory"=8999518208,"Tiler Utilization %"=15,"Device Utilization %"=16,"In use system memory"=5236899840}
      "gpu-core-count" = 14"#;
        assert_eq!(mac_ioreg_number(sample, "Device Utilization %"), Some(16.0));
        assert_eq!(
            mac_ioreg_number(sample, "In use system memory").map(|value| value as u64),
            Some(5_236_899_840)
        );
        assert_eq!(
            mac_ioreg_string(sample, "model").as_deref(),
            Some("Apple M1 Pro")
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn holds_gpu_utilization_through_zero_readings() {
        let mut smoother = GpuUtilSmoother {
            last: None,
            zero_reads: 0,
        };
        assert_eq!(smoother.push(Some(0.0)), Some(0.0));
        assert_eq!(smoother.push(Some(16.0)), Some(16.0));
        assert_eq!(smoother.push(Some(0.0)), Some(16.0));
        assert_eq!(smoother.push(Some(0.0)), Some(16.0));
        assert_eq!(smoother.push(Some(0.0)), Some(0.0));
        assert_eq!(smoother.push(Some(24.0)), Some(24.0));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_live_apple_gpu_snapshot() {
        let Some(snapshot) = gpu_snapshot() else {
            // Virtualized macOS runners expose no AGXAccelerator statistics.
            return;
        };
        assert!(snapshot.memory_total.unwrap_or(0) > 0);
        assert!(snapshot.utilization.is_some() || snapshot.memory_used.is_some());
        if let Some(utilization) = snapshot.utilization {
            assert!((0.0..=100.0).contains(&utilization));
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn detects_apple_silicon_metal() {
        let info = detect_system_info(None).expect("hardware detection");
        let metal = info.metal.expect("macOS system info must include Metal");
        if cfg!(target_arch = "aarch64") {
            if !metal.available {
                // Virtualized runners report Metal without a usable AGX device.
                return;
            }
            assert!(metal.unified_memory);
            assert!(metal.device_name.is_some());
        }
        assert!(!info.cuda.available);
        assert!(!info.gpus.is_empty());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reports_apple_gpu_utilization_after_detection() {
        if !cfg!(target_arch = "aarch64") {
            return;
        }
        let info = detect_system_info(None).expect("hardware detection");
        let Some(gpu) = info
            .gpus
            .iter()
            .find(|gpu| gpu.vendor.eq_ignore_ascii_case("Apple"))
        else {
            // Virtualized runners enumerate no Apple GPU.
            return;
        };
        let Some(utilization) = gpu.utilization else {
            // Without AGX counters there is nothing to assert on a virtualized host.
            return;
        };
        assert!((0.0..=100.0).contains(&utilization));
    }
}
