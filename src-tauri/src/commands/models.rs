use crate::core::model_manager::{
    delete_model_files, import_model as import_model_impl, model_detail,
    scan_models as scan_models_impl,
};
use crate::core::paths::absolute_path;
use crate::error::{AppError, AppResult};
use crate::models::{AppSettings, IgnoredModel, ImportProgress, Model, ModelDetail, ScanProgress};
use crate::state::AppState;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Emitter, State};

pub async fn execute_scan(app: &AppHandle, state: &AppState) -> AppResult<Vec<Model>> {
    let _guard = state.scan_lock.lock().await;
    let settings = state.db.settings(&state.paths.models_dir)?;
    let root = PathBuf::from(&settings.model_directory);
    let db = state.db.clone();
    let progress_app = app.clone();
    let result = tokio::task::spawn_blocking(move || {
        scan_models_impl(&db, &root, &|progress: ScanProgress| {
            let _ = progress_app.emit("model-scan-progress", progress);
        })
    })
    .await
    .map_err(|err| AppError::new("model_scan_failed", err.to_string()))?;
    if let Ok(models) = &result {
        let _ = app.emit("models-changed", models.clone());
    }
    result
}

#[tauri::command]
pub async fn scan_models(app: AppHandle, state: State<'_, AppState>) -> AppResult<Vec<Model>> {
    execute_scan(&app, &state).await
}

#[tauri::command]
pub async fn import_model(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> AppResult<Model> {
    let source = absolute_path(Path::new(&path));
    let settings = state.db.settings(&state.paths.models_dir)?;
    let target_dir = PathBuf::from(&settings.model_directory);
    if let (Some(source_parent), Ok(target_canonical)) =
        (source.parent(), std::fs::canonicalize(&target_dir))
    {
        if let Ok(source_canonical) = std::fs::canonicalize(source_parent) {
            if source_canonical == target_canonical {
                let models = execute_scan(&app, &state).await?;
                return models
                    .into_iter()
                    .find(|model| {
                        Path::new(&model.path)
                            .to_string_lossy()
                            .eq_ignore_ascii_case(&source.to_string_lossy())
                    })
                    .ok_or_else(|| {
                        AppError::new(
                            "model_import_not_detected",
                            "The file is already in the model directory but was not detected as a model.",
                        )
                    });
            }
        }
    }

    let _guard = state.scan_lock.lock().await;
    let db = state.db.clone();
    let progress_app = app.clone();
    let source_for_task = source.clone();
    let target_for_task = target_dir.clone();
    let model = tokio::task::spawn_blocking(move || {
        import_model_impl(
            &db,
            &source_for_task,
            &target_for_task,
            &|progress: ImportProgress| {
                let _ = progress_app.emit("model-import-progress", progress);
            },
        )
    })
    .await
    .map_err(|err| AppError::new("model_import_failed", err.to_string()))??;
    let models = state.db.models()?;
    let _ = app.emit("models-changed", models);
    Ok(model)
}

#[tauri::command]
pub fn get_models(state: State<'_, AppState>) -> AppResult<Vec<Model>> {
    state.db.models()
}

#[tauri::command]
pub fn get_model_detail(state: State<'_, AppState>, model_id: String) -> AppResult<ModelDetail> {
    model_detail(&state.db, &model_id)
}

#[tauri::command]
pub fn get_model_directory(state: State<'_, AppState>) -> AppResult<String> {
    Ok(state.db.settings(&state.paths.models_dir)?.model_directory)
}

#[tauri::command]
pub fn set_model_directory(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> AppResult<AppSettings> {
    let directory = validate_model_directory(&state, &path)?;
    state
        .db
        .set_setting("model_directory", &directory.display().to_string())?;
    let settings = state.db.settings(&state.paths.models_dir)?;
    let _ = app.emit("settings-changed", settings.clone());
    Ok(settings)
}

pub fn validate_model_directory(state: &AppState, raw: &str) -> AppResult<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::new(
            "invalid_model_directory",
            "Model directory cannot be empty.",
        ));
    }
    let path = absolute_path(Path::new(trimmed));
    if state.paths.is_inside_install_dir(&path) {
        return Err(AppError::new(
            "invalid_model_directory",
            "The model directory cannot be inside the InferHearth installation directory or Program Files.",
        ));
    }
    std::fs::create_dir_all(&path).map_err(|err| {
        AppError::new(
            "model_directory_create_failed",
            format!("Unable to create {}: {err}", path.display()),
        )
    })?;
    if !path.is_dir() {
        return Err(AppError::new(
            "invalid_model_directory",
            "The selected path is not a directory.",
        ));
    }
    let probe = path.join(format!(".inferhearth-write-test-{}", uuid::Uuid::new_v4()));
    std::fs::write(&probe, b"probe").map_err(|err| {
        AppError::new(
            "model_directory_not_writable",
            format!("The model directory is not writable: {err}"),
        )
    })?;
    let _ = std::fs::remove_file(probe);
    Ok(path)
}

