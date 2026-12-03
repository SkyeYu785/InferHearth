use crate::error::{AppError, AppResult};
use crate::state::AppState;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub fn resolve_close(
    app: AppHandle,
    state: State<'_, AppState>,
    action: String,
    remember: bool,
) -> AppResult<()> {
    match action.as_str() {
        "tray" => {
            if remember {
                state.db.set_setting("close_behavior", "tray")?;
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.hide();
            }
            Ok(())
        }
        "quit" => {
            if remember {
                state.db.set_setting("close_behavior", "quit")?;
            }
            state.quitting.store(true, Ordering::SeqCst);
            state.processes.shutdown_all();
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.close();
            }
            app.exit(0);
            Ok(())
        }
        "cancel" => Ok(()),
        other => Err(AppError::new(
            "invalid_close_action",
            format!("Unknown close action: {other}"),
        )),
    }
}
