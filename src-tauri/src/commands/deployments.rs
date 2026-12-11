use crate::core::deployment_manager::find_available_port;
use crate::core::hardware_manager::{gpu_process_memory_map, gpu_snapshot, primary_gpu_hint};
use crate::core::process_manager::{log_path_for, read_log_file};
use crate::core::security::unprotect_secret;
use crate::core::token_usage::{self, TokenUsage};
use crate::database::now_rfc3339;
use crate::error::{AppError, AppResult};
use crate::models::{
    DeploymentApiInfo, DeploymentInput, DeploymentLog, DeploymentMetrics, DeploymentView,
};
use crate::state::AppState;
use std::time::Duration;
use sysinfo::{CpuRefreshKind, Pid, ProcessesToUpdate, RefreshKind, System};
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub fn get_available_port(host: String, preferred: u16) -> AppResult<u16> {
    find_available_port(&host, preferred)
}

#[tauri::command]
pub fn get_deployments(state: State<'_, AppState>) -> AppResult<Vec<DeploymentView>> {
    state.deployments.list()
}

#[tauri::command]
pub fn get_deployment(
    state: State<'_, AppState>,
    deployment_id: String,
) -> AppResult<DeploymentView> {
    state.deployments.get_view(&deployment_id)
}

#[tauri::command]
pub fn get_deployment_status(
    state: State<'_, AppState>,
    deployment_id: String,
) -> AppResult<DeploymentView> {
    state.deployments.get_view(&deployment_id)
}

#[tauri::command]
pub fn create_deployment(
    app: AppHandle,
    state: State<'_, AppState>,
    input: DeploymentInput,
) -> AppResult<DeploymentView> {
    let view = state.deployments.create(&input)?;
    let _ = app.emit("deployment-config-changed", view.clone());
    Ok(view)
}

#[tauri::command]
pub fn update_deployment(
    app: AppHandle,
    state: State<'_, AppState>,
    deployment_id: String,
    input: DeploymentInput,
) -> AppResult<DeploymentView> {
    let view = state.deployments.update(&deployment_id, &input)?;
    let _ = app.emit("deployment-config-changed", view.clone());
    Ok(view)
}

#[tauri::command]
pub fn delete_deployment(
    app: AppHandle,
    state: State<'_, AppState>,
    deployment_id: String,
) -> AppResult<()> {
    state.chat.cancel(&deployment_id);
    state.deployments.delete(&deployment_id)?;
    let _ = app.emit("deployment-deleted", deployment_id);
    Ok(())
}

#[tauri::command]
pub fn start_deployment(
    app: AppHandle,
    state: State<'_, AppState>,
    deployment_id: String,
) -> AppResult<DeploymentView> {
    state.deployments.start_with_handle(&app, &deployment_id)
}

#[tauri::command]
pub fn stop_deployment(
    state: State<'_, AppState>,
    deployment_id: String,
) -> AppResult<DeploymentView> {
    state.chat.cancel(&deployment_id);
    state.deployments.stop(&deployment_id)
}

#[tauri::command]
pub fn restart_deployment(
    app: AppHandle,
    state: State<'_, AppState>,
    deployment_id: String,
) -> AppResult<DeploymentView> {
    state.chat.cancel(&deployment_id);
    state.deployments.restart_with_handle(&app, &deployment_id)
}

#[tauri::command]
pub fn get_deployment_logs(
    state: State<'_, AppState>,
    deployment_id: String,
    limit: Option<usize>,
) -> AppResult<Vec<DeploymentLog>> {
    let limit = limit.unwrap_or(500).clamp(1, 5_000);
    if let Some(process) = state.processes.get(&deployment_id) {
        if process.log_tail.lock().unwrap().is_empty() {
            let path = log_path_for(&state.paths.deployment_logs_dir, &deployment_id);
            if path.exists() {
                return read_log_file(&path, &deployment_id, limit);
            }
        }
    }
    let logs = state.processes.tail_logs(&deployment_id, limit)?;
    if logs.is_empty() {
        let path = log_path_for(&state.paths.deployment_logs_dir, &deployment_id);
        if path.exists() {
            return read_log_file(&path, &deployment_id, limit);
        }
    }
    Ok(logs)
}

#[tauri::command]
pub fn clear_deployment_logs(state: State<'_, AppState>, deployment_id: String) -> AppResult<()> {
    if state.processes.get(&deployment_id).is_some() {
        return state.processes.clear_logs(&deployment_id);
    }
    let path = log_path_for(&state.paths.deployment_logs_dir, &deployment_id);
    if path.exists() {
        std::fs::write(
            &path,
            format!("===== Log cleared {} =====\n", now_rfc3339()),
        )?;
    }
    Ok(())
}

#[tauri::command]
pub fn get_deployment_api_info(
    state: State<'_, AppState>,
    deployment_id: String,
) -> AppResult<DeploymentApiInfo> {
    state.deployments.api_info(&deployment_id)
}

/// Explicit user action only: decrypt a saved API key so the UI can put it on the
/// clipboard. It is never included in normal deployment payloads.
#[tauri::command]
pub fn get_deployment_api_key(
    state: State<'_, AppState>,
    deployment_id: String,
) -> AppResult<String> {
    let deployment = state
        .db
        .deployment(&deployment_id)?
        .ok_or_else(|| AppError::new("deployment_not_found", "Deployment not found."))?;
    if !deployment.api_key_enabled {
        return Err(AppError::new(
            "api_key_disabled",
            "API key authentication is disabled for this deployment.",
        ));
    }
    let blob = state
        .db
        .deployment_api_key(&deployment_id)?
        .ok_or_else(|| {
            AppError::new(
                "api_key_missing",
                "No API key is stored for this deployment.",
            )
        })?;
    unprotect_secret(&blob)
}

