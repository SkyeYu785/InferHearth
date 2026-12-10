use crate::error::{AppError, AppResult};
use crate::models::{
    AppSettings, Deployment, DeploymentInput, FlashAttention, IgnoredModel, KvCacheType, Model,
    ModelStatus, RuntimeType, ServiceType,
};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;

pub struct Database {
    conn: Mutex<Connection>,
}

pub fn now_rfc3339() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

impl Database {
    pub fn open(path: &Path) -> AppResult<Self> {
        let conn = Connection::open(path).map_err(|err| {
            AppError::new(
                "database_open_failed",
                format!("Unable to open {}: {err}", path.display()),
            )
        })?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&self) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS models (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                path TEXT NOT NULL UNIQUE,
                format TEXT NOT NULL,
                size INTEGER NOT NULL,
                architecture TEXT,
                parameter_size TEXT,
                quantization TEXT,
                shard_count INTEGER NOT NULL DEFAULT 1,
                status TEXT NOT NULL DEFAULT 'invalid',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ignored_models (
                path TEXT PRIMARY KEY,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS deployments (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                model_id TEXT NOT NULL,
                runtime_type TEXT NOT NULL,
                runtime_version TEXT NOT NULL,
                service_type TEXT NOT NULL DEFAULT 'chat',
                host TEXT NOT NULL,
                port INTEGER NOT NULL,
                context_size INTEGER NOT NULL,
                gpu_layers INTEGER NOT NULL,
                threads INTEGER NOT NULL,
                batch_size INTEGER NOT NULL,
                flash_attention TEXT NOT NULL,
                kv_cache_type TEXT NOT NULL DEFAULT 'f16',
                kv_cache_offload INTEGER NOT NULL DEFAULT 1,
                api_key_enabled INTEGER NOT NULL DEFAULT 0,
                api_key_encrypted BLOB,
                last_pid INTEGER,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_models_path ON models(path);
            CREATE INDEX IF NOT EXISTS idx_deployments_model ON deployments(model_id);
            "#,
        )?;
        let has_service_type: bool = {
            let mut stmt = conn.prepare("PRAGMA table_info(deployments)")?;
            let mut rows = stmt.query([])?;
            let mut found = false;
            while let Some(row) = rows.next()? {
                let name: String = row.get(1)?;
                if name == "service_type" {
                    found = true;
                    break;
                }
            }
            found
        };
        if !has_service_type {
            conn.execute(
                "ALTER TABLE deployments ADD COLUMN service_type TEXT NOT NULL DEFAULT 'chat'",
                [],
            )?;
        }
        let columns: Vec<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(deployments)")?;
            let mut rows = stmt.query([])?;
            let mut names = Vec::new();
            while let Some(row) = rows.next()? {
                names.push(row.get::<_, String>(1)?);
            }
            names
        };
        if !columns.iter().any(|name| name == "kv_cache_type") {
            conn.execute(
                "ALTER TABLE deployments ADD COLUMN kv_cache_type TEXT NOT NULL DEFAULT 'f16'",
                [],
            )?;
        }
        if !columns.iter().any(|name| name == "kv_cache_offload") {
            conn.execute(
                "ALTER TABLE deployments ADD COLUMN kv_cache_offload INTEGER NOT NULL DEFAULT 1",
                [],
            )?;
        }
        Ok(())
    }

    // ---------------------------------------------------------------------
    // Settings
    // ---------------------------------------------------------------------

    pub fn ensure_default_settings(&self, models_dir: &str) -> AppResult<()> {
        let defaults = [
            ("model_directory", models_dir.to_string()),
            ("default_host", "127.0.0.1".to_string()),
            ("default_port", "8080".to_string()),
            ("default_context_size", "8192".to_string()),
            ("default_gpu_layers_policy", "auto".to_string()),
            ("stop_services_on_exit", "true".to_string()),
            ("language", "auto".to_string()),
            ("theme", "system".to_string()),
            ("close_behavior", "ask".to_string()),
        ];
        let now = now_rfc3339();
        let conn = self.conn.lock().unwrap();
        for (key, value) in defaults {
            conn.execute(
                "INSERT INTO app_settings(key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO NOTHING",
                params![key, value, now],
            )?;
        }
        Ok(())
    }

