use crate::core::model_manager::{model_detail, validate_deployable};
use crate::core::paths::AppPaths;
use crate::core::process_manager::{
    api_base_url, connect_host, log_path_for, LaunchSpec, ProcessManager,
};
use crate::core::runtime_manager::{recommend_gpu_layers, RuntimeManager};
use crate::core::security::{protect_secret, unprotect_secret};
use crate::database::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    Deployment, DeploymentApiInfo, DeploymentInput, DeploymentView, FlashAttention, Model,
    RuntimeType, ServiceType, SystemInfo,
};
use std::collections::HashMap;
use std::fs;
use std::net::{IpAddr, TcpListener};
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, RwLock};
use std::time::SystemTime;
use sysinfo::{Pid, ProcessesToUpdate, System};

pub struct DeploymentManager {
    pub db: Arc<Database>,
    pub processes: Arc<ProcessManager>,
    pub runtime: Arc<RuntimeManager>,
    pub hardware: Arc<RwLock<SystemInfo>>,
    pub paths: AppPaths,
    /// Chat-template reasoning capability per model file, invalidated by mtime and size.
    reasoning_cache: Mutex<HashMap<PathBuf, (SystemTime, u64, bool)>>,
    /// Embedding dimension per model file, invalidated by mtime and size.
    embedding_cache: Mutex<HashMap<PathBuf, (SystemTime, u64, Option<u32>)>>,
}

impl DeploymentManager {
    pub fn new(
        db: Arc<Database>,
        processes: Arc<ProcessManager>,
        runtime: Arc<RuntimeManager>,
        hardware: Arc<RwLock<SystemInfo>>,
        paths: AppPaths,
    ) -> Self {
        Self {
            db,
            processes,
            runtime,
            hardware,
            paths,
            reasoning_cache: Mutex::new(HashMap::new()),
            embedding_cache: Mutex::new(HashMap::new()),
        }
    }

    pub fn list(&self) -> AppResult<Vec<DeploymentView>> {
        let deployments = self.db.deployments()?;
        deployments
            .into_iter()
            .map(|deployment| self.view(deployment))
            .collect()
    }

    pub fn get_view(&self, id: &str) -> AppResult<DeploymentView> {
        let deployment = self
            .db
            .deployment(id)?
            .ok_or_else(|| AppError::new("deployment_not_found", "Deployment not found."))?;
        self.view(deployment)
    }

    pub fn create(&self, input: &DeploymentInput) -> AppResult<DeploymentView> {
        let input = self.normalize_input(input)?;
        self.validate_input(&input)?;
        let api_key = self.new_api_key(&input)?;
        let deployment =
            self.db
                .create_deployment(&input, self.runtime.pinned_version(), api_key)?;
        self.view(deployment)
    }

    pub fn update(&self, id: &str, input: &DeploymentInput) -> AppResult<DeploymentView> {
        if self.processes.status(id).is_active() {
            return Err(AppError::new(
                "deployment_active",
                "Stop the deployment before changing its configuration.",
            ));
        }
        let input = self.normalize_input(input)?;
        let existing_key = self.db.deployment_api_key(id)?;
        self.validate_input(&input)?;
        let api_key_change = self.update_api_key(&input, existing_key)?;
        let deployment =
            self.db
                .update_deployment(id, &input, self.runtime.pinned_version(), api_key_change)?;
        self.view(deployment)
    }

    fn normalize_input(&self, input: &DeploymentInput) -> AppResult<DeploymentInput> {
        let mut normalized = input.clone();
        if normalized.service_type != ServiceType::Chat {
            if let Some(model) = self.db.model(&normalized.model_id)? {
                let detail = model_detail(&self.db, &model.id)?;
                if let Some(context) = detail.gguf.as_ref().and_then(|gguf| gguf.context_length) {
                    normalized.context_size = context.min(u32::MAX as u64) as u32;
                }
            }
        }
        Ok(normalized)
    }

    pub fn delete(&self, id: &str) -> AppResult<()> {
        if self.processes.status(id).is_active() {
            return Err(AppError::new(
                "deployment_active",
                "Stop the deployment before deleting it.",
            ));
        }
        self.db.delete_deployment(id)?;
        self.processes.remove(id);
        let log_path = log_path_for(&self.paths.deployment_logs_dir, id);
        let _ = std::fs::remove_file(log_path);
        Ok(())
    }

