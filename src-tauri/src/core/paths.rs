use crate::error::{AppError, AppResult};
use std::path::{Path, PathBuf};

const APP_DIR_NAME: &str = "InferHearth";
const DATABASE_FILE_NAME: &str = "inferhearth.db";

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub data_dir: PathBuf,
    pub models_dir: PathBuf,
    pub configs_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub deployment_logs_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub database_dir: PathBuf,
    pub database_path: PathBuf,
}

impl AppPaths {
    pub fn initialize() -> AppResult<Self> {
        let base = platform_data_dir().ok_or_else(|| {
            AppError::new(
                "data_dir_unavailable",
                "Unable to resolve the application data directory for this platform.",
            )
        })?;
        let data_dir = base.join(APP_DIR_NAME);
        let paths = Self {
            models_dir: data_dir.join("models"),
            configs_dir: data_dir.join("configs"),
            logs_dir: data_dir.join("logs"),
            deployment_logs_dir: data_dir.join("logs").join("deployments"),
            cache_dir: data_dir.join("cache"),
            database_dir: data_dir.join("database"),
            database_path: data_dir.join("database").join(DATABASE_FILE_NAME),
            data_dir,
        };
        for dir in [
            &paths.data_dir,
            &paths.models_dir,
            &paths.configs_dir,
            &paths.logs_dir,
            &paths.deployment_logs_dir,
            &paths.cache_dir,
            &paths.database_dir,
        ] {
            std::fs::create_dir_all(dir).map_err(|err| {
                AppError::new(
                    "data_dir_create_failed",
                    format!("Unable to create data directory {}: {err}", dir.display()),
                )
            })?;
        }
        cleanup_stale_api_keys(&paths.cache_dir);
        Ok(paths)
    }

    pub fn info(&self) -> crate::models::AppPathsInfo {
        crate::models::AppPathsInfo {
            data_dir: self.data_dir.display().to_string(),
            models_dir: self.models_dir.display().to_string(),
            logs_dir: self.logs_dir.display().to_string(),
            cache_dir: self.cache_dir.display().to_string(),
            database_path: self.database_path.display().to_string(),
            configs_dir: self.configs_dir.display().to_string(),
        }
    }

    /// Model paths must never point into the application installation directory.
    pub fn is_inside_install_dir(&self, path: &Path) -> bool {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(parent) = exe.parent() {
                if path.starts_with(parent) {
                    return true;
                }
            }
        }
        #[cfg(windows)]
        {
            let lower = path.to_string_lossy().to_ascii_lowercase();
            if lower.starts_with("c:\\program files\\")
                || lower.starts_with("c:\\program files (x86)\\")
                || lower.starts_with("c:\\programdata\\")
            {
                return true;
            }
        }
        #[cfg(target_os = "macos")]
        {
            // `/Applications` and `/System/Applications` are installation locations,
            // not model libraries.
            if path.starts_with("/Applications") || path.starts_with("/System/Applications") {
                return true;
            }
        }
        false
    }
}

#[cfg(windows)]
fn platform_data_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(dirs::data_local_dir)
}

#[cfg(target_os = "macos")]
fn platform_data_dir() -> Option<PathBuf> {
    // ~/Library/Application Support/InferHearth
    dirs::data_dir()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn platform_data_dir() -> Option<PathBuf> {
    dirs::data_local_dir()
}

fn cleanup_stale_api_keys(cache_dir: &Path) {
    let directory = cache_dir.join("api-keys");
    let Ok(entries) = std::fs::read_dir(&directory) else {
        return;
    };
    let cutoff =
        std::time::SystemTime::now().checked_sub(std::time::Duration::from_secs(24 * 60 * 60));
    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        let stale = entry
            .metadata()
            .ok()
            .and_then(|metadata| metadata.modified().ok())
            .map(|modified| cutoff.map(|cutoff| modified < cutoff).unwrap_or(false))
            .unwrap_or(false);
        if stale && path.is_file() {
            let _ = std::fs::remove_file(path);
        }
    }
}

pub fn sanitize_component(value: &str) -> String {
    value
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// Resolve an absolute, non-verbatim path as far as possible without requiring the file to exist.
pub fn absolute_path(path: &Path) -> PathBuf {
    if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(path))
            .unwrap_or_else(|_| path.to_path_buf())
    }
}

pub fn path_to_string(path: &Path) -> String {
    let value = path.display().to_string();
    value.strip_prefix(r"\\?\").unwrap_or(&value).to_string()
}
