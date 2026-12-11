use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RuntimeType {
    Cpu,
    Cuda,
    /// llama.cpp's cross-vendor Vulkan backend, used for AMD and Intel GPUs on Windows.
    Vulkan,
    /// llama.cpp's Metal backend, used on Apple Silicon macOS.
    Metal,
}

impl RuntimeType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Cpu => "cpu",
            Self::Cuda => "cuda",
            Self::Vulkan => "vulkan",
            Self::Metal => "metal",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value.to_ascii_lowercase().as_str() {
            "cpu" => Some(Self::Cpu),
            "cuda" => Some(Self::Cuda),
            "vulkan" => Some(Self::Vulkan),
            "metal" => Some(Self::Metal),
            _ => None,
        }
    }

    /// Runtime types that use GPU layers. CPU intentionally does not.
    pub fn is_gpu(self) -> bool {
        matches!(self, Self::Cuda | Self::Vulkan | Self::Metal)
    }
}

impl std::fmt::Display for RuntimeType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ServiceType {
    #[default]
    Chat,
    Embedding,
    Rerank,
}

impl ServiceType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Chat => "chat",
            Self::Embedding => "embedding",
            Self::Rerank => "rerank",
        }
    }

    pub fn parse(value: &str) -> Self {
        match value.to_ascii_lowercase().as_str() {
            "embedding" => Self::Embedding,
            "rerank" => Self::Rerank,
            _ => Self::Chat,
        }
    }
}

impl std::fmt::Display for ServiceType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum DeploymentStatus {
    #[default]
    Stopped,
    Starting,
    Running,
    Stopping,
    Failed,
}

impl DeploymentStatus {
    pub fn is_active(self) -> bool {
        matches!(self, Self::Starting | Self::Running | Self::Stopping)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FlashAttention {
    Auto,
    On,
    Off,
}

impl FlashAttention {
    pub fn as_arg(&self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::On => "on",
            Self::Off => "off",
        }
    }
}

/// KV cache element type passed to llama.cpp as `--cache-type-k/v`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KvCacheType {
    #[default]
    F16,
    Q8_0,
    Q4_0,
}

