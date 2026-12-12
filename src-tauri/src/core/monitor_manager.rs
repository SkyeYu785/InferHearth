use crate::core::hardware_manager::{gpu_process_memory_map, gpu_snapshot, primary_gpu_hint};
use crate::core::process_manager::ProcessManager;
use crate::core::token_usage::{self, TokenUsage};
use crate::database::now_rfc3339;
use crate::models::{DeploymentMetrics, SystemInfo};
use futures_util::future::join_all;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, RwLock};
use std::time::Duration;
use sysinfo::{CpuRefreshKind, Pid, ProcessesToUpdate, RefreshKind, System};
use tauri::{AppHandle, Emitter};

pub fn start(
    app: AppHandle,
    processes: Arc<ProcessManager>,
    hardware: Arc<RwLock<SystemInfo>>,
) {
    tauri::async_runtime::spawn(async move {
        // Process CPU usage is scaled by the CPU count, so the CPU list must be loaded even
        // though this manager only refreshes specific processes.
        let Ok(mut system) = System::new_with_specifics(
            RefreshKind::nothing().with_cpu(CpuRefreshKind::everything()),
        ) else {
            return;
        };
        system.refresh_memory();
        let token_client = token_usage::client();
        let mut warmed: HashSet<u32> = HashSet::new();
        loop {
            let active = processes.active_pids();
            if active.is_empty() {
                warmed.clear();
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }
            let active_pids: HashSet<u32> = active.iter().map(|(_, pid, _)| *pid).collect();
            warmed.retain(|pid| active_pids.contains(pid));
            let pids: Vec<Pid> = active
                .iter()
                .map(|(_, pid, _)| Pid::from_u32(*pid))
                .collect();
            system.refresh_processes(ProcessesToUpdate::Some(&pids), true);
            // A newly observed process needs two more samples before `cpu_usage` is meaningful:
            // the first only records the baseline, and the second produces the actual delta.
            let new_pids: Vec<Pid> = active_pids
                .iter()
                .filter(|pid| !warmed.contains(pid))
                .map(|pid| Pid::from_u32(*pid))
                .collect();
            if !new_pids.is_empty() {
                let interval = sysinfo::MINIMUM_CPU_UPDATE_INTERVAL + Duration::from_millis(50);
                tokio::time::sleep(interval).await;
                system.refresh_processes(ProcessesToUpdate::Some(&new_pids), true);
                tokio::time::sleep(interval).await;
                system.refresh_processes(ProcessesToUpdate::Some(&new_pids), true);
                warmed.extend(new_pids.iter().map(|pid| pid.as_u32()));
            }
            system.refresh_memory();
            let gpu = tokio::task::spawn_blocking(gpu_snapshot)
                .await
                .ok()
                .flatten();
            let gpu_process_memory = tokio::task::spawn_blocking(gpu_process_memory_map)
                .await
                .unwrap_or_default();
            // Windows GPU counters report usage but not adapter capacity, so the memory
            // total comes from the last hardware detection pass.
            let (hardware_gpu_name, hardware_gpu_total) = {
                let info = hardware.read().unwrap();
                primary_gpu_hint(&info)
            };
            let gpu_name = gpu
                .as_ref()
                .map(|gpu| gpu.name.clone())
                .filter(|name| !name.is_empty())
                .or(hardware_gpu_name);
            let gpu_memory_total = gpu
                .as_ref()
                .and_then(|gpu| gpu.memory_total)
                .or(hardware_gpu_total);
            // Token counters live behind the local llama-server /metrics endpoint. Scrape
            // all services concurrently so one slow endpoint cannot delay the others.
            let token_usages: HashMap<String, TokenUsage> = match token_client.as_ref() {
                Some(client) => {
                    let requests = active.iter().map(|(deployment_id, _, _)| async {
                        let Some(process) = processes.get(deployment_id) else {
                            return (deployment_id.clone(), None);
                        };
                        let usage = token_usage::fetch(
                            client,
                            &process.host,
                            process.port,
                            process.api_key.as_deref(),
                        )
                        .await;
                        (deployment_id.clone(), usage)
                    });
                    join_all(requests)
                        .await
                        .into_iter()
                        .filter_map(|(deployment_id, usage)| {
                            usage.map(|usage| (deployment_id, usage))
                        })
                        .collect()
                }
                None => HashMap::new(),
            };
            let total_memory = system.total_memory();
            let used_memory = system.used_memory();
            // sysinfo reports process CPU per logical core (100% = one core), so a busy
            // llama-server can exceed 100%. Normalize to a 0–100% share of the whole system.
            let cpu_count = system.cpus().len().max(1) as f32;
            for (deployment_id, pid, started) in active {
                let usage = token_usages
                    .get(&deployment_id)
                    .copied()
                    .unwrap_or_default();
                let process = system.process(Pid::from_u32(pid));
                let process_vram = gpu_process_memory.get(&pid).copied();
                let device_vram = gpu.as_ref().and_then(|gpu| gpu.memory_used);
                let metrics = DeploymentMetrics {
                    deployment_id,
                    timestamp: now_rfc3339(),
                    pid: Some(pid),
                    cpu_percent: process
                        .map(|process| (process.cpu_usage() / cpu_count).clamp(0.0, 100.0)),
                    memory_bytes: process.map(|process| process.memory()),
                    uptime_seconds: Some(
                        chrono::Utc::now()
                            .signed_duration_since(started)
                            .num_seconds()
                            .max(0) as u64,
                    ),
                    prompt_tokens: usage.prompt_tokens,
                    prompt_cached_tokens: usage.prompt_cached_tokens,
                    generated_tokens: usage.generated_tokens,
                    tokens_per_second: usage.tokens_per_second,
                    gpu_name: gpu_name.clone(),
                    gpu_utilization: gpu.as_ref().and_then(|gpu| gpu.utilization),
                    gpu_memory_used: process_vram.or(device_vram),
                    gpu_memory_total,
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
                        "macos+ioreg"
                    } else {
                        "sysinfo"
                    }
                    .into(),
                };
                let _ = app.emit("deployment-metrics", metrics);
            }
            // One sample per second keeps live values, including the uptime clock, in step
            // instead of advancing two seconds at a time.
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    });
}
