use crate::commands::models::validate_model_directory;
use crate::core::deployment_manager::validate_host;
use crate::error::{AppError, AppResult};
use crate::models::{AppInfo, AppPathsInfo, AppSettings, SettingsPatch};
use crate::state::AppState;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, State};

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppResult<AppSettings> {
    let settings = state.db.settings(&state.paths.models_dir)?;
    let _ = std::fs::create_dir_all(&settings.model_directory);
    Ok(settings)
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: SettingsPatch,
) -> AppResult<AppSettings> {
    let mut current = state.db.settings(&state.paths.models_dir)?;

    if let Some(directory) = settings.model_directory {
        let validated = validate_model_directory(&state, &directory)?;
        current.model_directory = validated.display().to_string();
        state
            .db
            .set_setting("model_directory", &current.model_directory)?;
    }
    if let Some(host) = settings.default_host {
        validate_host(&host)?;
        current.default_host = host.trim().to_string();
        state
            .db
            .set_setting("default_host", &current.default_host)?;
    }
    if let Some(port) = settings.default_port {
        if !(1024..=65535).contains(&port) {
            return Err(AppError::new(
                "invalid_port",
                "Default port must be between 1024 and 65535.",
            ));
        }
        current.default_port = port;
        state.db.set_setting("default_port", &port.to_string())?;
    }
    if let Some(context) = settings.default_context_size {
        if !(256..=1_048_576).contains(&context) {
            return Err(AppError::new(
                "invalid_context",
                "Default context size must be between 256 and 1,048,576.",
            ));
        }
        current.default_context_size = context;
        state
            .db
            .set_setting("default_context_size", &context.to_string())?;
    }
    if let Some(policy) = settings.default_gpu_layers_policy {
        if policy != "auto" && policy != "manual" {
            return Err(AppError::new(
                "invalid_gpu_policy",
                "GPU layer policy must be 'auto' or 'manual'.",
            ));
        }
        current.default_gpu_layers_policy = policy.clone();
        state.db.set_setting("default_gpu_layers_policy", &policy)?;
    }
    if let Some(stop) = settings.stop_services_on_exit {
        current.stop_services_on_exit = stop;
        state
            .db
            .set_setting("stop_services_on_exit", if stop { "true" } else { "false" })?;
    }
    if let Some(language) = settings.language {
        if !["auto", "en", "zh"].contains(&language.as_str()) {
            return Err(AppError::new(
                "invalid_language",
                "Language must be auto, en, or zh.",
            ));
        }
        current.language = language.clone();
        state.db.set_setting("language", &language)?;
    }
    if let Some(theme) = settings.theme {
        if !["system", "dark", "light"].contains(&theme.as_str()) {
            return Err(AppError::new(
                "invalid_theme",
                "Theme must be system, dark, or light.",
            ));
        }
        current.theme = theme.clone();
        state.db.set_setting("theme", &theme)?;
    }
    if let Some(close_behavior) = settings.close_behavior {
        if !["ask", "tray", "quit"].contains(&close_behavior.as_str()) {
            return Err(AppError::new(
                "invalid_close_behavior",
                "Close behavior must be ask, tray, or quit.",
            ));
        }
        current.close_behavior = close_behavior.clone();
        state.db.set_setting("close_behavior", &close_behavior)?;
    }

    let _ = app.emit("settings-changed", current.clone());
    crate::update_tray_language(&app, &current.language);
    Ok(current)
}

#[tauri::command]
pub fn get_app_paths(state: State<'_, AppState>) -> AppResult<AppPathsInfo> {
    Ok(state.paths.info())
}

/// Reads a license document that ships with the application resources.
#[tauri::command]
pub fn get_license_text(app: AppHandle, doc: String) -> AppResult<String> {
    let file_name = match doc.as_str() {
        "app" => "LICENSE",
        "thirdParty" => "THIRD_PARTY_LICENSES.md",
        _ => {
            return Err(AppError::new(
                "invalid_license_doc",
                "License document must be 'app' or 'thirdParty'.",
            ))
        }
    };
    let path = license_candidates(&app, file_name)
        .into_iter()
        .find(|candidate| candidate.is_file())
        .ok_or_else(|| {
            AppError::new(
                "license_not_found",
                format!("The bundled license file {file_name} could not be found."),
            )
        })?;
    Ok(std::fs::read_to_string(path)?)
}

fn license_candidates(app: &AppHandle, file_name: &str) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(resource_dir) = app.path().resource_dir() {
        // Files outside `src-tauri` are bundled under `_up_`.
        candidates.push(resource_dir.join("_up_").join(file_name));
        candidates.push(resource_dir.join(file_name));
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join(file_name),
    );
    candidates
}

#[tauri::command]
pub fn get_app_info(app: AppHandle, state: State<'_, AppState>) -> AppResult<AppInfo> {
    Ok(AppInfo {
        name: "InferHearth".into(),
        version: app.package_info().version.to_string(),
        tauri_version: tauri::VERSION.to_string(),
        runtime_version: state.runtime.llama_cpp_version().to_string(),
        platform: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
    })
}
