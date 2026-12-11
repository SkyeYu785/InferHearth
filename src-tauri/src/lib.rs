#[cfg(all(target_os = "macos", not(target_arch = "aarch64")))]
compile_error!("InferHearth for macOS supports Apple Silicon (aarch64) only.");

mod commands;
mod core;
mod database;
mod error;
mod models;
mod state;

use crate::core::deployment_manager::cleanup_orphans;
use crate::core::hardware_manager::detect_system_info;
use crate::core::monitor_manager;
use crate::core::paths::AppPaths;
use crate::core::process_manager::ProcessManager;
use crate::core::runtime_manager::RuntimeManager;
use crate::database::Database;
#[cfg(target_os = "macos")]
use crate::models::MetalInfo;
#[cfg(windows)]
use crate::models::VulkanInfo;
use crate::models::{CloseRequest, CudaInfo, SystemInfo};
use crate::state::AppState;
use std::sync::atomic::Ordering;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

fn fallback_system_info() -> SystemInfo {
    SystemInfo {
        os_name: if cfg!(windows) {
            "Windows"
        } else if cfg!(target_os = "macos") {
            "macOS"
        } else {
            std::env::consts::OS
        }
        .into(),
        os_version: "Unknown".into(),
        architecture: std::env::consts::ARCH.into(),
        device_type: "unknown".into(),
        cpu_brand: "Unknown CPU".into(),
        cpu_cores: 0,
        cpu_threads: 0,
        memory_total: 0,
        memory_available: 0,
        gpus: Vec::new(),
        cuda: CudaInfo {
            available: false,
            driver_cuda_version: None,
            driver_version: None,
            minimum_driver_version: "580.00".into(),
            driver_compatible: false,
            device_name: None,
            nvidia_smi_available: false,
            warning: None,
            error: Some("Hardware detection did not complete.".into()),
        },
        #[cfg(windows)]
        vulkan: Some(VulkanInfo {
            available: false,
            loader_available: false,
            devices: Vec::new(),
            selected_device_index: None,
            device_name: None,
            device_memory_total: None,
            device_memory_free: None,
            warning: None,
            error: Some("Hardware detection did not complete.".into()),
        }),
        #[cfg(not(windows))]
        vulkan: None,
        #[cfg(target_os = "macos")]
        metal: Some(MetalInfo {
            available: false,
            device_name: None,
            gpu_cores: None,
            metal_family: None,
            unified_memory: true,
            recommended_memory_bytes: None,
            error: Some("Hardware detection did not complete.".into()),
        }),
        #[cfg(not(target_os = "macos"))]
        metal: None,
        detected_at: database::now_rfc3339(),
    }
}

fn append_log(paths: &AppPaths, message: &str) {
    use std::io::Write;
    let path = paths.logs_dir.join("app.log");
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(file, "[{}] {message}", database::now_rfc3339());
    }
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn close_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.close();
    }
}

fn emit_close_request(app: &tauri::AppHandle, mode: &str) {
    let state = app.state::<AppState>();
    let running_services = state.processes.active_pids().len();
    let total_services = state.db.deployments().map(|items| items.len()).unwrap_or(0);
    let _ = app.emit(
        "close-requested",
        CloseRequest {
            mode: mode.to_string(),
            running_services,
            total_services,
        },
    );
}