impl KvCacheType {
    pub fn as_arg(&self) -> &'static str {
        match self {
            Self::F16 => "f16",
            Self::Q8_0 => "q8_0",
            Self::Q4_0 => "q4_0",
        }
    }

    pub fn parse(value: &str) -> Self {
        match value {
            "q8_0" => Self::Q8_0,
            "q4_0" => Self::Q4_0,
            _ => Self::F16,
        }
    }

    /// Bytes stored per KV element, scaled by 32 to stay in integer math.
    /// f16 = 2 bytes; q8_0 = 34 bytes per 32 elements; q4_0 = 18 bytes per 32.
    pub fn bytes_per_element_x32(&self) -> u64 {
        match self {
            Self::F16 => 64,
            Self::Q8_0 => 34,
            Self::Q4_0 => 18,
        }
    }

    pub fn is_quantized(&self) -> bool {
        !matches!(self, Self::F16)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelStatus {
    Valid,
    Incomplete,
    Invalid,
}

impl ModelStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Valid => "valid",
            Self::Incomplete => "incomplete",
            Self::Invalid => "invalid",
        }
    }

    pub fn parse(value: &str) -> Self {
        match value {
            "valid" => Self::Valid,
            "incomplete" => Self::Incomplete,
            _ => Self::Invalid,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    pub name: String,
    pub path: String,
    pub format: String,
    pub size: u64,
    pub architecture: Option<String>,
    pub parameter_size: Option<String>,
    pub quantization: Option<String>,
    pub shard_count: u32,
    pub status: ModelStatus,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelShard {
    pub index: u32,
    pub total: u32,
    pub path: String,
    pub file_name: String,
    pub size: u64,
    pub exists: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GgufInfo {
    pub version: u32,
    pub tensor_count: u64,
    pub metadata_count: u64,
    pub architecture: Option<String>,
    pub name: Option<String>,
    pub file_type: Option<u32>,
    pub quantization: Option<String>,
    pub parameter_count: Option<u64>,
    pub block_count: Option<u32>,
    pub context_length: Option<u64>,
    pub embedding_length: Option<u32>,
    pub head_count: Option<u32>,
    pub head_count_kv: Option<u32>,
    pub key_length: Option<u32>,
    pub value_length: Option<u32>,
    /// Number of experts per layer for mixture-of-experts models.
    pub expert_count: Option<u32>,
    /// Experts activated per token. Kept for display; it does not change weight size.
    pub expert_used_count: Option<u32>,
    /// Per-expert feed-forward width, used to estimate expert weight bytes.
    pub expert_feed_forward_length: Option<u32>,
    /// Feed-forward width of always-active shared experts, which stay dense.
    pub expert_shared_feed_forward_length: Option<u32>,
    /// True when the chat template exposes a thinking switch, so a reply can skip reasoning.
    pub supports_reasoning: bool,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDetail {
    pub model: Model,
    pub file_exists: bool,
    pub shards: Vec<ModelShard>,
    pub gguf: Option<GgufInfo>,
    pub parse_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IgnoredModel {
    pub path: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub phase: String,
    pub current: usize,
    pub total: usize,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Deployment {
    pub id: String,
    pub name: String,
    pub model_id: String,
    pub runtime_type: RuntimeType,
    pub runtime_version: String,
    #[serde(default)]
    pub service_type: ServiceType,
    pub host: String,
    pub port: u16,
    pub context_size: u32,
    pub gpu_layers: i32,
    pub threads: i32,
    pub batch_size: u32,
    pub flash_attention: FlashAttention,
    #[serde(default)]
    pub kv_cache_type: KvCacheType,
    #[serde(default = "default_kv_cache_offload")]
    pub kv_cache_offload: bool,
    pub api_key_enabled: bool,
    pub created_at: String,
    pub updated_at: String,
}

fn default_kv_cache_offload() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentInput {
    pub name: String,
    pub model_id: String,
    pub runtime_type: RuntimeType,
    #[serde(default)]
    pub service_type: ServiceType,
    pub host: String,
    pub port: u16,
    pub context_size: u32,
    pub gpu_layers: i32,
    pub threads: i32,
    pub batch_size: u32,
    pub flash_attention: FlashAttention,
    #[serde(default)]
    pub kv_cache_type: KvCacheType,
    #[serde(default = "default_kv_cache_offload")]
    pub kv_cache_offload: bool,
    pub api_key_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentRuntime {
    pub status: DeploymentStatus,
    pub pid: Option<u32>,
    pub started_at: Option<String>,
    pub last_health_at: Option<String>,
    pub exit_code: Option<i32>,
    pub error: Option<String>,
    pub api_base_url: Option<String>,
    pub model_alias: Option<String>,
    pub uptime_seconds: Option<u64>,
    pub server_context_size: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentStatusEvent {
    pub deployment_id: String,
    #[serde(flatten)]
    pub runtime: DeploymentRuntime,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentView {
    #[serde(flatten)]
    pub config: Deployment,
    #[serde(flatten)]
    pub runtime: DeploymentRuntime,
    pub model_name: Option<String>,
    pub model_path: Option<String>,
    pub model_status: Option<ModelStatus>,
    pub api_key_set: bool,
    pub embedding_dimension: Option<u32>,
    /// Whether the chat template can skip reasoning per request; `None` for non-chat services.
    pub supports_reasoning: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentLog {
    pub deployment_id: String,
    pub timestamp: String,
    pub stream: String,
    pub line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentMetrics {
    pub deployment_id: String,
    pub timestamp: String,
    pub pid: Option<u32>,
    pub cpu_percent: Option<f32>,
    pub memory_bytes: Option<u64>,
    pub uptime_seconds: Option<u64>,
    /// Cumulative prompt tokens for the current server process, including cached tokens.
    pub prompt_tokens: Option<u64>,
    /// Cumulative prompt tokens reused from the KV cache for the current server process.
    pub prompt_cached_tokens: Option<u64>,
    /// Cumulative generated tokens for the current server process.
    pub generated_tokens: Option<u64>,
    /// Average generation throughput in tokens per second.
    pub tokens_per_second: Option<f64>,
    pub gpu_name: Option<String>,
    pub gpu_utilization: Option<f32>,
    pub gpu_memory_used: Option<u64>,
    pub gpu_memory_total: Option<u64>,
    pub gpu_memory_scope: Option<String>,
    pub system_memory_used: Option<u64>,
    pub system_memory_total: Option<u64>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub model_directory: String,
    pub default_host: String,
    pub default_port: u16,
    pub default_context_size: u32,
    pub default_gpu_layers_policy: String,
    pub stop_services_on_exit: bool,
    pub language: String,
    pub theme: String,
    pub close_behavior: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    pub model_directory: Option<String>,
    pub default_host: Option<String>,
    pub default_port: Option<u16>,
    pub default_context_size: Option<u32>,
    pub default_gpu_layers_policy: Option<String>,
    pub stop_services_on_exit: Option<bool>,
    pub language: Option<String>,
    pub theme: Option<String>,
    pub close_behavior: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPathsInfo {
    pub data_dir: String,
    pub models_dir: String,
    pub logs_dir: String,
    pub cache_dir: String,
    pub database_path: String,
    pub configs_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub name: String,
    pub vendor: String,
    pub vram_total: Option<u64>,
    pub vram_used: Option<u64>,
    pub driver_version: Option<String>,
    /// Best-effort classification: `integrated`, `discrete` or `unknown`.
    pub adapter_type: String,
    /// NVIDIA CUDA compute capability, for example `8.9` for Ada / RTX 40.
    pub compute_capability: Option<String>,
    pub utilization: Option<f32>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryInfo {
    pub total: u64,
    pub available: u64,
    pub used: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CudaInfo {
    pub available: bool,
    pub driver_cuda_version: Option<String>,
    pub driver_version: Option<String>,
    /// Minimum driver branch accepted by the bundled CUDA 13.x runtime.
    pub minimum_driver_version: String,
    pub driver_compatible: bool,
    pub device_name: Option<String>,
    pub nvidia_smi_available: bool,
    /// Non-fatal compatibility note (for example a PTX-only GPU architecture).
    pub warning: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VulkanInfo {
    pub available: bool,
    /// The Vulkan loader (`vulkan-1.dll`) shipped by the graphics driver.
    pub loader_available: bool,
    pub devices: Vec<VulkanDevice>,
    /// Device llama.cpp will be pointed at with `--device Vulkan{n}`.
    pub selected_device_index: Option<u32>,
    pub device_name: Option<String>,
    pub device_memory_total: Option<u64>,
    pub device_memory_free: Option<u64>,
    pub warning: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VulkanDevice {
    pub index: u32,
    pub name: String,
    pub memory_total: Option<u64>,
    pub memory_free: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub os_name: String,
    pub os_version: String,
    pub architecture: String,
    /// Best-effort machine class: `laptop`, `desktop`, `mini_pc` or `unknown`.
    pub device_type: String,
    pub cpu_brand: String,
    pub cpu_cores: usize,
    pub cpu_threads: usize,
    pub memory_total: u64,
    pub memory_available: u64,
    pub gpus: Vec<GpuInfo>,
    pub cuda: CudaInfo,
    /// Cross-vendor Vulkan acceleration. Present on Windows only.
    pub vulkan: Option<VulkanInfo>,
    /// Apple Silicon Metal acceleration. Only present on macOS.
    pub metal: Option<MetalInfo>,
    pub detected_at: String,
}

/// Metal is the only GPU backend bundled for macOS. Apple Silicon uses unified
/// memory, so there is no separate VRAM total to report.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetalInfo {
    pub available: bool,
    pub device_name: Option<String>,
    pub gpu_cores: Option<u32>,
    /// For example `Metal 3`, as reported by `system_profiler`.
    pub metal_family: Option<String>,
    pub unified_memory: bool,
    /// The portion of unified memory InferHearth treats as the GPU budget.
    pub recommended_memory_bytes: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeBuildInfo {
    pub runtime_type: String,
    pub display_name: String,
    pub version: Option<String>,
    pub build: Option<String>,
    pub path: String,
    pub available: bool,
    pub dependencies_ok: bool,
    pub missing_files: Vec<String>,
    pub missing_dependencies: Vec<String>,
    pub warning: Option<String>,
    pub error: Option<String>,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub pinned_version: String,
    pub manifest_version: String,
    pub source: String,
    pub checked_at: String,
    pub cpu: RuntimeBuildInfo,
    /// CUDA build. Present on Windows only.
    pub cuda: Option<RuntimeBuildInfo>,
    /// Vulkan build. Present on Windows only.
    pub vulkan: Option<RuntimeBuildInfo>,
    /// Metal build. Present on macOS only.
    pub metal: Option<RuntimeBuildInfo>,
    pub recommended: RuntimeType,
}

/// A machine-readable note about a GPU layer recommendation. The UI maps `code`
/// to a localized string; `value` carries optional context such as MiB in use.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuLayerNote {
    pub code: String,
    pub value: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuLayerRecommendation {
    pub recommended_layers: i32,
    pub total_layers: Option<u32>,
    pub model_size_bytes: u64,
    pub vram_total_bytes: Option<u64>,
    pub vram_budget_bytes: u64,
    pub estimated_kv_cache_bytes: u64,
    pub per_layer_bytes: Option<u64>,
    /// True when the GGUF declares mixture-of-experts weights.
    pub moe: bool,
    /// Estimated bytes of expert tensors, which can stay in system memory.
    pub expert_bytes: u64,
    /// Estimated bytes of non-expert (attention/embedding) tensors, which are offloaded to the GPU.
    pub dense_bytes: u64,
    /// Layers whose expert weights should stay in system memory (`--n-cpu-moe`).
    pub cpu_moe_layers: Option<u32>,
    pub estimated: bool,
    pub notes: Vec<GpuLayerNote>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    pub deployment_id: String,
    pub messages: Vec<ChatMessage>,
    #[serde(default = "default_temperature")]
    pub temperature: f32,
    #[serde(default = "default_max_tokens")]
    pub max_tokens: u32,
    #[serde(default = "default_top_p")]
    pub top_p: f32,
    /// `Some(false)` asks llama-server to skip reasoning for this turn only.
    #[serde(default)]
    pub enable_thinking: Option<bool>,
}

fn default_temperature() -> f32 {
    0.7
}
fn default_max_tokens() -> u32 {
    512
}
fn default_top_p() -> f32 {
    0.95
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ChatEvent {
    Start {
        model: String,
        started_at: String,
    },
    Delta {
        content: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        reasoning: Option<String>,
    },
    Done {
        completion_tokens: Option<u64>,
        prompt_tokens: Option<u64>,
        /// Share of this request's prompt tokens served from the KV cache.
        #[serde(skip_serializing_if = "Option::is_none")]
        cache_hit_ratio: Option<f64>,
        first_token_ms: Option<u64>,
        tokens_per_second: Option<f64>,
        total_ms: u64,
        /// `stop` when the model finished on its own, `length` when the output
        /// limit or the context window ended generation early.
        #[serde(skip_serializing_if = "Option::is_none")]
        finish_reason: Option<String>,
    },
    Stopped {
        total_ms: u64,
    },
    Error {
        message: String,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddingItem {
    pub index: u32,
    pub embedding: Vec<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddingResult {
    pub model: Option<String>,
    pub dimension: usize,
    pub data: Vec<EmbeddingItem>,
    pub prompt_tokens: Option<u64>,
    pub total_tokens: Option<u64>,
    pub total_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RerankItem {
    pub index: u32,
    pub relevance_score: f64,
    pub document: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RerankResult {
    pub model: Option<String>,
    pub results: Vec<RerankItem>,
    pub total_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentApiInfo {
    pub deployment_id: String,
    pub base_url: String,
    pub api_key_enabled: bool,
    pub model_alias: String,
    pub service_type: ServiceType,
    pub status: DeploymentStatus,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseRequest {
    /// "ask" shows the full minimize/quit choices; "quit" is a confirmation
    /// because services are running (for example from the tray menu).
    pub mode: String,
    pub running_services: usize,
    pub total_services: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub tauri_version: String,
    pub runtime_version: String,
    pub platform: String,
}