#[tauri::command]
pub async fn get_deployment_metrics(
    state: State<'_, AppState>,
    deployment_id: String,
) -> AppResult<Option<DeploymentMetrics>> {
    let Some(process) = state.processes.get(&deployment_id) else {
        return Ok(None);
    };
    if !process.is_active() {
        return Ok(None);
    }
    let pid = process.pid;
    let started = process.started_at;
    let host = process.host.clone();
    let port = process.port;
    let api_key = process.api_key.clone();
    let usage_task = async {
        let client = token_usage::client()?;
        token_usage::fetch(&client, &host, port, api_key.as_deref()).await
    };
    // Windows GPU counters report usage but not adapter capacity; the total comes from
    // the last hardware detection pass.
    let (hardware_gpu_name, hardware_gpu_total) = state
        .hardware
        .read()
        .map(|info| primary_gpu_hint(&info))
        .unwrap_or((None, None));
    let deployment_id_for_task = deployment_id.clone();
    let metrics_task = tokio::task::spawn_blocking(move || {
        let sys_pid = Pid::from_u32(pid);
        let mut system = System::new_with_specifics(
            RefreshKind::nothing().with_cpu(CpuRefreshKind::everything()),
        )
        .ok();
        if let Some(system) = system.as_mut() {
            // CPU percentages are deltas. The first refresh only records the process CPU time,
            // the next establishes the baseline and the one after it produces the actual value.
            let pids = [sys_pid];
            system.refresh_processes(ProcessesToUpdate::Some(&pids), true);
            let interval = sysinfo::MINIMUM_CPU_UPDATE_INTERVAL + Duration::from_millis(50);
            std::thread::sleep(interval);
            system.refresh_processes(ProcessesToUpdate::Some(&pids), true);
            std::thread::sleep(interval);
            system.refresh_processes(ProcessesToUpdate::Some(&pids), true);
            system.refresh_memory();
        }
        let process = system.as_ref().and_then(|system| system.process(sys_pid));
        // sysinfo reports process CPU per logical core (100% = one core); normalize to a
        // 0–100% share of the whole system.
        let cpu_count = system
            .as_ref()
            .map(|system| system.cpus().len().max(1))
            .unwrap_or(1) as f32;
        let gpu = gpu_snapshot();
        let gpu_process_memory = gpu_process_memory_map();
        let process_vram = gpu_process_memory.get(&pid).copied();
        let device_vram = gpu.as_ref().and_then(|gpu| gpu.memory_used);
        let gpu_name = gpu
            .as_ref()
            .map(|gpu| gpu.name.clone())
            .filter(|name| !name.is_empty())
            .or(hardware_gpu_name);
        let gpu_memory_total = gpu
            .as_ref()
            .and_then(|gpu| gpu.memory_total)
            .or(hardware_gpu_total);
        DeploymentMetrics {
            deployment_id: deployment_id_for_task,
            timestamp: now_rfc3339(),
            pid: Some(pid),
            cpu_percent: process.map(|process| (process.cpu_usage() / cpu_count).clamp(0.0, 100.0)),
            memory_bytes: process.map(|process| process.memory()),
            uptime_seconds: Some(
                chrono::Utc::now()
                    .signed_duration_since(started)
                    .num_seconds()
                    .max(0) as u64,
            ),
            prompt_tokens: None,
            prompt_cached_tokens: None,
            generated_tokens: None,
            tokens_per_second: None,
            gpu_name,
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
            system_memory_used: system.as_ref().map(|system| system.used_memory()),
            system_memory_total: system.as_ref().map(|system| system.total_memory()),
            source: if cfg!(windows) {
                "windows+nvidia-smi"
            } else if cfg!(target_os = "macos") {
                "macos+ioreg"
            } else {
                "sysinfo"
            }
            .into(),
        }
    });
    let (metrics, usage) = tokio::join!(metrics_task, usage_task);
    let mut metrics = metrics.map_err(|err| AppError::new("metrics_failed", err.to_string()))?;
    if let Some(usage) = usage {
        metrics.prompt_tokens = usage.prompt_tokens;
        metrics.prompt_cached_tokens = usage.prompt_cached_tokens;
        metrics.generated_tokens = usage.generated_tokens;
        metrics.tokens_per_second = usage.tokens_per_second;
    }
    Ok(Some(metrics))
}

/// Final token counters for a run that is about to be stopped. Unlike
/// [`get_deployment_metrics`] this skips CPU and GPU sampling, so a stop only pays for
/// one local `/metrics` read with a tight deadline.
#[tauri::command]
pub async fn get_deployment_token_usage(
    state: State<'_, AppState>,
    deployment_id: String,
) -> AppResult<Option<TokenUsage>> {
    const SNAPSHOT_TIMEOUT: Duration = Duration::from_millis(300);
    let Some(process) = state.processes.get(&deployment_id) else {
        return Ok(None);
    };
    if !process.is_active() {
        return Ok(None);
    }
    let host = process.host.clone();
    let port = process.port;
    let api_key = process.api_key.clone();
    let Some(client) = token_usage::client_with_timeout(SNAPSHOT_TIMEOUT) else {
        return Ok(None);
    };
    Ok(token_usage::fetch(&client, &host, port, api_key.as_deref()).await)
}
