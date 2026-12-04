use crate::core::gguf_parser::parse_gguf;
use crate::core::paths::path_to_string;
use crate::database::now_rfc3339;
use crate::error::{AppError, AppResult};
use crate::models::{
    GpuLayerRecommendation, Model, RuntimeBuildInfo, RuntimeInfo, RuntimeType, SystemInfo,
};
use serde::Deserialize;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const MIB: u64 = 1024 * 1024;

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
                pinned_version: "b12921".into(),
                llama_cpp_version: "1.1.0-dev (build 12921)".into(),
                source: "https://github.com/ggml-org/llama.cpp/releases/tag/b12921".into(),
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
            let recommended = if cuda.available {
                RuntimeType::Cuda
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
    context_size: u32,
) -> GpuLayerRecommendation {
    let gpu = system
        .gpus
        .iter()
        .filter(|gpu| gpu.vram_total.unwrap_or(0) > 0)
        .max_by_key(|gpu| gpu.vram_total.unwrap_or(0));
    let Some(gpu) = gpu else {
        return GpuLayerRecommendation {
            recommended_layers: 0,
            total_layers: None,
            model_size_bytes: model.size,
            vram_total_bytes: None,
            vram_budget_bytes: 0,
            estimated_kv_cache_bytes: 0,
            per_layer_bytes: None,
            estimated: false,
            notes: vec!["No GPU with a detectable VRAM size was found.".into()],
        };
    };
    let total = gpu.vram_total.unwrap_or(0);
    let used = gpu.vram_used.unwrap_or(0);
    // Apple Silicon shares RAM between the CPU and GPU; leave more headroom than
    // on a dedicated GPU so macOS does not start swapping immediately.
    let unified_memory = gpu.vendor.eq_ignore_ascii_case("Apple");
    let budget = if unified_memory {
        total.saturating_mul(2) / 3
    } else {
        total.saturating_sub(used).saturating_sub(768 * MIB)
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
            estimated: false,
            notes: vec![
                "Layer count is unavailable from GGUF metadata; use Auto (-1) to let llama.cpp decide."
                    .into(),
            ],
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
    // K and V are stored as f16 by default: 2 bytes per element.
    let kv_per_layer_token = (kv_heads as u64) * (head_dim as u64 + value_dim as u64) * 2;
    let kv_total = kv_per_layer_token
        .saturating_mul(context_size as u64)
        .saturating_mul(block_count as u64);
    let per_layer_weights = model.size / block_count as u64;
    let per_layer_kv = kv_per_layer_token.saturating_mul(context_size as u64);
    let per_layer_cost = per_layer_weights.saturating_add(per_layer_kv);
    let working_buffer = 512 * MIB;

    let recommended = if per_layer_cost == 0 || budget <= working_buffer {
        0
    } else {
        let layers = (budget - working_buffer) / per_layer_cost;
        layers.min(block_count as u64) as i32
    };

    let mut notes = Vec::new();
    if unified_memory {
        notes.push(
            "Apple Silicon uses unified memory. The recommended budget is two thirds of system RAM with a 512 MiB working buffer; macOS may swap when the model is larger."
                .into(),
        );
    } else {
        notes.push(
            "Recommendation is an estimate based on weights, f16 KV cache, 768 MiB VRAM reserve and a 512 MiB working buffer."
                .into(),
        );
    }
    if recommended < block_count as i32 {
        notes.push(
            "The whole model may not fit in VRAM. Reduce context size or GPU layers if startup runs out of memory."
                .into(),
        );
    }
    if used > 0 {
        notes.push(format!(
            "{} MiB of VRAM was already in use when this estimate was made.",
            used / MIB
        ));
    }

    GpuLayerRecommendation {
        recommended_layers: recommended,
        total_layers: Some(block_count),
        model_size_bytes: model.size,
        vram_total_bytes: Some(total),
        vram_budget_bytes: budget,
        estimated_kv_cache_bytes: kv_total,
        per_layer_bytes: Some(per_layer_cost),
        estimated: true,
        notes,
    }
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
        assert!(metal.version.as_deref().unwrap_or("").contains("1.1.0"));

        let cpu = manager.validate(RuntimeType::Cpu);
        assert!(
            cpu.available,
            "The same universal build must provide the CPU runtime on macOS"
        );
    }
}
