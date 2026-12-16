use crate::core::gguf_parser::parse_gguf;
use crate::core::paths::path_to_string;
use crate::database::now_rfc3339;
use crate::error::{AppError, AppResult};
use crate::models::{
    FlashAttention, GgufInfo, GpuLayerNote, GpuLayerRecommendation, KvCacheType, Model,
    RuntimeBuildInfo, RuntimeInfo, RuntimeType, SystemInfo,
};
#[cfg(any(windows, test))]
use crate::models::VulkanDevice;
#[cfg(windows)]
use crate::models::VulkanInfo;
use serde::Deserialize;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const MIB: u64 = 1024 * 1024;
/// llama.cpp graph scratch buffer allocated on top of the weights.
const GPU_COMPUTE_BUFFER: u64 = 512 * MIB;
/// GPU backend context and driver allocations every GPU process pays.
const GPU_CONTEXT_BYTES: u64 = 320 * MIB;
/// f32 logits for one batch token at roughly a 160k vocabulary.
const LOGITS_BYTES_PER_TOKEN: u64 = 640 * 1024;
/// llama.cpp defaults to a 512-token micro-batch.
const MAX_UBATCH: u64 = 512;

#[derive(Debug, Clone, Deserialize)]
struct RuntimeManifest {
    #[serde(rename = "pinnedVersion")]
    pinned_version: String,
    #[serde(rename = "llamaCppVersion")]
    llama_cpp_version: String,
    source: String,
    /// Windows required files. Kept at the top level for compatibility with the
    /// original Windows-only manifest.
    #[serde(default, rename = "requiredFiles")]
    required_files: Option<RequiredFiles>,
    /// macOS-specific runtime metadata.
    #[serde(default)]
    macos: Option<PlatformRuntime>,
}

#[derive(Debug, Clone, Deserialize)]
struct PlatformRuntime {
    #[serde(default, rename = "requiredFiles")]
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    required_files: Option<RequiredFiles>,
}

#[derive(Debug, Clone, Deserialize)]
struct RequiredFiles {
    common: Vec<String>,
    #[serde(default, rename = "cpuPatterns")]
    cpu_patterns: Vec<String>,
    #[serde(default, rename = "cudaPatterns")]
    cuda_patterns: Vec<String>,
    #[serde(default, rename = "vulkanPatterns")]
    vulkan_patterns: Vec<String>,
    #[serde(default, rename = "metalPatterns")]
    metal_patterns: Vec<String>,
}

impl Default for RequiredFiles {
    fn default() -> Self {
        if cfg!(windows) {
            Self {
                common: [
                    "llama-server.exe",
                    "llama-server-impl.dll",
                    "llama-common.dll",
                    "llama.dll",
                    "mtmd.dll",
                    "ggml.dll",
                    "ggml-base.dll",
                    "libomp.dll",
                ]
                .iter()
                .map(|value| value.to_string())
                .collect(),
                cpu_patterns: vec!["ggml-cpu-*.dll".into()],
                cuda_patterns: vec![
                    "ggml-cuda.dll".into(),
                    "cudart64_*.dll".into(),
                    "cublas64_*.dll".into(),
                    "cublasLt64_*.dll".into(),
                ],
                vulkan_patterns: vec!["ggml-vulkan.dll".into()],
                metal_patterns: Vec::new(),
            }
        } else {
            Self {
                common: [
                    "llama-server",
                    "libllama-server-impl.dylib",
                    "libllama-common.1.dylib",
                    "libllama.1.dylib",
                    "libmtmd.1.dylib",
                    "libggml.1.dylib",
                    "libggml-base.1.dylib",
                    "libggml-cpu.1.dylib",
                    "libggml-metal.1.dylib",
                    "libggml-blas.1.dylib",
                    "libggml-rpc.1.dylib",
                ]
                .iter()
                .map(|value| value.to_string())
                .collect(),
                cpu_patterns: vec!["libggml-cpu.1.dylib".into()],
                cuda_patterns: Vec::new(),
                vulkan_patterns: Vec::new(),
                metal_patterns: vec!["libggml-metal.1.dylib".into()],
            }
        }
    }
}

pub struct RuntimeManager {
    root: PathBuf,
    manifest: RuntimeManifest,
}

impl RuntimeManager {
    pub fn new(resource_dir: Option<&Path>) -> Self {
        let root = resolve_runtime_root(resource_dir);
        let manifest_path = root.join("manifest.json");
        let manifest = std::fs::read_to_string(&manifest_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<RuntimeManifest>(&raw).ok())
            .unwrap_or_else(|| RuntimeManifest {
                pinned_version: "b13098".into(),
                llama_cpp_version: "1.1.1-dev (build 13098)".into(),
                source: "https://github.com/ggml-org/llama.cpp/releases/tag/b13098".into(),
                required_files: None,
                macos: None,
            });
        Self { root, manifest }
    }