    pub fn start_with_handle(&self, app: &tauri::AppHandle, id: &str) -> AppResult<DeploymentView> {
        let deployment = self
            .db
            .deployment(id)?
            .ok_or_else(|| AppError::new("deployment_not_found", "Deployment not found."))?;
        if self.processes.status(id).is_active() {
            return Err(AppError::new(
                "deployment_already_active",
                "This deployment is already starting or running.",
            ));
        }
        let model = self.db.model(&deployment.model_id)?.ok_or_else(|| {
            AppError::new("model_not_found", "The deployment's model was not found.")
        })?;
        validate_deployable(&model)?;
        let detail = model_detail(&self.db, &model.id)?;
        if detail.shards.iter().any(|shard| !shard.exists) {
            return Err(AppError::new(
                "model_incomplete",
                "One or more model shard files are missing. The deployment cannot be started.",
            ));
        }

        let runtime = self.runtime.validate(deployment.runtime_type);
        if !runtime.available {
            let mut message = format!(
                "The {} Runtime is not available or incomplete.",
                deployment.runtime_type
            );
            if let Some(error) = &runtime.error {
                message = error.clone();
            }
            return Err(
                AppError::new("runtime_unavailable", message).with_details(format!(
                    "Runtime path: {}\nMissing files: {}\nMissing dependencies: {}",
                    runtime.path,
                    runtime.missing_files.join(", "),
                    runtime.missing_dependencies.join(", ")
                )),
            );
        }
        match deployment.runtime_type {
            RuntimeType::Cuda => {
                let hardware = self.hardware.read().unwrap();
                if !hardware.cuda.available {
                    return Err(AppError::new(
                        "cuda_unavailable",
                        "CUDA was selected but no usable NVIDIA GPU / driver was detected. Switch this deployment to the CPU Runtime.",
                    )
                    .with_details(
                        hardware.cuda.error.clone().unwrap_or_else(|| {
                            "nvidia-smi did not report a CUDA-capable device.".into()
                        }),
                    ));
                }
            }
            RuntimeType::Vulkan => {
                let hardware = self.hardware.read().unwrap();
                let vulkan = hardware.vulkan.as_ref();
                if !vulkan.map(|vulkan| vulkan.available).unwrap_or(false) {
                    return Err(AppError::new(
                        "vulkan_unavailable",
                        "Vulkan was selected but no usable Vulkan GPU / driver was detected. Switch this deployment to the CPU Runtime.",
                    )
                    .with_details(
                        vulkan
                            .and_then(|vulkan| vulkan.error.clone())
                            .unwrap_or_else(|| {
                                "The Vulkan loader or a Vulkan-capable GPU is missing.".into()
                            }),
                    ));
                }
            }
            RuntimeType::Metal => {
                let hardware = self.hardware.read().unwrap();
                let metal = hardware.metal.as_ref();
                if !metal.map(|metal| metal.available).unwrap_or(false) {
                    return Err(AppError::new(
                        "metal_unavailable",
                        "Metal was selected but no Metal-capable Apple Silicon GPU was detected. Switch this deployment to the CPU Runtime.",
                    )
                    .with_details(
                        metal
                            .and_then(|metal| metal.error.clone())
                            .unwrap_or_else(|| {
                                "Metal requires Apple Silicon running macOS 11 or newer.".into()
                            }),
                    ));
                }
            }
            RuntimeType::Cpu => {
                if deployment.gpu_layers != 0 {
                    return Err(AppError::new(
                        "invalid_gpu_layers",
                        "GPU layers must be 0 for the CPU Runtime.",
                    ));
                }
            }
        }
        ensure_port_available(&deployment.host, deployment.port)?;

        let api_key = if deployment.api_key_enabled {
            match self.db.deployment_api_key(id)? {
                Some(blob) => Some(unprotect_secret(&blob)?),
                None => {
                    return Err(AppError::new(
                        "api_key_missing",
                        "API key authentication is enabled but no API key is stored. Edit the deployment and set one.",
                    ))
                }
            }
        } else {
            None
        };

        let alias = model_alias(&deployment, Some(&model));
        let api_key_file = if let Some(key) = api_key.as_deref() {
            let directory = self.paths.cache_dir.join("api-keys");
            std::fs::create_dir_all(&directory)?;
            let path = directory.join(format!("{}.key", deployment.id));
            std::fs::write(&path, key.as_bytes()).map_err(|err| {
                AppError::new(
                    "api_key_write_failed",
                    format!("Unable to prepare the API key file: {err}"),
                )
            })?;
            Some(path)
        } else {
            None
        };
        // MoE expert weights are the biggest VRAM consumer. Keep the ones that do not fit
        // in system memory so the dense part of every layer can still run on the GPU.
        let cpu_moe_layers = if deployment.runtime_type.is_gpu() && deployment.gpu_layers != 0 {
            let hardware = self.hardware.read().unwrap().clone();
            recommend_gpu_layers(
                &model,
                &hardware,
                deployment.runtime_type,
                deployment.context_size,
                deployment.kv_cache_type,
                deployment.kv_cache_offload,
                deployment.batch_size,
                deployment.flash_attention,
            )
            .cpu_moe_layers
        } else {
            None
        };
        // Pin Vulkan to the device the probe selected: laptops expose both the iGPU and
        // the dGPU, and letting llama.cpp pick can put a model on the weak adapter.
        let vulkan_device = if deployment.runtime_type == RuntimeType::Vulkan {
            self.hardware
                .read()
                .unwrap()
                .vulkan
                .as_ref()
                .and_then(|vulkan| vulkan.selected_device_index)
        } else {
            None
        };
        let args = build_server_args(
            &deployment,
            &model.path,
            &alias,
            api_key_file.as_deref(),
            cpu_moe_layers,
            vulkan_device,
        );
        let spec = LaunchSpec {
            deployment_id: deployment.id.clone(),
            executable: self.runtime.server_path(deployment.runtime_type),
            args,
            working_dir: self.runtime.build_dir(deployment.runtime_type),
            log_path: log_path_for(&self.paths.deployment_logs_dir, &deployment.id),
            host: deployment.host.clone(),
            port: deployment.port,
            context_size: deployment.context_size,
            service_type: deployment.service_type,
            alias,
            api_key,
            api_key_file,
        };
        self.processes.launch(app, spec)?;
        self.view(deployment)
    }
    pub fn stop(&self, id: &str) -> AppResult<DeploymentView> {
        self.processes.stop(id)?;
        self.get_view(id)
    }