#[tauri::command]
pub fn delete_model_record(
    app: AppHandle,
    state: State<'_, AppState>,
    model_id: String,
) -> AppResult<()> {
    ensure_model_not_referenced(&state, &model_id)?;
    let model = state
        .db
        .model(&model_id)?
        .ok_or_else(|| AppError::new("model_not_found", "Model not found."))?;
    state.db.ignore_model(&model.path)?;
    state.db.delete_model_record(&model_id)?;
    let _ = app.emit("models-changed", state.db.models()?);
    Ok(())
}

#[tauri::command]
pub fn delete_model_file(
    app: AppHandle,
    state: State<'_, AppState>,
    model_id: String,
) -> AppResult<()> {
    ensure_model_not_referenced(&state, &model_id)?;
    let model = state
        .db
        .model(&model_id)?
        .ok_or_else(|| AppError::new("model_not_found", "Model not found."))?;
    delete_model_files(&state.db, &model_id)?;
    let _ = state.db.restore_ignored(&model.path);
    let _ = app.emit("models-changed", state.db.models()?);
    Ok(())
}

#[tauri::command]
pub fn get_ignored_models(state: State<'_, AppState>) -> AppResult<Vec<IgnoredModel>> {
    state.db.ignored_models()
}

#[tauri::command]
pub async fn restore_model(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> AppResult<Vec<Model>> {
    state.db.restore_ignored(&path)?;
    execute_scan(&app, &state).await
}

#[tauri::command]
pub fn open_model_directory(state: State<'_, AppState>) -> AppResult<()> {
    let directory = state.db.settings(&state.paths.models_dir)?.model_directory;
    open_directory(Path::new(&directory))
}

#[tauri::command]
pub fn reveal_model(state: State<'_, AppState>, model_id: String) -> AppResult<()> {
    let model = state
        .db
        .model(&model_id)?
        .ok_or_else(|| AppError::new("model_not_found", "Model not found."))?;
    let path = PathBuf::from(&model.path);
    if path.exists() {
        reveal_in_explorer(&path)
    } else {
        let parent = path.parent().unwrap_or(&state.paths.models_dir);
        open_directory(parent)
    }
}

#[tauri::command]
pub fn open_data_directory(state: State<'_, AppState>, kind: String) -> AppResult<()> {
    let path = match kind.as_str() {
        "data" => state.paths.data_dir.clone(),
        "models" => PathBuf::from(state.db.settings(&state.paths.models_dir)?.model_directory),
        "logs" => state.paths.logs_dir.clone(),
        "database" => state.paths.database_dir.clone(),
        "configs" => state.paths.configs_dir.clone(),
        "cache" => state.paths.cache_dir.clone(),
        other => {
            return Err(AppError::new(
                "invalid_path_kind",
                format!("Unknown application path: {other}"),
            ))
        }
    };
    std::fs::create_dir_all(&path)?;
    open_directory(&path)
}

fn ensure_model_not_referenced(state: &AppState, model_id: &str) -> AppResult<()> {
    let deployments = state.db.deployments()?;
    for deployment in deployments {
        if deployment.model_id == model_id {
            return Err(AppError::new(
                "model_in_use",
                "This model is referenced by a deployment. Delete the deployment first.",
            )
            .with_details(deployment.name));
        }
    }
    Ok(())
}

fn open_directory(path: &Path) -> AppResult<()> {
    if !path.is_dir() {
        return Err(AppError::new(
            "directory_missing",
            format!("Directory does not exist: {}", path.display()),
        ));
    }
    #[cfg(windows)]
    let mut command = {
        let mut command = Command::new("explorer.exe");
        command.arg(path);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("/usr/bin/open");
        command.arg(path);
        command
    };
    #[cfg(not(any(windows, target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(path);
        command
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|err| AppError::new("open_directory_failed", err.to_string()))
}

fn reveal_in_explorer(path: &Path) -> AppResult<()> {
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let mut command = Command::new("explorer.exe");
        command.raw_arg(format!("/select,\"{}\"", path.display()));
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("/usr/bin/open");
        command.args(["-R", &path.display().to_string()]);
        command
    };
    #[cfg(not(any(windows, target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(path.parent().unwrap_or(path));
        command
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|err| AppError::new("reveal_failed", err.to_string()))
}