    pub fn pinned_version(&self) -> &str {
        &self.manifest.pinned_version
    }

    pub fn llama_cpp_version(&self) -> &str {
        &self.manifest.llama_cpp_version
    }

    fn required_files(&self) -> RequiredFiles {
        #[cfg(target_os = "macos")]
        {
            if let Some(required) = self
                .manifest
                .macos
                .as_ref()
                .and_then(|macos| macos.required_files.clone())
            {
                return required;
            }
        }
        let _ = &self.manifest.macos;
        self.manifest.required_files.clone().unwrap_or_default()
    }

    /// On macOS there is a single universal llama.cpp build that contains both the
    /// Metal and CPU backends. CPU deployments run that build with `-ngl 0`, so both
    /// runtime cards point at `metal/` instead of shipping the archive twice.
    fn runtime_dir_name(runtime_type: RuntimeType) -> &'static str {
        match runtime_type {
            RuntimeType::Cuda => "cuda",
            RuntimeType::Vulkan => "vulkan",
            RuntimeType::Metal => "metal",
            RuntimeType::Cpu => {
                if cfg!(target_os = "macos") {
                    "metal"
                } else {
                    "cpu"
                }
            }
        }
    }

    fn server_file_name() -> &'static str {
        if cfg!(windows) {
            "llama-server.exe"
        } else {
            "llama-server"
        }
    }

    pub fn server_path(&self, runtime_type: RuntimeType) -> PathBuf {
        self.build_dir(runtime_type).join(Self::server_file_name())
    }

    pub fn build_dir(&self, runtime_type: RuntimeType) -> PathBuf {
        self.root.join(Self::runtime_dir_name(runtime_type))
    }

    pub fn runtime_info(&self) -> RuntimeInfo {
        let cpu = self.inspect(RuntimeType::Cpu, false);
        #[cfg(windows)]
        {
            let cuda = self.inspect(RuntimeType::Cuda, false);
            let vulkan = self.inspect(RuntimeType::Vulkan, false);
            let recommended = if cuda.available {
                RuntimeType::Cuda
            } else if vulkan.available {
                RuntimeType::Vulkan
            } else {
                RuntimeType::Cpu
            };
            RuntimeInfo {
                pinned_version: self.manifest.pinned_version.clone(),
                manifest_version: self.manifest.llama_cpp_version.clone(),
                source: self.manifest.source.clone(),
                checked_at: now_rfc3339(),
                cpu,
                cuda: Some(cuda),
                vulkan: Some(vulkan),
                metal: None,
                recommended,
            }
        }
        #[cfg(target_os = "macos")]
        {
            let metal = self.inspect(RuntimeType::Metal, false);
            let recommended = if metal.available {
                RuntimeType::Metal
            } else {
                RuntimeType::Cpu
            };
            RuntimeInfo {
                pinned_version: self.manifest.pinned_version.clone(),
                manifest_version: self.manifest.llama_cpp_version.clone(),
                source: self.manifest.source.clone(),
                checked_at: now_rfc3339(),
                cpu,
                cuda: None,
                vulkan: None,
                metal: Some(metal),
                recommended,
            }
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            RuntimeInfo {
                pinned_version: self.manifest.pinned_version.clone(),
                manifest_version: self.manifest.llama_cpp_version.clone(),
                source: self.manifest.source.clone(),
                checked_at: now_rfc3339(),
                cpu,
                cuda: None,
                vulkan: None,
                metal: None,
                recommended: RuntimeType::Cpu,
            }
        }
    }

    pub fn validate(&self, runtime_type: RuntimeType) -> RuntimeBuildInfo {
        self.inspect(runtime_type, true)
    }

    fn inspect(&self, runtime_type: RuntimeType, execute: bool) -> RuntimeBuildInfo {
        let dir = self.build_dir(runtime_type);
        let display_name = match runtime_type {
            RuntimeType::Cpu => "CPU",
            RuntimeType::Cuda => "CUDA",
            RuntimeType::Vulkan => "Vulkan",
            RuntimeType::Metal => "Metal",
        };
        let required = self.required_files();
        let mut missing_files = Vec::new();
        let mut missing_dependencies = Vec::new();

        for name in &required.common {
            if !dir.join(name).is_file() {
                missing_files.push(name.clone());
            }
        }
        let patterns = match runtime_type {
            RuntimeType::Cpu => &required.cpu_patterns,
            RuntimeType::Cuda => &required.cuda_patterns,
            RuntimeType::Vulkan => &required.vulkan_patterns,
            RuntimeType::Metal => &required.metal_patterns,
        };
        if dir.is_dir() {
            for pattern in patterns {
                if !pattern_exists(&dir, pattern) {
                    missing_dependencies.push(pattern.clone());
                }
            }
        } else {
            missing_dependencies.extend(patterns.iter().cloned());
        }

        let exe = dir.join(Self::server_file_name());
        let has_exe = exe.is_file();
        let dependencies_ok = missing_files.is_empty() && missing_dependencies.is_empty();
        let available = has_exe && dependencies_ok;
        let size_bytes = directory_size(&dir);

        if !dir.exists() {
            return RuntimeBuildInfo {
                runtime_type: runtime_type.to_string(),
                display_name: display_name.into(),
                version: Some(self.manifest.llama_cpp_version.clone()),
                build: Some(self.manifest.pinned_version.clone()),
                path: path_to_string(&dir),
                available: false,
                dependencies_ok: false,
                missing_files,
                missing_dependencies,
                warning: None,
                error: Some(format!(
                    "The {} Runtime is not installed. Expected {}.",
                    display_name,
                    dir.display()
                )),
                size_bytes,
            };
        }

        let mut version = Some(self.manifest.llama_cpp_version.clone());
        let mut build = Some(self.manifest.pinned_version.clone());
        let mut error = None;
        let mut warning = None;

        if execute && available {
            match run_version(&dir) {
                Ok(output) => {
                    if let Some(parsed) = parse_version_line(&output) {
                        version = Some(parsed.0);
                        build = Some(parsed.1);
                    }
                }
                Err(err) => {
                    error = Some(format!(
                        "{} exists but failed to start: {err}",
                        Self::server_file_name()
                    ));
                }
            }
        }

        if !missing_dependencies.is_empty() {
            warning = Some(match runtime_type {
                RuntimeType::Cuda => {
                    "CUDA Runtime dependencies are missing. Install the full pinned CUDA runtime package before starting CUDA deployments.".into()
                }
                RuntimeType::Vulkan => {
                    "The Vulkan backend library is missing. Reinstall the pinned runtime with scripts/fetch-runtime.ps1 -Runtime vulkan.".into()
                }
                RuntimeType::Metal => {
                    "The Metal backend library is missing. Reinstall the pinned macOS runtime with scripts/fetch-runtime-macos.sh.".into()
                }
                RuntimeType::Cpu => {
                    if cfg!(target_os = "macos") {
                        "The CPU backend library is missing. Reinstall the pinned macOS runtime with scripts/fetch-runtime-macos.sh.".into()
                    } else {
                        "One or more CPU backend DLLs are missing.".into()
                    }
                }
            });
        }

        RuntimeBuildInfo {
            runtime_type: runtime_type.to_string(),
            display_name: display_name.into(),
            version,
            build,
            path: path_to_string(&dir),
            available,
            dependencies_ok,
            missing_files,
            missing_dependencies,
            warning,
            error,
            size_bytes,
        }
    }

    /// Probe the bundled Vulkan build for usable devices.
    ///
    /// `llama-server --list-devices` reports the Vulkan device order and memory. That is
    /// both a driver compatibility check and the source for `--device Vulkan{n}`. Hardware
    /// detection later aligns the displayed memory with the OS counters where possible.
    #[cfg(windows)]
    pub fn vulkan_info(&self) -> VulkanInfo {
        let build = self.inspect(RuntimeType::Vulkan, false);
        let loader_available = vulkan_loader_available();
        let unavailable = |error: String| VulkanInfo {
            available: false,
            loader_available,
            devices: Vec::new(),
            selected_device_index: None,
            device_name: None,
            device_memory_total: None,
            device_memory_free: None,
            warning: None,
            error: Some(error),
        };
        if !build.available {
            return unavailable(
                build
                    .error
                    .clone()
                    .unwrap_or_else(|| "The Vulkan Runtime is not installed.".into()),
            );
        }
        if !loader_available {
            return unavailable(
                "The Vulkan loader (vulkan-1.dll) was not found. Update or reinstall the graphics driver, or use the CPU Runtime."
                    .into(),
            );
        }
        let devices = match run_list_devices(&self.build_dir(RuntimeType::Vulkan)) {
            Ok(output) => parse_vulkan_devices(&output),
            Err(err) => {
                return unavailable(format!(
                    "The Vulkan runtime failed to enumerate devices: {err}"
                ))
            }
        };
        if devices.is_empty() {
            return unavailable(
                "No Vulkan-capable GPU was detected. Update the graphics driver, or use the CPU Runtime."
                    .into(),
            );
        }
        let selected = devices
            .iter()
            .max_by_key(|device| device.memory_free.or(device.memory_total).unwrap_or(0))
            .expect("vulkan device list is not empty");
        VulkanInfo {
            available: true,
            loader_available,
            selected_device_index: Some(selected.index),
            device_name: Some(selected.name.clone()),
            device_memory_total: selected.memory_total,
            device_memory_free: selected.memory_free,
            devices,
            warning: None,
            error: None,
        }
    }
}