    pub fn restart_with_handle(
        &self,
        app: &tauri::AppHandle,
        id: &str,
    ) -> AppResult<DeploymentView> {
        self.processes.stop(id)?;
        self.start_with_handle(app, id)
    }

    pub fn api_info(&self, id: &str) -> AppResult<DeploymentApiInfo> {
        let deployment = self
            .db
            .deployment(id)?
            .ok_or_else(|| AppError::new("deployment_not_found", "Deployment not found."))?;
        let model = self.db.model(&deployment.model_id)?;
        let runtime = self.processes.runtime(id);
        let alias = match runtime.model_alias {
            Some(alias) if runtime.status.is_active() => alias,
            _ => model_alias(&deployment, model.as_ref()),
        };
        Ok(DeploymentApiInfo {
            deployment_id: deployment.id.clone(),
            base_url: api_base_url(&deployment.host, deployment.port),
            api_key_enabled: deployment.api_key_enabled,
            model_alias: alias,
            service_type: deployment.service_type,
            status: runtime.status,
        })
    }

    fn view(&self, deployment: Deployment) -> AppResult<DeploymentView> {
        let model = self.db.model(&deployment.model_id)?;
        let api_key_set = self.db.deployment_api_key_set(&deployment.id)?;
        let embedding_dimension = if deployment.service_type == ServiceType::Embedding {
            model
                .as_ref()
                .and_then(|model| self.model_embedding_dimension(Path::new(&model.path)))
        } else {
            None
        };
        let supports_reasoning = if deployment.service_type == ServiceType::Chat {
            model
                .as_ref()
                .and_then(|model| self.model_supports_reasoning(Path::new(&model.path)))
        } else {
            None
        };
        let mut runtime = self.processes.runtime(&deployment.id);
        runtime.api_base_url = Some(api_base_url(&deployment.host, deployment.port));
        // A stopped service keeps its last process entry, so only trust the recorded alias
        // while that process is what clients actually talk to. Otherwise show what the next
        // start will use, which may have changed when the deployment was edited.
        if !runtime.status.is_active() {
            runtime.model_alias = Some(model_alias(&deployment, model.as_ref()));
        }
        if runtime.started_at.is_none() {
            runtime.server_context_size = Some(deployment.context_size as u64);
        }
        Ok(DeploymentView {
            model_name: model.as_ref().map(|model| model.name.clone()),
            model_path: model.as_ref().map(|model| model.path.clone()),
            model_status: model.as_ref().map(|model| model.status),
            config: deployment,
            runtime,
            api_key_set,
            embedding_dimension,
            supports_reasoning,
        })
    }

    /// The chat template decides whether reasoning can be toggled, but re-reading the GGUF
    /// metadata on every view is wasteful: the detail page polls `get_deployment` every
    /// 1.5s while a service is starting or stopping. Cache the answer per model file and
    /// invalidate it when the file's mtime or size changes.
    fn model_supports_reasoning(&self, path: &Path) -> Option<bool> {
        let metadata = fs::metadata(path).ok()?;
        let modified = metadata.modified().ok()?;
        let size = metadata.len();
        if let Ok(cache) = self.reasoning_cache.lock() {
            if let Some((cached_modified, cached_size, supported)) = cache.get(path) {
                if *cached_modified == modified && *cached_size == size {
                    return Some(*supported);
                }
            }
        }
        let supported = crate::core::gguf_parser::parse_gguf(path)
            .ok()
            .map(|info| info.supports_reasoning)
            .unwrap_or(false);
        if let Ok(mut cache) = self.reasoning_cache.lock() {
            cache.insert(path.to_path_buf(), (modified, size, supported));
        }
        Some(supported)
    }

