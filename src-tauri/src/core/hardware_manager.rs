use crate::database::now_rfc3339;
use crate::error::{AppError, AppResult};
use crate::models::{CudaInfo, GpuInfo, SystemInfo};
use std::collections::HashMap;
use std::os::windows::process::CommandExt;
use std::process::Command;
use sysinfo::System;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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

    let mut gpus = detect_nvidia_gpus();
    let (cuda_version, nvidia_smi_available) = detect_cuda_version(&gpus);
    if gpus.is_empty() || gpus.iter().all(|gpu| gpu.source != "wmi") {
        gpus.extend(detect_wmi_gpus());
    }
    deduplicate_gpus(&mut gpus);

    let cuda_device = gpus
        .iter()
        .find(|gpu| gpu.name.to_ascii_lowercase().contains("nvidia"))
        .map(|gpu| gpu.name.clone());
    let cuda_error = if !nvidia_smi_available {
        Some("nvidia-smi was not found. NVIDIA GPU metrics are unavailable.".into())
    } else if cuda_version.is_none() {
        Some("nvidia-smi is available but the CUDA version could not be parsed.".into())
    } else {
        None
    };
    let cuda = CudaInfo {
        available: nvidia_smi_available && cuda_version.is_some(),
        driver_cuda_version: cuda_version,
        device_name: cuda_device,
        nvidia_smi_available,
        error: cuda_error,
    };

    Ok(SystemInfo {
        os_name: System::name().unwrap_or_else(|_| "Windows".into()),
        os_version: System::long_os_version()
            .or_else(|_| System::os_version())
            .unwrap_or_else(|_| "Unknown".into()),
        architecture: std::env::consts::ARCH.to_string(),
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
    let Some(output) = run_nvidia_smi(&[
        "--query-gpu=name,memory.total,memory.used,utilization.gpu,driver_version",
        "--format=csv,noheader,nounits",
    ]) else {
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
                source: "nvidia-smi".into(),
            })
        })
        .collect()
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
struct Win32VideoController {
    #[serde(rename = "Name")]
    name: Option<String>,
    #[serde(rename = "DriverVersion")]
    driver_version: Option<String>,
    #[serde(rename = "AdapterRAM")]
    adapter_ram: Option<u64>,
}

fn detect_wmi_gpus() -> Vec<GpuInfo> {
    let result = (|| -> Result<Vec<GpuInfo>, String> {
        let connection = wmi::WMIConnection::new().map_err(|err| err.to_string())?;
        let rows: Vec<Win32VideoController> = connection
            .raw_query("SELECT Name, DriverVersion, AdapterRAM FROM Win32_VideoController")
            .map_err(|err| err.to_string())?;
        Ok(rows
            .into_iter()
            .filter_map(|row| {
                let name = row.name?;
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
                Some(GpuInfo {
                    name,
                    vendor: vendor.to_string(),
                    vram_total: row
                        .adapter_ram
                        .filter(|value| *value > 0 && *value < 128 * 1024 * 1024 * 1024),
                    vram_used: None,
                    driver_version: row.driver_version,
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
}