    pub fn settings(&self, default_models_dir: &Path) -> AppResult<AppSettings> {
        let conn = self.conn.lock().unwrap();
        let get = |key: &str| -> AppResult<Option<String>> {
            Ok(conn
                .query_row(
                    "SELECT value FROM app_settings WHERE key = ?1",
                    params![key],
                    |row| row.get::<_, String>(0),
                )
                .optional()?)
        };
        Ok(AppSettings {
            model_directory: get("model_directory")?
                .unwrap_or_else(|| default_models_dir.display().to_string()),
            default_host: get("default_host")?.unwrap_or_else(|| "127.0.0.1".into()),
            default_port: get("default_port")?
                .and_then(|v| v.parse().ok())
                .unwrap_or(8080),
            default_context_size: get("default_context_size")?
                .and_then(|v| v.parse().ok())
                .unwrap_or(8192),
            default_gpu_layers_policy: get("default_gpu_layers_policy")?
                .unwrap_or_else(|| "auto".into()),
            stop_services_on_exit: get("stop_services_on_exit")?
                .map(|v| v != "false")
                .unwrap_or(true),
            language: get("language")?.unwrap_or_else(|| "auto".into()),
            theme: get("theme")?.unwrap_or_else(|| "system".into()),
            close_behavior: get("close_behavior")?.unwrap_or_else(|| "ask".into()),
        })
    }

