use crate::core::runtime_manager::recommend_gpu_layers;
use crate::error::{AppError, AppResult};
use crate::models::{GpuLayerRecommendation, RuntimeInfo, RuntimeType};
use crate::state::AppState;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub fn get_runtime_info(state: State<'_, AppState>) -> AppResult<RuntimeInfo> {
    Ok(state.runtime.runtime_info())
}

#[tauri::command]
pub async fn check_runtime(app: AppHandle, state: State<'_, AppState>) -> AppResult<RuntimeInfo> {
    let runtime = state.runtime.clone();
    let info = tokio::task::spawn_blocking(move || runtime.runtime_info())
        .await
        .map_err(|err| AppError::new("runtime_check_failed", err.to_string()))?;
    let _ = app.emit("runtime-info-updated", info.clone());
    Ok(info)
}

#[tauri::command]
pub async fn validate_runtime(
    runtime_type: RuntimeType,
    state: State<'_, AppState>,
) -> AppResult<crate::models::RuntimeBuildInfo> {
    let runtime = state.runtime.clone();
    tokio::task::spawn_blocking(move || runtime.validate(runtime_type))
        .await
        .map_err(|err| AppError::new("runtime_check_failed", err.to_string()))
}

#[tauri::command]
pub fn get_runtime_version(state: State<'_, AppState>) -> AppResult<String> {
    Ok(state.runtime.llama_cpp_version().to_string())
}

#[tauri::command]
pub async fn get_gpu_layer_recommendation(
    state: State<'_, AppState>,
    model_id: String,
    context_size: Option<u32>,
) -> AppResult<GpuLayerRecommendation> {
    let db = state.db.clone();
    let hardware = state.hardware.read().unwrap().clone();
    tokio::task::spawn_blocking(move || {
        let model = db
            .model(&model_id)?
            .ok_or_else(|| AppError::new("model_not_found", "Model not found."))?;
        Ok(recommend_gpu_layers(
            &model,
            &hardware,
            context_size.unwrap_or(8192).max(256),
        ))
    })
    .await
    .map_err(|err| AppError::new("recommendation_failed", err.to_string()))?
}
