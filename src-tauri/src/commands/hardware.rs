use crate::core::hardware_manager::detect_system_info;
use crate::error::{AppError, AppResult};
use crate::models::{GpuInfo, MemoryInfo, SystemInfo};
use crate::state::AppState;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub fn get_system_info(state: State<'_, AppState>) -> AppResult<SystemInfo> {
    Ok(state.hardware.read().unwrap().clone())
}

#[tauri::command]
pub async fn refresh_system_info(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<SystemInfo> {
    let runtime = state.runtime.clone();
    let info = tokio::task::spawn_blocking(move || detect_system_info(Some(&runtime)))
        .await
        .map_err(|err| AppError::new("hardware_detection_failed", err.to_string()))??;
    *state.hardware.write().unwrap() = info.clone();
    let _ = app.emit("hardware-info-updated", info.clone());
    Ok(info)
}

#[tauri::command]
pub fn get_gpu_info(state: State<'_, AppState>) -> AppResult<Vec<GpuInfo>> {
    Ok(state.hardware.read().unwrap().gpus.clone())
}

#[tauri::command]
pub fn get_memory_info(state: State<'_, AppState>) -> AppResult<MemoryInfo> {
    let info = state.hardware.read().unwrap();
    Ok(MemoryInfo {
        total: info.memory_total,
        available: info.memory_available,
        used: info.memory_total.saturating_sub(info.memory_available),
    })
}