    pub fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO app_settings(key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![key, value, now_rfc3339()],
        )?;
        Ok(())
    }

    // ---------------------------------------------------------------------
    // Models
    // ---------------------------------------------------------------------

    pub fn models(&self) -> AppResult<Vec<Model>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, path, format, size, architecture, parameter_size, quantization,
                    shard_count, status, created_at, updated_at
             FROM models ORDER BY name COLLATE NOCASE",
        )?;
        let rows = stmt.query_map([], model_from_row)?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn model(&self, id: &str) -> AppResult<Option<Model>> {
        let conn = self.conn.lock().unwrap();
        Ok(conn
            .query_row(
                "SELECT id, name, path, format, size, architecture, parameter_size, quantization,
                        shard_count, status, created_at, updated_at
                 FROM models WHERE id = ?1",
                params![id],
                model_from_row,
            )
            .optional()?)
    }

    pub fn upsert_models(&self, models: &[Model]) -> AppResult<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        for model in models {
            tx.execute(
                "INSERT INTO models(id, name, path, format, size, architecture, parameter_size,
                                    quantization, shard_count, status, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT(path) DO UPDATE SET
                    name = excluded.name,
                    format = excluded.format,
                    size = excluded.size,
                    architecture = excluded.architecture,
                    parameter_size = excluded.parameter_size,
                    quantization = excluded.quantization,
                    shard_count = excluded.shard_count,
                    status = excluded.status,
                    updated_at = excluded.updated_at",
                params![
                    model.id,
                    model.name,
                    model.path,
                    model.format,
                    model.size as i64,
                    model.architecture,
                    model.parameter_size,
                    model.quantization,
                    model.shard_count as i64,
                    model.status.as_str(),
                    model.created_at,
                    model.updated_at
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Remove stored models whose files live under `root` but were not found by the last scan.
    pub fn prune_models_under(
        &self,
        root: &Path,
        seen_paths: &HashSet<String>,
    ) -> AppResult<usize> {
        let existing = self.models()?;
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let mut removed = 0usize;
        for model in existing {
            let path = Path::new(&model.path);
            if path.starts_with(root) && !seen_paths.contains(&model.path) {
                tx.execute("DELETE FROM models WHERE id = ?1", params![model.id])?;
                removed += 1;
            }
        }
        tx.commit()?;
        Ok(removed)
    }

    pub fn delete_model_record(&self, id: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM models WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn ignore_model(&self, path: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO ignored_models(path, created_at) VALUES (?1, ?2)
             ON CONFLICT(path) DO NOTHING",
            params![path, now_rfc3339()],
        )?;
        Ok(())
    }

    pub fn ignored_models(&self) -> AppResult<Vec<IgnoredModel>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt =
            conn.prepare("SELECT path, created_at FROM ignored_models ORDER BY created_at DESC")?;
        let rows = stmt.query_map([], |row| {
            Ok(IgnoredModel {
                path: row.get(0)?,
                created_at: row.get(1)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn ignored_paths(&self) -> AppResult<HashSet<String>> {
        Ok(self
            .ignored_models()?
            .into_iter()
            .map(|model| model.path)
            .collect())
    }

    pub fn restore_ignored(&self, path: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM ignored_models WHERE path = ?1", params![path])?;
        Ok(())
    }

    // ---------------------------------------------------------------------
    // Deployments
    // ---------------------------------------------------------------------

    pub fn deployments(&self) -> AppResult<Vec<Deployment>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, model_id, runtime_type, runtime_version, service_type, host, port,
                    context_size, gpu_layers, threads, batch_size, flash_attention, api_key_enabled,
                    created_at, updated_at, kv_cache_type, kv_cache_offload
             FROM deployments ORDER BY created_at",
        )?;
        let rows = stmt.query_map([], deployment_from_row)?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn deployment(&self, id: &str) -> AppResult<Option<Deployment>> {
        let conn = self.conn.lock().unwrap();
        Ok(conn
            .query_row(
                "SELECT id, name, model_id, runtime_type, runtime_version, service_type, host, port,
                        context_size, gpu_layers, threads, batch_size, flash_attention,
                        api_key_enabled, created_at, updated_at, kv_cache_type, kv_cache_offload
                 FROM deployments WHERE id = ?1",
                params![id],
                deployment_from_row,
            )
            .optional()?)
    }

    pub fn create_deployment(
        &self,
        input: &DeploymentInput,
        runtime_version: &str,
        api_key_encrypted: Option<Vec<u8>>,
    ) -> AppResult<Deployment> {
        let now = now_rfc3339();
        let deployment = Deployment {
            id: uuid::Uuid::new_v4().to_string(),
            name: input.name.trim().to_string(),
            model_id: input.model_id.clone(),
            runtime_type: input.runtime_type,
            runtime_version: runtime_version.to_string(),
            service_type: input.service_type,
            host: input.host.clone(),
            port: input.port,
            context_size: input.context_size,
            gpu_layers: input.gpu_layers,
            threads: input.threads,
            batch_size: input.batch_size,
            flash_attention: input.flash_attention,
            kv_cache_type: input.kv_cache_type,
            kv_cache_offload: input.kv_cache_offload,
            api_key_enabled: input.api_key_enabled,
            created_at: now.clone(),
            updated_at: now,
        };
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO deployments(id, name, model_id, runtime_type, runtime_version,
                                     service_type, host, port, context_size, gpu_layers, threads,
                                     batch_size, flash_attention, kv_cache_type, kv_cache_offload,
                                     api_key_enabled, api_key_encrypted, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
                     ?18, ?19)",
            params![
                deployment.id,
                deployment.name,
                deployment.model_id,
                deployment.runtime_type.as_str(),
                deployment.runtime_version,
                deployment.service_type.as_str(),
                deployment.host,
                deployment.port,
                deployment.context_size,
                deployment.gpu_layers,
                deployment.threads,
                deployment.batch_size,
                deployment.flash_attention.as_arg(),
                deployment.kv_cache_type.as_arg(),
                deployment.kv_cache_offload as i64,
                deployment.api_key_enabled as i64,
                api_key_encrypted,
                deployment.created_at,
                deployment.updated_at
            ],
        )?;
        Ok(deployment)
    }

    pub fn update_deployment(
        &self,
        id: &str,
        input: &DeploymentInput,
        runtime_version: &str,
        api_key_encrypted: Option<Option<Vec<u8>>>,
    ) -> AppResult<Deployment> {
        let now = now_rfc3339();
        let conn = self.conn.lock().unwrap();
        match api_key_encrypted {
            Some(Some(blob)) => {
                conn.execute(
                    "UPDATE deployments SET name=?2, model_id=?3, runtime_type=?4,
                        runtime_version=?5, service_type=?6, host=?7, port=?8, context_size=?9,
                        gpu_layers=?10, threads=?11, batch_size=?12, flash_attention=?13,
                        kv_cache_type=?14, kv_cache_offload=?15,
                        api_key_enabled=?16, api_key_encrypted=?17, updated_at=?18 WHERE id=?1",
                    params![
                        id,
                        input.name.trim(),
                        input.model_id,
                        input.runtime_type.as_str(),
                        runtime_version,
                        input.service_type.as_str(),
                        input.host,
                        input.port,
                        input.context_size,
                        input.gpu_layers,
                        input.threads,
                        input.batch_size,
                        input.flash_attention.as_arg(),
                        input.kv_cache_type.as_arg(),
                        input.kv_cache_offload as i64,
                        input.api_key_enabled as i64,
                        blob,
                        now
                    ],
                )?;
            }
            Some(None) => {
                conn.execute(
                    "UPDATE deployments SET name=?2, model_id=?3, runtime_type=?4,
                        runtime_version=?5, service_type=?6, host=?7, port=?8, context_size=?9,
                        gpu_layers=?10, threads=?11, batch_size=?12, flash_attention=?13,
                        kv_cache_type=?14, kv_cache_offload=?15,
                        api_key_enabled=?16, api_key_encrypted=NULL, updated_at=?17 WHERE id=?1",
                    params![
                        id,
                        input.name.trim(),
                        input.model_id,
                        input.runtime_type.as_str(),
                        runtime_version,
                        input.service_type.as_str(),
                        input.host,
                        input.port,
                        input.context_size,
                        input.gpu_layers,
                        input.threads,
                        input.batch_size,
                        input.flash_attention.as_arg(),
                        input.kv_cache_type.as_arg(),
                        input.kv_cache_offload as i64,
                        input.api_key_enabled as i64,
                        now
                    ],
                )?;
            }
            None => {
                conn.execute(
                    "UPDATE deployments SET name=?2, model_id=?3, runtime_type=?4,
                        runtime_version=?5, service_type=?6, host=?7, port=?8, context_size=?9,
                        gpu_layers=?10, threads=?11, batch_size=?12, flash_attention=?13,
                        kv_cache_type=?14, kv_cache_offload=?15,
                        api_key_enabled=?16, updated_at=?17 WHERE id=?1",
                    params![
                        id,
                        input.name.trim(),
                        input.model_id,
                        input.runtime_type.as_str(),
                        runtime_version,
                        input.service_type.as_str(),
                        input.host,
                        input.port,
                        input.context_size,
                        input.gpu_layers,
                        input.threads,
                        input.batch_size,
                        input.flash_attention.as_arg(),
                        input.kv_cache_type.as_arg(),
                        input.kv_cache_offload as i64,
                        input.api_key_enabled as i64,
                        now
                    ],
                )?;
            }
        }
        drop(conn);
        self.deployment(id)?
            .ok_or_else(|| AppError::new("deployment_not_found", "Deployment not found."))
    }

    pub fn delete_deployment(&self, id: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM deployments WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn set_deployment_pid(&self, id: &str, pid: Option<u32>) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE deployments SET last_pid = ?2 WHERE id = ?1",
            params![id, pid.map(|p| p as i64)],
        )?;
        Ok(())
    }

    pub fn last_pids(&self) -> AppResult<Vec<(String, u32)>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt =
            conn.prepare("SELECT id, last_pid FROM deployments WHERE last_pid IS NOT NULL")?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? as u32))
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn deployment_api_key(&self, id: &str) -> AppResult<Option<Vec<u8>>> {
        let conn = self.conn.lock().unwrap();
        Ok(conn
            .query_row(
                "SELECT api_key_encrypted FROM deployments WHERE id = ?1",
                params![id],
                |row| row.get::<_, Option<Vec<u8>>>(0),
            )
            .optional()?
            .flatten())
    }

    pub fn deployment_api_key_set(&self, id: &str) -> AppResult<bool> {
        Ok(self.deployment_api_key(id)?.is_some())
    }
}

fn model_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Model> {
    Ok(Model {
        id: row.get(0)?,
        name: row.get(1)?,
        path: row.get(2)?,
        format: row.get(3)?,
        size: row.get::<_, i64>(4)? as u64,
        architecture: row.get(5)?,
        parameter_size: row.get(6)?,
        quantization: row.get(7)?,
        shard_count: row.get::<_, i64>(8)? as u32,
        status: ModelStatus::parse(&row.get::<_, String>(9)?),
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
    })
}

fn deployment_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Deployment> {
    let runtime_type = RuntimeType::parse(&row.get::<_, String>(3)?).unwrap_or(RuntimeType::Cpu);
    let service_type = ServiceType::parse(&row.get::<_, String>(5)?);
    let flash_attention = match row.get::<_, String>(12)?.as_str() {
        "on" => FlashAttention::On,
        "off" => FlashAttention::Off,
        _ => FlashAttention::Auto,
    };
    Ok(Deployment {
        id: row.get(0)?,
        name: row.get(1)?,
        model_id: row.get(2)?,
        runtime_type,
        runtime_version: row.get(4)?,
        service_type,
        host: row.get(6)?,
        port: row.get::<_, i64>(7)? as u16,
        context_size: row.get::<_, i64>(8)? as u32,
        gpu_layers: row.get::<_, i64>(9)? as i32,
        threads: row.get::<_, i64>(10)? as i32,
        batch_size: row.get::<_, i64>(11)? as u32,
        flash_attention,
        kv_cache_type: KvCacheType::parse(&row.get::<_, String>(16)?),
        kv_cache_offload: row.get::<_, i64>(17)? != 0,
        api_key_enabled: row.get::<_, i64>(13)? != 0,
        created_at: row.get(14)?,
        updated_at: row.get(15)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_legacy_deployments_without_service_type() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("legacy.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                r#"
                CREATE TABLE deployments (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    model_id TEXT NOT NULL,
                    runtime_type TEXT NOT NULL,
                    runtime_version TEXT NOT NULL,
                    host TEXT NOT NULL,
                    port INTEGER NOT NULL,
                    context_size INTEGER NOT NULL,
                    gpu_layers INTEGER NOT NULL,
                    threads INTEGER NOT NULL,
                    batch_size INTEGER NOT NULL,
                    flash_attention TEXT NOT NULL,
                    api_key_enabled INTEGER NOT NULL DEFAULT 0,
                    api_key_encrypted BLOB,
                    last_pid INTEGER,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                INSERT INTO deployments VALUES (
                    'legacy-id','Legacy','model-id','cpu','b13098','127.0.0.1',8080,
                    8192,0,0,512,'auto',0,NULL,NULL,
                    '2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z'
                );
                "#,
            )
            .unwrap();
        }
        let db = Database::open(&path).unwrap();
        let deployments = db.deployments().unwrap();
        assert_eq!(deployments.len(), 1);
        assert_eq!(deployments[0].service_type, ServiceType::Chat);
        assert_eq!(deployments[0].kv_cache_type, KvCacheType::F16);
        assert!(deployments[0].kv_cache_offload);
    }
}
