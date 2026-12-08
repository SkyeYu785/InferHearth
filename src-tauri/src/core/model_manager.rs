use crate::core::gguf_parser::{
    format_parameter_count, infer_parameter_size_from_name, infer_quantization_from_name,
    is_gguf_file, parse_gguf,
};
use crate::database::{now_rfc3339, Database};
use crate::error::{AppError, AppResult};
use crate::models::{Model, ModelDetail, ModelShard, ModelStatus, ScanProgress};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use walkdir::WalkDir;

static SHARD_RE: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"(?i)^(?P<prefix>.+)-(?P<index>\d{5})-of-(?P<total>\d{5})\.gguf$")
        .expect("valid shard regex")
});

#[derive(Debug, Clone)]
struct ShardEntry {
    index: u32,
    total: u32,
    path: PathBuf,
}

#[derive(Debug, Clone)]
struct Candidate {
    first_path: PathBuf,
    shard_count: u32,
    complete: bool,
    size: u64,
    display_name: String,
}

pub fn scan_models(
    db: &Database,
    root: &Path,
    progress: &dyn Fn(ScanProgress),
) -> AppResult<Vec<Model>> {
    if !root.exists() {
        fs::create_dir_all(root).map_err(|err| {
            AppError::new(
                "model_dir_unavailable",
                format!("Unable to create model directory {}: {err}", root.display()),
            )
        })?;
    }
    progress(ScanProgress {
        phase: "discover".into(),
        current: 0,
        total: 0,
        message: "Looking for GGUF files…".into(),
    });

    let mut files = Vec::new();
    for entry in WalkDir::new(root)
        .follow_links(false)
        .max_depth(8)
        .into_iter()
        .filter_map(Result::ok)
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !is_gguf_file(path) {
            continue;
        }
        let file_name = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default();
        if file_name.to_ascii_lowercase().starts_with("mmproj") {
            continue;
        }
        files.push(path.to_path_buf());
    }
    files.sort_by(|a, b| {
        a.to_string_lossy()
            .to_ascii_lowercase()
            .cmp(&b.to_string_lossy().to_ascii_lowercase())
    });

    let candidates = build_candidates(&files);
    progress(ScanProgress {
        phase: "parse".into(),
        current: 0,
        total: candidates.len(),
        message: format!("Reading metadata for {} model(s)…", candidates.len()),
    });

    let existing = db.models()?;
    let existing_by_path: HashMap<String, Model> = existing
        .into_iter()
        .map(|model| (model.path.clone(), model))
        .collect();
    let ignored = db.ignored_paths()?;

    let mut models = Vec::new();
    let mut seen_paths = HashSet::new();
    let now = now_rfc3339();

    for (index, candidate) in candidates.iter().enumerate() {
        progress(ScanProgress {
            phase: "parse".into(),
            current: index + 1,
            total: candidates.len(),
            message: candidate.display_name.clone(),
        });
        let first_path_str = candidate.first_path.display().to_string();
        if ignored.contains(&first_path_str) {
            continue;
        }
        seen_paths.insert(first_path_str.clone());

        let (gguf, parse_error) = match parse_gguf(&candidate.first_path) {
            Ok(info) => (Some(info), None),
            Err(err) => (None, Some(err.to_string())),
        };

        let status = if parse_error.is_some() {
            ModelStatus::Invalid
        } else if !candidate.complete {
            ModelStatus::Incomplete
        } else {
            ModelStatus::Valid
        };

        let file_stem = candidate
            .first_path
            .file_stem()
            .and_then(|name| name.to_str())
            .unwrap_or("model");
        let name = gguf
            .as_ref()
            .and_then(|info| info.name.clone())
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| candidate.display_name.clone());
        let architecture = gguf.as_ref().and_then(|info| info.architecture.clone());
        let parameter_size = gguf
            .as_ref()
            .and_then(|info| info.parameter_count.map(format_parameter_count))
            .or_else(|| infer_parameter_size_from_name(file_stem))
            .or_else(|| infer_parameter_size_from_name(&candidate.display_name));
        let quantization = gguf
            .as_ref()
            .and_then(|info| info.quantization.clone())
            .or_else(|| infer_quantization_from_name(file_stem))
            .or_else(|| infer_quantization_from_name(&candidate.display_name));

        let existing_model = existing_by_path.get(&first_path_str);
        let model = Model {
            id: existing_model
                .map(|m| m.id.clone())
                .unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
            name,
            path: first_path_str,
            format: "GGUF".into(),
            size: candidate.size,
            architecture,
            parameter_size,
            quantization,
            shard_count: candidate.shard_count,
            status,
            created_at: existing_model
                .map(|m| m.created_at.clone())
                .unwrap_or_else(|| now.clone()),
            updated_at: now.clone(),
        };
        let _ = parse_error;
        models.push(model);
    }

    models.sort_by(|a, b| {
        a.name
            .to_ascii_lowercase()
            .cmp(&b.name.to_ascii_lowercase())
    });
    db.upsert_models(&models)?;
    db.prune_models_under(root, &seen_paths)?;

    progress(ScanProgress {
        phase: "done".into(),
        current: models.len(),
        total: models.len(),
        message: format!("{} model(s) available", models.len()),
    });
    db.models()
}