    /// The same reasoning applies to embedding dimensions: the deployment list and the detail
    /// page poll views while a service is starting or stopping, and every poll would
    /// otherwise re-read the GGUF metadata — including the tokenizer arrays. Cache the
    /// dimension per model file and invalidate it when the file's mtime or size changes.
    fn model_embedding_dimension(&self, path: &Path) -> Option<u32> {
        let metadata = fs::metadata(path).ok()?;
        let modified = metadata.modified().ok()?;
        let size = metadata.len();
        if let Ok(cache) = self.embedding_cache.lock() {
            if let Some((cached_modified, cached_size, dimension)) = cache.get(path) {
                if *cached_modified == modified && *cached_size == size {
                    return *dimension;
                }
            }
        }
        let dimension = crate::core::gguf_parser::parse_gguf(path)
            .ok()
            .and_then(|info| info.embedding_length);
        if let Ok(mut cache) = self.embedding_cache.lock() {
            cache.insert(path.to_path_buf(), (modified, size, dimension));
        }
        dimension
    }

    fn validate_input(&self, input: &DeploymentInput) -> AppResult<()> {
        if input.name.trim().is_empty() {
            return Err(AppError::new(
                "invalid_name",
                "Deployment name cannot be empty.",
            ));
        }
        if input.name.chars().count() > 80 {
            return Err(AppError::new(
                "invalid_name",
                "Deployment name must be 80 characters or fewer.",
            ));
        }
        if self.db.model(&input.model_id)?.is_none() {
            return Err(AppError::new(
                "model_not_found",
                "Select a model that exists in the model library.",
            ));
        }
        validate_host(&input.host)?;
        if !(1024..=65535).contains(&input.port) {
            return Err(AppError::new(
                "invalid_port",
                "Port must be between 1024 and 65535.",
            ));
        }
        if input.service_type == ServiceType::Chat
            && !(256..=1_048_576).contains(&input.context_size)
        {
            return Err(AppError::new(
                "invalid_context",
                "Context size must be between 256 and 1,048,576.",
            ));
        }
        if input.service_type == ServiceType::Chat {
            // The GGUF trained context is a hard ceiling; reject a longer window early
            // instead of letting llama.cpp fail while starting.
            let model = self.db.model(&input.model_id)?;
            if let Some(model) = model {
                let detail = model_detail(&self.db, &model.id)?;
                let trained = detail
                    .gguf
                    .as_ref()
                    .and_then(|gguf| gguf.context_length)
                    .filter(|context| *context >= 256);
                if let Some(trained) = trained {
                    if input.context_size as u64 > trained {
                        return Err(AppError::new(
                            "context_exceeds_model",
                            format!(
                                "Context size cannot exceed the model maximum of {} tokens.",
                                trained
                            ),
                        ));
                    }
                }
            }
        }
        if input.batch_size == 0 || input.batch_size > 65_536 {
            return Err(AppError::new(
                "invalid_batch",
                "Batch size must be between 1 and 65,536.",
            ));
        }
        if input.kv_cache_type.is_quantized() && input.flash_attention == FlashAttention::Off {
            return Err(AppError::new(
                "invalid_kv_cache",
                "Quantized KV cache requires flash attention.",
            ));
        }
        if input.gpu_layers < -1 || input.gpu_layers > 512 {
            return Err(AppError::new(
                "invalid_gpu_layers",
                "GPU layers must be -1 (Auto) or between 0 and 512.",
            ));
        }
        if input.threads < 0 || input.threads > 256 {
            return Err(AppError::new(
                "invalid_threads",
                "Threads must be 0 (Auto) or between 1 and 256.",
            ));
        }
        if input.runtime_type == RuntimeType::Cpu && input.gpu_layers != 0 {
            return Err(AppError::new(
                "invalid_gpu_layers",
                "CPU deployments must use 0 GPU layers.",
            ));
        }
        if input.runtime_type.is_gpu() && input.gpu_layers > 512 {
            return Err(AppError::new(
                "invalid_gpu_layers",
                "GPU layers cannot exceed 512.",
            ));
        }
        #[cfg(target_os = "macos")]
        if input.runtime_type == RuntimeType::Cuda {
            return Err(AppError::new(
                "runtime_unsupported",
                "CUDA is not available on macOS. Choose the Metal or CPU Runtime.",
            ));
        }
        #[cfg(windows)]
        if input.runtime_type == RuntimeType::Metal {
            return Err(AppError::new(
                "runtime_unsupported",
                "Metal is not available on Windows. Choose the CUDA, Vulkan or CPU Runtime.",
            ));
        }
        #[cfg(target_os = "macos")]
        if input.runtime_type == RuntimeType::Vulkan {
            return Err(AppError::new(
                "runtime_unsupported",
                "Vulkan is not available on macOS. Choose the Metal or CPU Runtime.",
            ));
        }
        Ok(())
    }

