use crate::database::now_rfc3339;
use crate::error::{AppError, AppResult};
use crate::models::{CudaInfo, GpuInfo, SystemInfo};
use std::collections::HashMap;
use std::os::windows::process::CommandExt;
use std::process::Command;
use sysinfo::System;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// CUDA 13.x applications run on R580+ drivers through CUDA minor version
/// compatibility. R620 is the branch that ships with CUDA 13.5.
const MIN_CUDA_DRIVER_MAJOR: u32 = 580;
const FULL_FEATURE_CUDA_DRIVER_MAJOR: u32 = 620;

/// Native SASS architectures found in the pinned b12921 CUDA 13.5
/// `ggml-cuda.dll`. Keep this list in sync with
/// `resources/runtime/llama.cpp/manifest.json` when upgrading llama.cpp.
const NATIVE_CUDA_COMPUTE_CAPABILITIES: &[&str] = &["8.6", "8.9", "10.3", "12.0", "12.1"];

pub fn detect_system_info() -> AppResult<SystemInfo> {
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
            "No NVIDIA GPU was detected. CUDA requires an NVIDIA GPU; Intel and AMD GPUs use the CPU runtime."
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

    Ok(SystemInfo {
        os_name: System::name().unwrap_or_else(|_| "Windows".into()),
        os_version: System::long_os_version()
            .or_else(|_| System::os_version())
            .unwrap_or_else(|_| "Unknown".into()),
        architecture: std::env::consts::ARCH.to_string(),
        device_type,
        cpu_brand,
        cpu_cores,
        cpu_threads,
        memory_total: system.total_memory(),
        memory_available: system.available_memory(),
        gpus,
        cuda,
        detected_at: now_rfc3339(),
    })
}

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

fn parse_driver_major(version: &str) -> Option<u32> {
    version.trim().split('.').next()?.parse::<u32>().ok()
}

/// Unknown driver versions are allowed through; the CUDA availability check
/// still requires `nvidia-smi`, so an unknown version is reported separately.
fn cuda_driver_compatible(version: Option<&str>) -> bool {
    version
        .and_then(parse_driver_major)
        .map(|major| major >= MIN_CUDA_DRIVER_MAJOR)
        .unwrap_or(true)
}

/// Warn when the bundled CUDA 13.5 build has no native SASS for this GPU and the
/// installed driver is older than the R620 branch. Such GPUs rely on PTX JIT,
/// and the CUDA 13.5 PTX ISA is only supported by R620+ drivers.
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
#[derive(Debug, serde::Deserialize)]
struct Win32ComputerSystem {
    #[serde(rename = "PCSystemType")]
    pc_system_type: Option<u16>,
}

#[allow(non_snake_case)]
#[derive(Debug, serde::Deserialize)]
struct Win32SystemEnclosure {
    #[serde(rename = "ChassisTypes")]
    chassis_types: Option<Vec<u16>>,
}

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

/// Chassis types follow the SMBIOS/WMI `Win32_SystemEnclosure.ChassisTypes` list.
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

/// Best-effort classification from the adapter name. Windows does not expose a
/// reliable integrated/discrete flag, so this is used only for display and hints.
fn classify_adapter(vendor: &str, name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    match vendor {
        "NVIDIA" => "discrete",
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

pub fn gpu_snapshot() -> Option<GpuSnapshot> {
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

/// Per-process VRAM usage, keyed by Windows PID. nvidia-smi exposes used memory per
/// compute process; GPU utilization itself remains device-wide.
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_basic_system_information() {
        let info = detect_system_info().expect("hardware detection");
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

    #[test]
    fn enforces_r580_driver_minimum() {
        assert!(cuda_driver_compatible(Some("580.196.07")));
        assert!(cuda_driver_compatible(Some("610.60")));
        assert!(!cuda_driver_compatible(Some("575.57.08")));
        assert!(cuda_driver_compatible(None));
    }

    #[test]
    fn accepts_r580_minor_version_compatibility() {
        let warning = cuda_architecture_warning(Some(580), Some("8.9"));
        assert!(warning.is_none());
        let warning = cuda_architecture_warning(Some(610), Some("8.6"));
        assert!(warning.is_none());
    }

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
    }
}
