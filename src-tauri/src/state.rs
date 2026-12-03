use crate::core::chat_manager::ChatManager;
use crate::core::deployment_manager::DeploymentManager;
use crate::core::paths::AppPaths;
use crate::core::process_manager::ProcessManager;
use crate::core::runtime_manager::RuntimeManager;
use crate::database::Database;
use crate::models::SystemInfo;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, RwLock};

pub struct AppState {
    pub paths: AppPaths,
    pub db: Arc<Database>,
    pub processes: Arc<ProcessManager>,
    pub runtime: Arc<RuntimeManager>,
    pub hardware: Arc<RwLock<SystemInfo>>,
    pub deployments: Arc<DeploymentManager>,
    pub chat: Arc<ChatManager>,
    pub scan_lock: Arc<tokio::sync::Mutex<()>>,
    pub quitting: AtomicBool,
}

impl AppState {
    pub fn new(
        paths: AppPaths,
        db: Arc<Database>,
        processes: Arc<ProcessManager>,
        runtime: Arc<RuntimeManager>,
        hardware: Arc<RwLock<SystemInfo>>,
    ) -> Self {
        let deployments = Arc::new(DeploymentManager::new(
            db.clone(),
            processes.clone(),
            runtime.clone(),
            hardware.clone(),
            paths.clone(),
        ));
        Self {
            paths,
            db,
            processes,
            runtime,
            hardware,
            deployments,
            chat: Arc::new(ChatManager::default()),
            scan_lock: Arc::new(tokio::sync::Mutex::new(())),
            quitting: AtomicBool::new(false),
        }
    }
}