    fn new_api_key(&self, input: &DeploymentInput) -> AppResult<Option<Vec<u8>>> {
        if !input.api_key_enabled {
            return Ok(None);
        }
        Ok(Some(protect_secret(&generate_api_key())?))
    }

    fn update_api_key(
        &self,
        input: &DeploymentInput,
        existing: Option<Vec<u8>>,
    ) -> AppResult<Option<Option<Vec<u8>>>> {
        if !input.api_key_enabled {
            return Ok(Some(None));
        }
        if existing.is_some() {
            // Keep an already-generated key when editing unrelated settings.
            return Ok(None);
        }
        Ok(Some(Some(protect_secret(&generate_api_key())?)))
    }
}

fn generate_api_key() -> String {
    format!(
        "sk-inferhearth-{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

/// The `--alias` exposed to OpenAI clients.
///
/// Derived from the model name (then the deployment name) so logs, curl snippets, and client
/// configuration read as the model instead of a raw UUID. The `inferhearth-` prefix is
/// required by [`cleanup_orphans`], which identifies orphaned `llama-server` processes by it.
pub fn model_alias(deployment: &Deployment, model: Option<&Model>) -> String {
    let slug = model
        .map(|model| slugify(&model.name))
        .filter(|slug| !slug.is_empty())
        .or_else(|| {
            let slug = slugify(&deployment.name);
            (!slug.is_empty()).then_some(slug)
        })
        .unwrap_or_else(|| deployment.id.chars().take(8).collect());
    format!("inferhearth-{slug}")
}

fn slugify(value: &str) -> String {
    let mut slug = String::new();
    for ch in value.chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    let trimmed: String = slug.trim_matches('-').chars().take(40).collect();
    trimmed.trim_end_matches('-').to_string()
}

pub fn build_server_args(
    deployment: &Deployment,
    model_path: &str,
    alias: &str,
    api_key_file: Option<&std::path::Path>,
    cpu_moe_layers: Option<u32>,
    vulkan_device: Option<u32>,
) -> Vec<String> {
    let mut args = vec![
        "-m".into(),
        model_path.to_string(),
        "--host".into(),
        deployment.host.clone(),
        "--port".into(),
        deployment.port.to_string(),
        "-b".into(),
        deployment.batch_size.to_string(),
        "-fa".into(),
        deployment.flash_attention.as_arg().into(),
        "--cache-type-k".into(),
        deployment.kv_cache_type.as_arg().into(),
        "--cache-type-v".into(),
        deployment.kv_cache_type.as_arg().into(),
        "--parallel".into(),
        "1".into(),
        "--alias".into(),
        alias.to_string(),
        "--no-webui".into(),
        "--metrics".into(),
    ];
    // Chat context is a user-facing setting. Embedding/rerank context is fixed by
    // the model weights, so we deliberately let llama.cpp load it from the GGUF.
    if deployment.service_type == ServiceType::Chat {
        args.push("-c".into());
        args.push(deployment.context_size.to_string());
    }
    match deployment.runtime_type {
        RuntimeType::Cpu => {
            args.push("-ngl".into());
            args.push("0".into());
        }
        RuntimeType::Cuda | RuntimeType::Vulkan | RuntimeType::Metal => {
            args.push("-ngl".into());
            args.push(if deployment.gpu_layers < 0 {
                "auto".into()
            } else {
                deployment.gpu_layers.to_string()
            });
        }
    }
    if deployment.runtime_type == RuntimeType::Vulkan {
        if let Some(index) = vulkan_device {
            args.push("--device".into());
            args.push(format!("Vulkan{index}"));
        }
    }
    match deployment.service_type {
        ServiceType::Chat => {}
        ServiceType::Embedding => args.push("--embeddings".into()),
        ServiceType::Rerank => args.push("--reranking".into()),
    }
    if !deployment.kv_cache_offload && deployment.runtime_type.is_gpu() {
        args.push("-nkvo".into());
    }
    if let Some(layers) = cpu_moe_layers.filter(|layers| *layers > 0) {
        args.push("--n-cpu-moe".into());
        args.push(layers.to_string());
    }
    if deployment.threads > 0 {
        args.push("-t".into());
        args.push(deployment.threads.to_string());
    }
    if let Some(path) = api_key_file {
        args.push("--api-key-file".into());
        args.push(path.display().to_string());
    }
    args
}

pub fn validate_host(host: &str) -> AppResult<()> {
    let host = host.trim();
    if host.is_empty() {
        return Err(AppError::new(
            "invalid_host",
            "Listen host cannot be empty.",
        ));
    }
    if host.eq_ignore_ascii_case("localhost") {
        return Ok(());
    }
    if host.parse::<IpAddr>().is_ok() {
        return Ok(());
    }
    Err(AppError::new(
        "invalid_host",
        "Listen host must be an IP address or localhost.",
    ))
}

pub fn ensure_port_available(host: &str, port: u16) -> AppResult<()> {
    let host = connect_host(host);
    let address = if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    match TcpListener::bind(&address) {
        Ok(listener) => {
            drop(listener);
            Ok(())
        }
        Err(err) => Err(AppError::new(
            "port_unavailable",
            format!("Port {port} is not available on {host}."),
        )
        .with_details(err.to_string())),
    }
}

/// Find a free TCP port starting at `preferred`. This is used when creating a new
/// deployment so multiple services can coexist without manual port hunting.
pub fn find_available_port(host: &str, preferred: u16) -> AppResult<u16> {
    let start = preferred.clamp(1024, 65535);
    let host = connect_host(host);
    for offset in 0..=200u16 {
        let Some(port) = start.checked_add(offset) else {
            break;
        };
        let address = if host.contains(':') && !host.starts_with('[') {
            format!("[{host}]:{port}")
        } else {
            format!("{host}:{port}")
        };
        if let Ok(listener) = TcpListener::bind(&address) {
            drop(listener);
            return Ok(port);
        }
    }
    Err(AppError::new(
        "no_port_available",
        format!("No free port was found near {preferred} on {host}."),
    ))
}

/// A llama-server process reported by the OS.
struct ObservedProcess {
    pid: u32,
    parent_pid: Option<u32>,
    command_line: Option<String>,
}

/// Detect llama-server processes left behind by a previous InferHearth instance.
///
/// Services are only terminated when their command line carries one of our unique
/// `inferhearth-` model aliases **and** the process that started them is gone. The
/// parent check keeps a second app instance (or a dev reload) from killing services that are
/// still supervised. Recorded PIDs are cleared only for services that are confirmed dead.
pub fn cleanup_orphans(paths: &AppPaths, db: &Database) {
    let processes = match query_llama_processes() {
        Ok(processes) => processes,
        Err(err) => {
            // Keep the recorded PIDs so a later launch can retry instead of losing track.
            append_app_log(
                paths,
                &format!("Orphan cleanup skipped: unable to query processes: {err}"),
            );
            return;
        }
    };
    let mut system = match System::new_all() {
        Ok(system) => system,
        Err(err) => {
            append_app_log(paths, &format!("Orphan cleanup skipped: {err}"));
            return;
        }
    };
    system.refresh_processes(ProcessesToUpdate::All, true);
    let self_pid = std::process::id();
    let tracked = db.last_pids().unwrap_or_default();
    let mut terminated = Vec::new();

    for process in &processes {
        let Some(command_line) = process.command_line.as_deref() else {
            continue;
        };
        if !command_line
            .to_ascii_lowercase()
            .contains("--alias inferhearth-")
        {
            continue;
        }
        if let Some(parent_pid) = process.parent_pid {
            // A parent equal to our own PID can only be PID reuse: we start no services before
            // this sweep runs.
            let supervised = parent_pid != self_pid
                && system
                    .process(Pid::from_u32(parent_pid))
                    .map(|parent| {
                        parent
                            .name()
                            .to_string_lossy()
                            .to_ascii_lowercase()
                            .contains("inferhearth")
                    })
                    .unwrap_or(false);
            if supervised {
                continue;
            }
        }
        let success = terminate_orphan(process.pid);
        append_app_log(
            paths,
            &format!("Removed orphan llama-server PID {}: {success}", process.pid),
        );
        if success {
            terminated.push(process.pid);
        }
    }

    for (id, pid) in tracked {
        let still_running = processes.iter().any(|process| process.pid == pid);
        if !still_running || terminated.contains(&pid) {
            let _ = db.set_deployment_pid(&id, None);
        }
    }
}

fn terminate_orphan(pid: u32) -> bool {
    #[cfg(windows)]
    {
        let mut command = Command::new("taskkill");
        command
            .args(["/PID", &pid.to_string(), "/F", "/T"])
            .creation_flags(0x0800_0000);
        command
            .output()
            .map(|out| out.status.success())
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        Command::new("/bin/kill")
            .args(["-TERM", &pid.to_string()])
            .output()
            .map(|out| out.status.success())
            .unwrap_or(false)
    }
}

#[allow(non_snake_case)]
#[cfg(windows)]
#[derive(Debug, serde::Deserialize)]
struct Win32Process {
    #[serde(rename = "ProcessId")]
    process_id: u32,
    #[serde(rename = "ParentProcessId")]
    parent_process_id: u32,
    #[serde(rename = "CommandLine")]
    command_line: Option<String>,
}

#[cfg(windows)]
fn query_llama_processes() -> Result<Vec<ObservedProcess>, String> {
    let connection = wmi::WMIConnection::new().map_err(|err| err.to_string())?;
    let rows: Vec<Win32Process> = connection
        .raw_query(
            "SELECT ProcessId, ParentProcessId, CommandLine FROM Win32_Process \
             WHERE Name = 'llama-server.exe'",
        )
        .map_err(|err| err.to_string())?;
    Ok(rows
        .into_iter()
        .map(|row| ObservedProcess {
            pid: row.process_id,
            parent_pid: Some(row.parent_process_id),
            command_line: row.command_line,
        })
        .collect())
}

#[cfg(target_os = "macos")]
fn query_llama_processes() -> Result<Vec<ObservedProcess>, String> {
    let mut system = System::new_all().map_err(|err| err.to_string())?;
    system.refresh_processes(ProcessesToUpdate::All, true);
    Ok(system
        .processes()
        .iter()
        .filter(|(_, process)| {
            process
                .name()
                .to_string_lossy()
                .to_ascii_lowercase()
                .starts_with("llama-server")
        })
        .map(|(pid, process)| {
            let command_line = process
                .cmd()
                .iter()
                .map(|part| part.to_string_lossy())
                .collect::<Vec<_>>()
                .join(" ");
            ObservedProcess {
                pid: pid.as_u32(),
                parent_pid: process.parent().map(|parent| parent.as_u32()),
                command_line: Some(command_line),
            }
        })
        .collect())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn query_llama_processes() -> Result<Vec<ObservedProcess>, String> {
    Ok(Vec::new())
}

fn append_app_log(paths: &AppPaths, message: &str) {
    use std::io::Write;
    let path = paths.logs_dir.join("app.log");
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(file, "[{}] {message}", crate::database::now_rfc3339());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{
        Deployment, FlashAttention, KvCacheType, Model, ModelStatus, ServiceType,
    };

    fn deployment() -> Deployment {
        Deployment {
            id: "abc".into(),
            name: "Test".into(),
            model_id: "model".into(),
            runtime_type: RuntimeType::Cuda,
            runtime_version: "b13098".into(),
            service_type: ServiceType::Chat,
            host: "127.0.0.1".into(),
            port: 8080,
            context_size: 8192,
            gpu_layers: 20,
            threads: 0,
            batch_size: 512,
            flash_attention: FlashAttention::Auto,
            kv_cache_type: KvCacheType::F16,
            kv_cache_offload: true,
            api_key_enabled: true,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn builds_independent_arguments() {
        let args = build_server_args(
            &deployment(),
            "C:\\Models\\a b.gguf",
            "inferhearth-abc",
            Some(std::path::Path::new("C:\\Temp\\key.txt")),
            None,
            None,
        );
        assert!(args
            .windows(2)
            .any(|pair| pair == ["-m", "C:\\Models\\a b.gguf"]));
        assert!(args.windows(2).any(|pair| pair == ["-ngl", "20"]));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["--api-key-file", "C:\\Temp\\key.txt"]));
        assert!(args.windows(2).any(|pair| pair == ["-c", "8192"]));
        assert!(!args.iter().any(|arg| arg.contains("llama-server.exe -m")));
    }

    #[test]
    fn slugifies_model_names_for_aliases() {
        assert_eq!(slugify("Qwen2.5 7B Instruct"), "qwen2-5-7b-instruct");
        assert_eq!(slugify("  --  "), "");
        assert_eq!(model_alias(&deployment(), None), "inferhearth-test");
    }

    fn model(name: &str) -> Model {
        Model {
            id: "model".into(),
            name: name.into(),
            path: "C:\\Models\\a.gguf".into(),
            format: "GGUF".into(),
            size: 0,
            architecture: None,
            parameter_size: None,
            quantization: None,
            shard_count: 1,
            status: ModelStatus::Valid,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn aliases_read_as_the_model() {
        assert_eq!(
            model_alias(&deployment(), Some(&model("Qwen2.5 7B Instruct"))),
            "inferhearth-qwen2-5-7b-instruct"
        );
        // Names without ASCII characters fall back to the deployment name, never a raw id.
        assert_eq!(
            model_alias(&deployment(), Some(&model("本地模型"))),
            "inferhearth-test"
        );
    }

    #[test]
    fn cpu_uses_zero_gpu_layers() {
        let mut config = deployment();
        config.runtime_type = RuntimeType::Cpu;
        config.gpu_layers = 0;
        let args = build_server_args(&config, "model.gguf", "alias", None, None, None);
        assert!(args.windows(2).any(|pair| pair == ["-ngl", "0"]));
    }

    #[test]
    fn metal_uses_gpu_layers() {
        let mut config = deployment();
        config.runtime_type = RuntimeType::Metal;
        config.gpu_layers = 33;
        let args = build_server_args(&config, "model.gguf", "alias", None, None, None);
        assert!(args.windows(2).any(|pair| pair == ["-ngl", "33"]));

        config.gpu_layers = -1;
        let args = build_server_args(&config, "model.gguf", "alias", None, None, None);
        assert!(args.windows(2).any(|pair| pair == ["-ngl", "auto"]));
    }

    #[test]
    fn vulkan_pins_the_probed_device() {
        let mut config = deployment();
        config.runtime_type = RuntimeType::Vulkan;
        config.gpu_layers = 32;
        let args = build_server_args(&config, "model.gguf", "alias", None, None, Some(1));
        assert!(args.windows(2).any(|pair| pair == ["-ngl", "32"]));
        assert!(args.windows(2).any(|pair| pair == ["--device", "Vulkan1"]));

        // Without a probed device the flag is omitted and llama.cpp picks the default.
        let args = build_server_args(&config, "model.gguf", "alias", None, None, None);
        assert!(!args.iter().any(|arg| arg == "--device"));
    }

    #[test]
    fn moe_experts_stay_on_cpu_when_requested() {
        let args = build_server_args(&deployment(), "model.gguf", "alias", None, Some(12), None);
        assert!(args.windows(2).any(|pair| pair == ["--n-cpu-moe", "12"]));

        // Zero means every expert layer fits in VRAM, so no flag is emitted.
        let args = build_server_args(&deployment(), "model.gguf", "alias", None, Some(0), None);
        assert!(!args.iter().any(|arg| arg == "--n-cpu-moe"));
    }

    #[test]
    fn passes_kv_cache_type_and_offload() {
        let mut config = deployment();
        config.kv_cache_type = KvCacheType::Q8_0;
        let args = build_server_args(&config, "model.gguf", "alias", None, None, None);
        assert!(args
            .windows(2)
            .any(|pair| pair == ["--cache-type-k", "q8_0"]));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["--cache-type-v", "q8_0"]));
        assert!(!args.iter().any(|arg| arg == "-nkvo"));

        config.kv_cache_offload = false;
        let args = build_server_args(&config, "model.gguf", "alias", None, None, None);
        assert!(args.iter().any(|arg| arg == "-nkvo"));

        // CPU deployments have no GPU KV cache to offload.
        config.runtime_type = RuntimeType::Cpu;
        config.gpu_layers = 0;
        let args = build_server_args(&config, "model.gguf", "alias", None, None, None);
        assert!(!args.iter().any(|arg| arg == "-nkvo"));
    }

    #[test]
    fn rejects_hostnames_other_than_localhost() {
        assert!(validate_host("127.0.0.1").is_ok());
        assert!(validate_host("localhost").is_ok());
        assert!(validate_host("0.0.0.0").is_ok());
        assert!(validate_host("example.com").is_err());
    }

    #[test]
    fn embedding_service_enables_embedding_endpoint() {
        let mut config = deployment();
        config.service_type = ServiceType::Embedding;
        let args = build_server_args(&config, "embed.gguf", "alias", None, None, None);
        assert!(args.contains(&"--embeddings".to_string()));
        assert!(!args.contains(&"--reranking".to_string()));
        assert!(!args.contains(&"-c".to_string()));
    }

    #[test]
    fn rerank_service_enables_rerank_endpoint() {
        let mut config = deployment();
        config.service_type = ServiceType::Rerank;
        let args = build_server_args(&config, "rerank.gguf", "alias", None, None, None);
        assert!(args.contains(&"--reranking".to_string()));
        assert!(!args.contains(&"--embeddings".to_string()));
        assert!(!args.contains(&"-c".to_string()));
    }

    #[test]
    fn generates_unique_api_keys() {
        let first = generate_api_key();
        let second = generate_api_key();
        assert!(first.starts_with("sk-inferhearth-"));
        assert!(first.len() > 40);
        assert_ne!(first, second);
    }
}