fn tray_quit(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    if state.quitting.load(Ordering::SeqCst) {
        return;
    }
    if state.processes.active_pids().is_empty() {
        state.quitting.store(true, Ordering::SeqCst);
        state.processes.shutdown_all();
        close_main_window(app);
        app.exit(0);
    } else {
        show_main_window(app);
        emit_close_request(app, "quit");
    }
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let language = app
        .state::<AppState>()
        .db
        .settings(&app.state::<AppState>().paths.models_dir)
        .map(|settings| settings.language)
        .unwrap_or_else(|_| "auto".into());
    let menu = build_tray_menu(app.handle(), tray_is_chinese(&language))?;
    let mut builder = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("InferHearth")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "quit" => tray_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

fn tray_is_chinese(language: &str) -> bool {
    match language {
        "zh" => true,
        "en" => false,
        _ => {
            #[cfg(windows)]
            {
                use windows_sys::Win32::Globalization::GetUserDefaultUILanguage;
                let id = unsafe { GetUserDefaultUILanguage() };
                (id & 0x03ff) == 0x0004
            }
            #[cfg(target_os = "macos")]
            {
                macos_ui_language_is_chinese()
            }
            #[cfg(not(any(windows, target_os = "macos")))]
            {
                false
            }
        }
    }
}

#[cfg(target_os = "macos")]
fn macos_ui_language_is_chinese() -> bool {
    use std::process::Command;
    if let Ok(output) = Command::new("/usr/bin/defaults")
        .args(["read", "-g", "AppleLanguages"])
        .output()
    {
        if output.status.success() {
            let value = String::from_utf8_lossy(&output.stdout).to_ascii_lowercase();
            return value.contains("\"zh");
        }
    }
    ["LANG", "LC_ALL", "LC_MESSAGES"]
        .iter()
        .filter_map(|key| std::env::var(key).ok())
        .any(|value| value.to_ascii_lowercase().starts_with("zh"))
}

fn build_tray_menu(app: &tauri::AppHandle, chinese: bool) -> tauri::Result<Menu<tauri::Wry>> {
    let show_label = if chinese {
        "显示炉边"
    } else {
        "Show InferHearth"
    };
    let quit_label = if chinese {
        "退出炉边"
    } else {
        "Quit InferHearth"
    };
    let show_item = MenuItem::with_id(app, "show", show_label, true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", quit_label, true, None::<&str>)?;
    Menu::with_items(app, &[&show_item, &quit_item])
}

pub(crate) fn update_tray_language(app: &tauri::AppHandle, language: &str) {
    if let Some(tray) = app.tray_by_id("main") {
        if let Ok(menu) = build_tray_menu(app, tray_is_chinese(language)) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let paths = AppPaths::initialize().expect("InferHearth data directories could not be created");
    let db = Arc::new(
        Database::open(&paths.database_path).expect("InferHearth database could not be opened"),
    );
    db.ensure_default_settings(&paths.models_dir.display().to_string())
        .expect("InferHearth default settings could not be written");
    let system_info = detect_system_info(None).unwrap_or_else(|err| {
        append_log(&paths, &format!("Initial hardware detection failed: {err}"));
        fallback_system_info()
    });
    let hardware = Arc::new(RwLock::new(system_info));
    let processes = Arc::new(ProcessManager::new(db.clone()));

    cleanup_orphans(&paths, &db);

    let paths_for_exit = paths.clone();
    let db_for_exit = db.clone();
    let processes_for_exit = processes.clone();
    let mut shutdown_done = false;

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            let resource_dir = app.path().resource_dir().ok();
            let runtime = Arc::new(RuntimeManager::new(resource_dir.as_deref()));
            let state = AppState::new(
                paths.clone(),
                db.clone(),
                processes.clone(),
                runtime.clone(),
                hardware.clone(),
            );
            app.manage(state);
            setup_tray(app)?;
            #[cfg(target_os = "macos")]
            {
                // Provide the standard macOS application menu (Cmd+Q, Cmd+C/V,
                // window management) for the WebView and the tray application.
                app.set_menu(tauri::menu::Menu::default(app.handle())?)?;
            }

            monitor_manager::start(app.handle().clone(), processes.clone(), hardware.clone());

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(500)).await;
                {
                    let state = handle.state::<AppState>();
                    let runtime_info = state.runtime.runtime_info();
                    let _ = handle.emit("runtime-info-updated", runtime_info);
                }
                {
                    let state = handle.state::<AppState>();
                    if let Err(err) = commands::models::execute_scan(&handle, &state).await {
                        append_log(&state.paths, &format!("Startup model scan failed: {err}"));
                    }
                }
                let detection = {
                    let state = handle.state::<AppState>();
                    let runtime = state.runtime.clone();
                    tokio::task::spawn_blocking(move || detect_system_info(Some(&runtime))).await
                };
                if let Ok(Ok(info)) = detection {
                    let state = handle.state::<AppState>();
                    *state.hardware.write().unwrap() = info.clone();
                    let _ = handle.emit("hardware-info-updated", info);
                }
                let state = handle.state::<AppState>();
                let _ = handle.emit("app-ready", state.runtime.pinned_version().to_string());
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::hardware::get_system_info,
            commands::hardware::refresh_system_info,
            commands::hardware::get_gpu_info,
            commands::hardware::get_memory_info,
            commands::models::get_models,
            commands::models::scan_models,
            commands::models::get_model_detail,
            commands::models::get_model_directory,
            commands::models::set_model_directory,
            commands::models::delete_model_record,
            commands::models::delete_model_file,
            commands::models::get_ignored_models,
            commands::models::restore_model,
            commands::models::open_model_directory,
            commands::models::reveal_model,
            commands::models::open_data_directory,
            commands::runtime::get_runtime_info,
            commands::runtime::check_runtime,
            commands::runtime::validate_runtime,
            commands::runtime::get_runtime_version,
            commands::runtime::get_gpu_layer_recommendation,
            commands::deployments::get_deployments,
            commands::deployments::get_deployment,
            commands::deployments::get_deployment_status,
            commands::deployments::get_available_port,
            commands::deployments::create_deployment,
            commands::deployments::update_deployment,
            commands::deployments::delete_deployment,
            commands::deployments::start_deployment,
            commands::deployments::stop_deployment,
            commands::deployments::restart_deployment,
            commands::deployments::get_deployment_logs,
            commands::deployments::clear_deployment_logs,
            commands::deployments::get_deployment_api_info,
            commands::deployments::get_deployment_api_key,
            commands::deployments::get_deployment_metrics,
            commands::deployments::get_deployment_token_usage,
            commands::settings::get_settings,
            commands::settings::update_settings,
            commands::settings::get_app_paths,
            commands::settings::get_app_info,
            commands::settings::get_license_text,
            commands::chat::chat_completion,
            commands::chat::stop_chat,
            commands::inference::test_embeddings,
            commands::inference::test_rerank,
            commands::window::resolve_close,
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let state = app.state::<AppState>();
                if state.quitting.load(Ordering::SeqCst) {
                    return;
                }
                api.prevent_close();
                let behavior = state
                    .db
                    .settings(&state.paths.models_dir)
                    .map(|settings| settings.close_behavior)
                    .unwrap_or_else(|_| "ask".into());
                let running = state.processes.active_pids().len();
                match behavior.as_str() {
                    "tray" => {
                        let _ = window.hide();
                    }
                    "quit" if running == 0 => {
                        state.quitting.store(true, Ordering::SeqCst);
                        state.processes.shutdown_all();
                        close_main_window(app);
                        app.exit(0);
                    }
                    "quit" => {
                        emit_close_request(app, "quit");
                    }
                    _ => {
                        emit_close_request(app, "ask");
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building InferHearth");

    app.run(move |app_handle, event| {
        #[cfg(not(target_os = "macos"))]
        let _ = &app_handle;
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen {
            has_visible_windows,
            ..
        } = &event
        {
            if !has_visible_windows {
                show_main_window(app_handle);
            }
        }
        if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) && !shutdown_done {
            shutdown_done = true;
            let stop_services = db_for_exit
                .settings(&paths_for_exit.models_dir)
                .map(|settings| settings.stop_services_on_exit)
                .unwrap_or(true);
            if stop_services {
                processes_for_exit.shutdown_all();
            } else if let Err(err) = crate::core::process_guard::keep_services_on_exit() {
                append_log(
                    &paths_for_exit,
                    &format!("Unable to keep services running after exit: {err}"),
                );
            }
        }
    });
}