pub fn model_detail(db: &Database, model_id: &str) -> AppResult<ModelDetail> {
    let model = db
        .model(model_id)?
        .ok_or_else(|| AppError::new("model_not_found", "Model record was not found."))?;
    let first_path = PathBuf::from(&model.path);
    let file_exists = first_path.exists();
    let (gguf, parse_error) = if file_exists {
        match parse_gguf(&first_path) {
            Ok(info) => (Some(info), None),
            Err(err) => (None, Some(err.to_string())),
        }
    } else {
        (
            None,
            Some("The model file no longer exists on disk.".into()),
        )
    };

    let shards = shards_for(&first_path);
    Ok(ModelDetail {
        model,
        file_exists,
        shards,
        gguf,
        parse_error,
    })
}

pub fn shards_for(first_path: &Path) -> Vec<ModelShard> {
    let file_name = first_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    let Some(caps) = SHARD_RE.captures(file_name) else {
        let size = fs::metadata(first_path).map(|m| m.len()).unwrap_or(0);
        return vec![ModelShard {
            index: 1,
            total: 1,
            path: first_path.display().to_string(),
            file_name: file_name.to_string(),
            size,
            exists: first_path.exists(),
        }];
    };
    let index: u32 = caps["index"].parse().unwrap_or(1);
    let total: u32 = caps["total"].parse().unwrap_or(1);
    let prefix = &caps["prefix"];
    let parent = first_path.parent().unwrap_or_else(|| Path::new(""));
    let mut shards = Vec::new();
    for i in 1..=total {
        let name = format!("{prefix}-{i:05}-of-{total:05}.gguf");
        let path = parent.join(&name);
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        shards.push(ModelShard {
            index: i,
            total,
            path: path.display().to_string(),
            file_name: name,
            size,
            exists: path.exists(),
        });
    }
    let _ = index;
    shards
}

pub fn delete_model_files(db: &Database, model_id: &str) -> AppResult<Vec<String>> {
    let model = db
        .model(model_id)?
        .ok_or_else(|| AppError::new("model_not_found", "Model record was not found."))?;
    let mut deleted = Vec::new();
    let mut failures = Vec::new();
    for shard in shards_for(Path::new(&model.path)) {
        if !shard.exists {
            continue;
        }
        match fs::remove_file(&shard.path) {
            Ok(()) => deleted.push(shard.path),
            Err(err) => failures.push(format!("{}: {err}", shard.path)),
        }
    }
    if !failures.is_empty() {
        return Err(AppError::new(
            "model_delete_failed",
            "Some model files could not be deleted. They may be in use by a running deployment.",
        )
        .with_details(failures.join("\n")));
    }
    db.delete_model_record(model_id)?;
    Ok(deleted)
}