#[cfg(windows)]
fn vulkan_loader_available() -> bool {
    std::env::var_os("SystemRoot")
        .map(|root| {
            Path::new(&root)
                .join("System32")
                .join("vulkan-1.dll")
                .is_file()
        })
        .unwrap_or(false)
}

#[cfg(windows)]
fn run_list_devices(dir: &Path) -> AppResult<String> {
    let exe = dir.join(RuntimeManager::server_file_name());
    let mut command = Command::new(&exe);
    command.arg("--list-devices").current_dir(dir);
    command.creation_flags(CREATE_NO_WINDOW);
    let output = command.output().map_err(|err| {
        AppError::new(
            "runtime_execute_failed",
            format!("Unable to execute {}: {err}", exe.display()),
        )
    })?;
    Ok(format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    ))
}

/// Parse `llama-server --list-devices` output, for example:
///
/// ```text
/// Available devices:
///   Vulkan0: NVIDIA GeForce RTX 4060 (7956 MiB, 7188 MiB free)
/// ```
#[cfg(any(windows, test))]
fn parse_vulkan_devices(output: &str) -> Vec<VulkanDevice> {
    let Ok(re) =
        regex::Regex::new(r"(?m)^\s*Vulkan(\d+):\s*(.+?)\s*\((\d+) MiB(?:,\s*(\d+) MiB free)?\)")
    else {
        return Vec::new();
    };
    const MIB: u64 = 1024 * 1024;
    re.captures_iter(output)
        .filter_map(|caps| {
            let index = caps.get(1)?.as_str().parse().ok()?;
            let name = caps.get(2)?.as_str().trim().to_string();
            let memory_total = caps
                .get(3)
                .and_then(|value| value.as_str().parse::<u64>().ok())
                .map(|mib| mib * MIB);
            let memory_free = caps
                .get(4)
                .and_then(|value| value.as_str().parse::<u64>().ok())
                .map(|mib| mib * MIB);
            Some(VulkanDevice {
                index,
                name,
                memory_total,
                memory_free,
            })
        })
        .collect()
}

