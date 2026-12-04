use crate::core::hardware_manager::{gpu_process_memory_map, gpu_snapshot};
use crate::core::process_manager::ProcessManager;
use crate::database::now_rfc3339;
use crate::models::DeploymentMetrics;
use std::sync::Arc;
use std::time::Duration;
use sysinfo::{Pid, ProcessesToUpdate, System};
use tauri::{AppHandle, Emitter};

pub fn start(app: AppHandle, processes: Arc<ProcessManager>) {
    tauri::async_runtime::spawn(async move {
        let Ok(mut system) = System::new() else {
            return;
        };
        system.refresh_memory();
        loop {
            let active = processes.active_pids();
            if active.is_empty() {
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }
            let pids: Vec<Pid> = active
                .iter()
                .map(|(_, pid, _)| Pid::from_u32(*pid))
                .collect();
            system.refresh_processes(ProcessesToUpdate::Some(&pids), true);
            system.refresh_memory();
            let gpu = tokio::task::spawn_blocking(gpu_snapshot)
                .await
                .ok()
                .flatten();
            let gpu_process_memory = tokio::task::spawn_blocking(gpu_process_memory_map)
                .await
                .unwrap_or_default();
            let total_memory = system.total_memory();
            let used_memory = system.used_memory();
            for (deployment_id, pid, started) in active {
                let process = system.process(Pid::from_u32(pid));
                let process_vram = gpu_process_memory.get(&pid).copied();
                let device_vram = gpu.as_ref().and_then(|gpu| gpu.memory_used);
                let metrics = DeploymentMetrics {
                    deployment_id,
                    timestamp: now_rfc3339(),
                    pid: Some(pid),
                    cpu_percent: process.map(|process| process.cpu_usage()),
                    memory_bytes: process.map(|process| process.memory()),
                    uptime_seconds: Some(
                        chrono::Utc::now()
                            .signed_duration_since(started)
                            .num_seconds()
                            .max(0) as u64,
                    ),
                    gpu_name: gpu.as_ref().map(|gpu| gpu.name.clone()),
                    gpu_utilization: gpu.as_ref().and_then(|gpu| gpu.utilization),
                    gpu_memory_used: process_vram.or(device_vram),
                    gpu_memory_total: gpu.as_ref().and_then(|gpu| gpu.memory_total),
                    gpu_memory_scope: if process_vram.is_some() {
                        Some("process".into())
                    } else if device_vram.is_some() {
                        Some("device".into())
                    } else {
                        None
                    },
                    system_memory_used: Some(used_memory),
                    system_memory_total: Some(total_memory),
                    source: if cfg!(windows) {
                        "windows+nvidia-smi"
                    } else if cfg!(target_os = "macos") {
                        "macos+sysinfo"
                    } else {
                        "sysinfo"
                    }
                    .into(),
                };
                let _ = app.emit("deployment-metrics", metrics);
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    });
}