fn build_candidates(files: &[PathBuf]) -> Vec<Candidate> {
    struct Group {
        entries: BTreeMap<u32, ShardEntry>,
        duplicate: bool,
    }
    let mut shard_groups: HashMap<(PathBuf, String), Group> = HashMap::new();
    let mut single_files = Vec::new();

    for path in files {
        let file_name = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default();
        if let Some(caps) = SHARD_RE.captures(file_name) {
            let index: u32 = caps["index"].parse().unwrap_or(0);
            let total: u32 = caps["total"].parse().unwrap_or(0);
            if index == 0 || total == 0 {
                single_files.push(path.clone());
                continue;
            }
            let prefix = caps["prefix"].to_string();
            let parent = path.parent().unwrap_or_else(|| Path::new("")).to_path_buf();
            let group = shard_groups
                .entry((parent, prefix))
                .or_insert_with(|| Group {
                    entries: BTreeMap::new(),
                    duplicate: false,
                });
            if group
                .entries
                .insert(
                    index,
                    ShardEntry {
                        index,
                        total,
                        path: path.clone(),
                    },
                )
                .is_some()
            {
                group.duplicate = true;
            }
        } else {
            single_files.push(path.clone());
        }
    }

    let mut candidates = Vec::new();

    for path in single_files {
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let display_name = path
            .file_stem()
            .and_then(|name| name.to_str())
            .unwrap_or("model")
            .to_string();
        candidates.push(Candidate {
            first_path: path.clone(),
            shard_count: 1,
            complete: true,
            size,
            display_name,
        });
    }

    for ((_parent, prefix), group) in shard_groups {
        let declared_total = group
            .entries
            .get(&1)
            .map(|entry| entry.total)
            .or_else(|| group.entries.values().next().map(|entry| entry.total))
            .unwrap_or(0);
        let mut problem = None;
        if group.duplicate {
            problem = Some("Duplicate shard index detected.".to_string());
        }
        if declared_total == 0 {
            problem = Some("The shard total could not be determined.".to_string());
        }
        if group.entries.len() as u32 != declared_total {
            problem = Some(format!(
                "Expected {} shards but found {}.",
                declared_total,
                group.entries.len()
            ));
        }
        for index in 1..=declared_total {
            if !group.entries.contains_key(&index) {
                problem = Some(format!("Missing shard {index} of {declared_total}."));
                break;
            }
        }
        for entry in group.entries.values() {
            if entry.total != declared_total {
                problem = Some(format!(
                    "Shard {} declares a different total ({}) than the group ({}).",
                    entry.index, entry.total, declared_total
                ));
                break;
            }
        }
        let complete = problem.is_none();
        let first_path = group
            .entries
            .get(&1)
            .map(|entry| entry.path.clone())
            .or_else(|| {
                group
                    .entries
                    .values()
                    .next()
                    .map(|entry| entry.path.clone())
            })
            .unwrap_or_default();
        let size = group
            .entries
            .values()
            .filter_map(|entry| fs::metadata(&entry.path).ok())
            .map(|meta| meta.len())
            .sum();
        let shard_count = declared_total.max(group.entries.len() as u32);
        candidates.push(Candidate {
            first_path,
            shard_count,
            complete,
            size,
            display_name: prefix,
        });
    }

    candidates.sort_by(|a, b| {
        a.first_path
            .to_string_lossy()
            .to_ascii_lowercase()
            .cmp(&b.first_path.to_string_lossy().to_ascii_lowercase())
    });
    candidates
}

pub fn validate_deployable(model: &Model) -> AppResult<()> {
    if !Path::new(&model.path).exists() {
        return Err(AppError::new(
            "model_file_missing",
            "The model file no longer exists on disk.",
        )
        .with_details(model.path.clone()));
    }
    match model.status {
        ModelStatus::Valid => Ok(()),
        ModelStatus::Incomplete => Err(AppError::new(
            "model_incomplete",
            "This model has missing or inconsistent shard files and cannot be started.",
        )),
        ModelStatus::Invalid => Err(AppError::new(
            "model_invalid",
            "This file does not have a valid GGUF header and cannot be started.",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_file(path: &Path, bytes: &[u8]) {
        fs::write(path, bytes).unwrap();
    }

    fn gguf_header() -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(&crate::core::gguf_parser::GGUF_MAGIC.to_le_bytes());
        bytes.extend_from_slice(&3u32.to_le_bytes());
        bytes.extend_from_slice(&0u64.to_le_bytes());
        bytes.extend_from_slice(&0u64.to_le_bytes());
        bytes
    }

    #[test]
    fn groups_shards_into_one_candidate() {
        let dir = tempfile::tempdir().unwrap();
        for index in 1..=3 {
            write_file(
                &dir.path()
                    .join(format!("Qwen3-30B-{index:05}-of-00003.gguf")),
                &gguf_header(),
            );
        }
        let files: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        let candidates = build_candidates(&files);
        assert_eq!(candidates.len(), 1);
        assert!(candidates[0].complete);
        assert_eq!(candidates[0].shard_count, 3);
    }

    #[test]
    fn detects_missing_shard() {
        let dir = tempfile::tempdir().unwrap();
        for index in [1, 3] {
            write_file(
                &dir.path()
                    .join(format!("Qwen3-30B-{index:05}-of-00003.gguf")),
                &gguf_header(),
            );
        }
        let files: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        let candidates = build_candidates(&files);
        assert_eq!(candidates.len(), 1);
        assert!(!candidates[0].complete);
        assert_eq!(candidates[0].shard_count, 3);
    }

    #[test]
    fn keeps_single_model_separate() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Qwen3-8B-Q4_K_M.gguf");
        write_file(&path, &gguf_header());
        let candidates = build_candidates(&[path]);
        assert_eq!(candidates.len(), 1);
        assert!(candidates[0].complete);
    }
}