fn resolve_runtime_root(resource_dir: Option<&Path>) -> PathBuf {
    if let Some(explicit) = std::env::var_os("INFERHEARTH_RUNTIME_DIR") {
        return PathBuf::from(explicit);
    }
    let mut candidates = Vec::new();
    if let Some(resource_dir) = resource_dir {
        candidates.push(
            resource_dir
                .join("resources")
                .join("runtime")
                .join("llama.cpp"),
        );
        candidates.push(resource_dir.join("runtime").join("llama.cpp"));
        candidates.push(resource_dir.join("llama.cpp"));
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("runtime")
            .join("llama.cpp"),
    );
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("resources").join("runtime").join("llama.cpp"));
            candidates.push(parent.join("runtime").join("llama.cpp"));
        }
    }
    candidates
        .into_iter()
        .find(|path| path.join("manifest.json").is_file() || path.join("cpu").is_dir())
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("resources")
                .join("runtime")
                .join("llama.cpp")
        })
}

fn pattern_exists(dir: &Path, pattern: &str) -> bool {
    let (prefix, suffix) = match pattern.split_once('*') {
        Some(parts) => parts,
        None => return dir.join(pattern).is_file(),
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    entries.filter_map(Result::ok).any(|entry| {
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        entry.path().is_file()
            && name.starts_with(&prefix.to_ascii_lowercase())
            && name.ends_with(&suffix.to_ascii_lowercase())
    })
}

fn directory_size(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .filter_map(Result::ok)
        .filter_map(|entry| entry.metadata().ok())
        .filter(|meta| meta.is_file())
        .map(|meta| meta.len())
        .sum()
}

fn run_version(dir: &Path) -> AppResult<String> {
    let exe = dir.join(RuntimeManager::server_file_name());
    let mut command = Command::new(&exe);
    command.arg("--version").current_dir(dir);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    let output = command.output().map_err(|err| {
        AppError::new(
            "runtime_execute_failed",
            format!("Unable to execute {}: {err}", exe.display()),
        )
    })?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let combined = format!("{stdout}\n{stderr}");
    if combined.trim().is_empty() {
        return Err(AppError::new(
            "runtime_execute_failed",
            format!(
                "{} exited with code {:?} and produced no version output.",
                RuntimeManager::server_file_name(),
                output.status.code()
            ),
        ));
    }
    Ok(combined)
}

fn parse_version_line(output: &str) -> Option<(String, String)> {
    let version_re = regex::Regex::new(r"version:\s*([^\r\n]+)").ok()?;
    let version = version_re
        .captures(output)?
        .get(1)?
        .as_str()
        .trim()
        .to_string();
    let build_re = regex::Regex::new(r"build\s+(\d+)").ok()?;
    let build = build_re
        .captures(output)
        .and_then(|caps| caps.get(1))
        .map(|m| format!("b{}", m.as_str()))
        .unwrap_or_else(|| "-".into());
    Some((version, build))
}

pub fn recommend_gpu_layers(
    model: &Model,
    system: &SystemInfo,
    runtime_type: RuntimeType,
    context_size: u32,
    kv_cache_type: KvCacheType,
    kv_cache_offload: bool,
    batch_size: u32,
    flash_attention: FlashAttention,
) -> GpuLayerRecommendation {
    let note = |code: &str| GpuLayerNote {
        code: code.into(),
        value: None,
    };
    // The Vulkan memory figures are aligned with the OS counters during hardware
    // detection, so prefer them when this deployment runs on Vulkan.
    let vulkan_budget = if runtime_type == RuntimeType::Vulkan {
        system.vulkan.as_ref().and_then(|vulkan| {
            vulkan.device_memory_total.map(|total| {
                let free = vulkan.device_memory_free.unwrap_or(total);
                (total, total.saturating_sub(free))
            })
        })
    } else {
        None
    };
    let gpu = system
        .gpus
        .iter()
        .filter(|gpu| gpu.vram_total.unwrap_or(0) > 0)
        .max_by_key(|gpu| gpu.vram_total.unwrap_or(0));
    let (total, used, unified_memory) = if let Some((total, used)) = vulkan_budget {
        (total, used, false)
    } else if let Some(gpu) = gpu {
        (
            gpu.vram_total.unwrap_or(0),
            gpu.vram_used.unwrap_or(0),
            gpu.vendor.eq_ignore_ascii_case("Apple"),
        )
    } else {
        return GpuLayerRecommendation {
            recommended_layers: 0,
            total_layers: None,
            model_size_bytes: model.size,
            vram_total_bytes: None,
            vram_budget_bytes: 0,
            estimated_kv_cache_bytes: 0,
            per_layer_bytes: None,
            moe: false,
            expert_bytes: 0,
            dense_bytes: model.size,
            cpu_moe_layers: None,
            estimated: false,
            notes: vec![note("no_gpu")],
        };
    };
    // Apple Silicon shares RAM between the CPU and GPU; leave more headroom than
    // on a dedicated GPU so macOS does not start swapping immediately. Dedicated
    // GPUs use the free VRAM reported by the driver; the runtime buffer below is
    // the service's own overhead, not a second desktop reserve.
    let budget = if unified_memory {
        total.saturating_mul(2) / 3
    } else {
        total.saturating_sub(used)
    };

    let gguf = parse_gguf(Path::new(&model.path)).ok();
    let block_count = gguf.as_ref().and_then(|info| info.block_count);
    let Some(block_count) = block_count.filter(|count| *count > 0) else {
        return GpuLayerRecommendation {
            recommended_layers: -1,
            total_layers: None,
            model_size_bytes: model.size,
            vram_total_bytes: Some(total),
            vram_budget_bytes: budget,
            estimated_kv_cache_bytes: 0,
            per_layer_bytes: None,
            moe: gguf
                .as_ref()
                .map(|info| info.expert_count.unwrap_or(0) > 1)
                .unwrap_or(false),
            expert_bytes: 0,
            dense_bytes: model.size,
            cpu_moe_layers: None,
            estimated: false,
            notes: vec![note("no_layer_count")],
        };
    };

    let heads = gguf.as_ref().and_then(|info| info.head_count);
    let kv_heads = gguf.as_ref().and_then(|info| info.head_count_kv).or(heads);
    let embedding = gguf.as_ref().and_then(|info| info.embedding_length);
    let head_dim = gguf
        .as_ref()
        .and_then(|info| info.key_length)
        .or_else(|| match (embedding, heads) {
            (Some(embedding), Some(heads)) if heads > 0 => Some(embedding / heads),
            _ => None,
        })
        .unwrap_or(128);
    let value_dim = gguf
        .as_ref()
        .and_then(|info| info.value_length)
        .unwrap_or(head_dim);
    let kv_heads = kv_heads.unwrap_or(1).max(1);
    // K and V use the selected cache type; f16 stores two bytes per element and the
    // quantized types are block-quantized (q8_0 = 34 bytes, q4_0 = 18 bytes per 32).
    let kv_bytes_x32 = (kv_heads as u64)
        .saturating_mul(head_dim as u64 + value_dim as u64)
        .saturating_mul(kv_cache_type.bytes_per_element_x32());
    let kv_per_layer_token = kv_bytes_x32 / 32;
    let kv_total = kv_per_layer_token
        .saturating_mul(context_size as u64)
        .saturating_mul(block_count as u64);
    // MoE models keep expert tensors in system memory, so only the dense part of each
    // layer competes for VRAM. Without usable MoE metadata, fall back to whole-layer math.
    let moe = gguf
        .as_ref()
        .map(|info| info.expert_count.unwrap_or(0) > 1)
        .unwrap_or(false);
    let moe_split = gguf
        .as_ref()
        .and_then(|info| moe_weight_split(info, model.size));
    let (expert_bytes, dense_bytes) = moe_split.unwrap_or((0, model.size));
    let per_layer_weights = dense_bytes / block_count as u64;
    // `-nkvo` keeps the whole KV cache in system memory, so it no longer competes for VRAM.
    let per_layer_kv = if kv_cache_offload {
        kv_per_layer_token.saturating_mul(context_size as u64)
    } else {
        0
    };
    let per_layer_cost = per_layer_weights.saturating_add(per_layer_kv);
    // Mirror the frontend estimate: graph scratch, CUDA context, logits for the
    // micro-batch, and the quadratic attention buffer when flash attention is off.
    let ubatch = (batch_size as u64).clamp(1, MAX_UBATCH);
    let attention_buffer = if flash_attention == FlashAttention::Off {
        (context_size as u64)
            .saturating_mul(ubatch)
            .saturating_mul(heads.unwrap_or(1).max(1) as u64)
            .saturating_mul(4)
    } else {
        0
    };
    let working_buffer = GPU_COMPUTE_BUFFER
        .saturating_add(GPU_CONTEXT_BYTES)
        .saturating_add(ubatch.saturating_mul(LOGITS_BYTES_PER_TOKEN))
        .saturating_add(attention_buffer);

    let recommended = if per_layer_cost == 0 || budget <= working_buffer {
        0
    } else {
        let layers = (budget - working_buffer) / per_layer_cost;
        layers.min(block_count as u64) as i32
    };

    // When the dense part of every layer fits, llama.cpp can offload all layers and keep
    // only the expert tensors that do not fit in system memory. `--n-cpu-moe N` applies to
    // the first N layers, matching the calculation below.
    let cpu_moe_layers = if moe_split.is_some() && recommended == block_count as i32 {
        let expert_per_layer = expert_bytes / block_count as u64;
        let dense_on_gpu = per_layer_weights.saturating_mul(recommended as u64);
        let kv_on_gpu = per_layer_kv.saturating_mul(recommended as u64);
        let expert_budget = budget
            .saturating_sub(working_buffer)
            .saturating_sub(dense_on_gpu)
            .saturating_sub(kv_on_gpu);
        let experts_on_gpu = if expert_per_layer == 0 {
            block_count as u64
        } else {
            (expert_budget / expert_per_layer).min(block_count as u64)
        };
        Some((block_count as u64 - experts_on_gpu) as u32)
    } else {
        None
    };

    let mut notes = Vec::new();
    if moe {
        match (moe_split.is_some(), cpu_moe_layers) {
            (false, _) => notes.push(note("moe_estimate_unknown")),
            (true, Some(0)) => notes.push(note("moe_all_on_gpu")),
            (true, Some(_)) => notes.push(GpuLayerNote {
                code: "moe_cpu_experts".into(),
                value: cpu_moe_layers.map(|layers| layers as u64),
            }),
            // Only some layers are offloaded; their experts stay on the CPU with them.
            (true, None) => notes.push(note("moe_partial_offload")),
        }
    }
    if !kv_cache_offload {
        notes.push(note("kv_cache_host"));
    }
    if unified_memory {
        notes.push(note("unified_memory"));
    } else {
        notes.push(note("estimate_basis"));
    }
    if recommended < block_count as i32 {
        notes.push(note("may_not_fit"));
    }
    if used > 0 {
        notes.push(GpuLayerNote {
            code: "vram_in_use".into(),
            value: Some(used / MIB),
        });
    }

    GpuLayerRecommendation {
        recommended_layers: recommended,
        total_layers: Some(block_count),
        model_size_bytes: model.size,
        vram_total_bytes: Some(total),
        vram_budget_bytes: budget,
        estimated_kv_cache_bytes: kv_total,
        per_layer_bytes: Some(per_layer_cost),
        moe,
        expert_bytes,
        dense_bytes,
        cpu_moe_layers,
        estimated: true,
        notes,
    }
}

/// Estimate how many bytes of a MoE model are expert tensors.
///
/// Expert weights per layer are three dense matrices (gate, up, down) of
/// `embedding × expert_feed_forward_length` for every expert. The average bytes per
/// parameter comes from `general.parameter_count` and the file size, so quantized
/// models are handled without reading the tensor directory.
fn moe_weight_split(info: &GgufInfo, model_size: u64) -> Option<(u64, u64)> {
    let experts = info.expert_count.filter(|count| *count > 1)? as u64;
    let block_count = info.block_count.filter(|count| *count > 0)? as u64;
    let embedding = info.embedding_length.filter(|value| *value > 0)? as u64;
    let feed_forward = info
        .expert_feed_forward_length
        .filter(|value| *value > 0)? as u64;
    let expert_params = block_count
        .saturating_mul(experts)
        .saturating_mul(3)
        .saturating_mul(embedding)
        .saturating_mul(feed_forward);
    if expert_params == 0 || model_size == 0 {
        return None;
    }
    // `general.parameter_count` is optional. When it is missing, derive an approximate
    // total from the architecture so the expert/dense ratio still reflects this file.
    let total_params = info
        .parameter_count
        .filter(|count| *count > expert_params)
        .unwrap_or_else(|| {
            expert_params + dense_parameter_estimate(info, block_count, embedding)
        });
    if total_params <= expert_params {
        return None;
    }
    let expert_bytes =
        ((model_size as u128 * expert_params as u128) / total_params as u128) as u64;
    if expert_bytes == 0 || expert_bytes >= model_size {
        return None;
    }
    Some((expert_bytes, model_size - expert_bytes))
}

/// Approximate the non-expert parameters of one MoE model: shared experts, attention
/// projections and biases. Embeddings are omitted, which slightly overstates the
/// expert share but never treats expert weights as GPU-resident.
fn dense_parameter_estimate(info: &GgufInfo, block_count: u64, embedding: u64) -> u64 {
    let shared_ffn = info.expert_shared_feed_forward_length.unwrap_or(0) as u64;
    let shared_params = block_count
        .saturating_mul(3)
        .saturating_mul(embedding)
        .saturating_mul(shared_ffn);
    let head_count = info.head_count.filter(|count| *count > 0).unwrap_or(1) as u64;
    let kv_heads = info
        .head_count_kv
        .filter(|count| *count > 0)
        .map(|count| count as u64)
        .unwrap_or(head_count);
    let head_dim = info
        .key_length
        .filter(|value| *value > 0)
        .map(|value| value as u64)
        .unwrap_or(embedding / head_count.max(1));
    // q and o are embedding²; k and v are embedding × (kv_heads × head_dim).
    let attention_per_layer = 2u64
        .saturating_mul(embedding)
        .saturating_mul(embedding)
        .saturating_add(
            2u64.saturating_mul(embedding)
                .saturating_mul(kv_heads)
                .saturating_mul(head_dim),
        );
    shared_params.saturating_add(block_count.saturating_mul(attention_per_layer))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manager() -> RuntimeManager {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("runtime")
            .join("llama.cpp");
        let manifest = std::fs::read_to_string(root.join("manifest.json"))
            .ok()
            .and_then(|raw| serde_json::from_str::<RuntimeManifest>(&raw).ok())
            .expect("runtime manifest must parse");
        RuntimeManager { root, manifest }
    }

    fn moe_info() -> GgufInfo {
        GgufInfo {
            version: 3,
            tensor_count: 0,
            metadata_count: 0,
            architecture: Some("qwen3moe".into()),
            name: None,
            file_type: None,
            quantization: None,
            parameter_count: Some(30_000_000_000),
            block_count: Some(48),
            context_length: None,
            embedding_length: Some(2048),
            head_count: None,
            head_count_kv: None,
            key_length: None,
            value_length: None,
            expert_count: Some(128),
            expert_used_count: Some(8),
            expert_feed_forward_length: Some(768),
            expert_shared_feed_forward_length: None,
            supports_reasoning: false,
            warnings: Vec::new(),
        }
    }

    #[test]
    fn splits_moe_weights_from_metadata() {
        let (expert, dense) = moe_weight_split(&moe_info(), 18_000_000_000).unwrap();
        assert!(expert > dense);
        assert_eq!(expert + dense, 18_000_000_000);
    }

    #[test]
    fn splits_moe_weights_without_parameter_count() {
        let mut info = moe_info();
        info.parameter_count = None;
        // 35 GB of Q4_K_M weights for roughly 34 B parameters.
        let (expert, dense) = moe_weight_split(&info, 35_184_587_040).unwrap();
        assert!(expert > dense);
        assert_eq!(expert + dense, 35_184_587_040);
    }

    #[test]
    fn moe_split_requires_feed_forward_length() {
        let mut info = moe_info();
        info.expert_feed_forward_length = None;
        assert!(moe_weight_split(&info, 18_000_000_000).is_none());
    }

    #[test]
    fn parses_vulkan_device_listing() {
        let sample = "Available devices:\n  Vulkan0: NVIDIA GeForce RTX 4060 (7956 MiB, 7188 MiB free)\n  Vulkan1: AMD Radeon(TM) Graphics (512 MiB, 500 MiB free)\n";
        let devices = parse_vulkan_devices(sample);
        assert_eq!(devices.len(), 2);
        assert_eq!(devices[0].index, 0);
        assert_eq!(devices[0].name, "NVIDIA GeForce RTX 4060");
        assert_eq!(devices[0].memory_total, Some(7956 * 1024 * 1024));
        assert_eq!(devices[0].memory_free, Some(7188 * 1024 * 1024));
        assert_eq!(devices[1].index, 1);
        assert_eq!(devices[1].name, "AMD Radeon(TM) Graphics");
    }

    #[test]
    fn ignores_device_lines_without_vulkan_prefix() {
        let sample = "Available devices:\n  Vulkan0: Intel(R) Arc(TM) A770 Graphics (16384 MiB, 16000 MiB free)\n  CPU: 32 threads\n";
        let devices = parse_vulkan_devices(sample);
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].index, 0);
    }

    #[cfg(windows)]
    #[test]
    fn manifest_declares_vulkan_patterns() {
        let required = manager().required_files();
        assert!(required
            .vulkan_patterns
            .iter()
            .any(|pattern| pattern.contains("ggml-vulkan")));
    }

    #[cfg(windows)]
    #[test]
    fn bundled_vulkan_runtime_reports_devices() {
        let manager = manager();
        if !manager
            .build_dir(RuntimeType::Vulkan)
            .join("llama-server.exe")
            .is_file()
        {
            // The runtime is not committed to source control; `pnpm runtime:fetch`
            // installs it before packaging.
            return;
        }
        let info = manager.vulkan_info();
        if !info.loader_available || info.devices.is_empty() {
            // Machines without a Vulkan-capable driver still compile and run the app;
            // they simply fall back to the CPU runtime.
            return;
        }
        assert!(info.available);
        assert!(info.selected_device_index.is_some());
        assert!(info.device_name.is_some());
        assert!(info.error.is_none());
    }

    #[test]
    fn manifest_declares_macos_required_files() {
        let manager = manager();
        let macos = manager
            .manifest
            .macos
            .as_ref()
            .expect("manifest must include macOS metadata");
        let required = macos
            .required_files
            .as_ref()
            .expect("macOS runtime must declare required files");
        assert!(required.common.iter().any(|file| file == "llama-server"));
        assert!(required
            .common
            .iter()
            .any(|file| file == "libggml-metal.1.dylib"));
        assert!(required
            .metal_patterns
            .iter()
            .any(|pattern| pattern.contains("libggml-metal")));
    }

    #[test]
    fn bundled_macos_runtime_is_available() {
        let manager = manager();
        if !manager
            .build_dir(RuntimeType::Metal)
            .join("llama-server")
            .is_file()
        {
            // The runtime is not committed to source control; `pnpm runtime:fetch:macos`
            // installs it before packaging.
            return;
        }
        let metal = manager.validate(RuntimeType::Metal);
        assert!(
            metal.available,
            "Metal runtime should be available: missing files {:?}, missing dependencies {:?}, error {:?}",
            metal.missing_files, metal.missing_dependencies, metal.error
        );
        assert!(metal.version.as_deref().unwrap_or("").contains("1.1.1"));

        let cpu = manager.validate(RuntimeType::Cpu);
        assert!(
            cpu.available,
            "The same universal build must provide the CPU runtime on macOS"
        );
    }
}
