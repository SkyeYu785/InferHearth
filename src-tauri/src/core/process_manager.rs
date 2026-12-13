use crate::core::security::unprotect_secret;
use crate::database::{now_rfc3339, Database};
use crate::error::{AppError, AppResult};
use crate::models::{
    DeploymentLog, DeploymentRuntime, DeploymentStatus, DeploymentStatusEvent, ServiceType,
};
use chrono::{DateTime, Utc};
use std::collections::{HashMap, VecDeque};
use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const MAX_MEMORY_LOG_LINES: usize = 2_000;
const STARTUP_TIMEOUT_SECS: u64 = 300;

pub struct LaunchSpec {
    pub deployment_id: String,
    pub executable: PathBuf,
    pub args: Vec<String>,
    pub working_dir: PathBuf,
    pub log_path: PathBuf,
    pub host: String,
    pub port: u16,
    pub context_size: u32,
    pub service_type: ServiceType,
    pub alias: String,
    pub api_key: Option<String>,
    pub api_key_file: Option<PathBuf>,
}

pub struct ManagedProcess {
    pub deployment_id: String,
    pub pid: u32,
    pub child: Mutex<Child>,
    pub status: Mutex<DeploymentStatus>,
    pub stop_requested: AtomicBool,
    pub exited: AtomicBool,
    pub started_at: DateTime<Utc>,
    pub last_health_at: Mutex<Option<DateTime<Utc>>>,
    pub exited_at: Mutex<Option<DateTime<Utc>>>,
    pub exit_code: Mutex<Option<i32>>,
    pub error: Mutex<Option<String>>,
    pub log_path: PathBuf,
    pub host: String,
    pub port: u16,
    pub context_size: Mutex<u64>,
    pub service_type: ServiceType,
    pub alias: String,
    pub api_key_file: Option<PathBuf>,
    /// Plaintext key, kept for authenticated local `/metrics` probes. Never serialized.
    pub api_key: Option<String>,
    pub app: AppHandle,
    pub db: Arc<Database>,
    pub log_file: Mutex<File>,
    pub log_tail: Mutex<VecDeque<DeploymentLog>>,
}

pub struct ProcessManager {
    processes: Mutex<HashMap<String, Arc<ManagedProcess>>>,
    db: Arc<Database>,
}

impl ProcessManager {
    pub fn new(db: Arc<Database>) -> Self {
        Self {
            processes: Mutex::new(HashMap::new()),
            db,
        }
    }

    pub fn launch(&self, app: &AppHandle, spec: LaunchSpec) -> AppResult<Arc<ManagedProcess>> {
        if self
            .get(&spec.deployment_id)
            .map(|process| process.is_active())
            .unwrap_or(false)
        {
            return Err(AppError::new(
                "deployment_already_active",
                "This deployment is already starting or running.",
            ));
        }

        let mut log_file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&spec.log_path)
            .map_err(|err| {
                AppError::new(
                    "deployment_log_failed",
                    format!(
                        "Unable to open deployment log {}: {err}",
                        spec.log_path.display()
                    ),
                )
            })?;
        let _ = writeln!(
            log_file,
            "\n===== InferHearth session {} =====",
            now_rfc3339()
        );
        let masked_args = mask_args(&spec.args, spec.api_key.as_deref());
        let _ = writeln!(
            log_file,
            "Command: {} {}",
            spec.executable.display(),
            masked_args.join(" ")
        );
        let _ = log_file.flush();

        let mut command = Command::new(&spec.executable);
        command
            .args(&spec.args)
            .current_dir(&spec.working_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        command.creation_flags(CREATE_NO_WINDOW);
        let mut child = command.spawn().map_err(|err| {
            if let Some(file) = &spec.api_key_file {
                let _ = std::fs::remove_file(file);
            }
            AppError::new(
                "deployment_spawn_failed",
                format!(
                    "Unable to start the bundled llama-server from {}: {err}",
                    spec.executable.display()
                ),
            )
        })?;
        let pid = child.id();
        if let Err(err) = crate::core::process_guard::attach(pid) {
            let _ = writeln!(
                log_file,
                "Warning: {err} The service is still stopped on a normal app exit, but it may survive an app crash."
            );
            let _ = log_file.flush();
        }
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let process = Arc::new(ManagedProcess {
            deployment_id: spec.deployment_id.clone(),
            pid,
            child: Mutex::new(child),
            status: Mutex::new(DeploymentStatus::Starting),
            stop_requested: AtomicBool::new(false),
            exited: AtomicBool::new(false),
            started_at: Utc::now(),
            last_health_at: Mutex::new(None),
            exited_at: Mutex::new(None),
            exit_code: Mutex::new(None),
            error: Mutex::new(None),
            log_path: spec.log_path,
            host: spec.host.clone(),
            port: spec.port,
            context_size: Mutex::new(spec.context_size as u64),
            service_type: spec.service_type,
            alias: spec.alias.clone(),
            api_key_file: spec.api_key_file.clone(),
            api_key: spec.api_key.clone(),
            app: app.clone(),
            db: self.db.clone(),
            log_file: Mutex::new(log_file),
            log_tail: Mutex::new(VecDeque::new()),
        });

        {
            let mut guard = self.processes.lock().unwrap();
            guard.insert(spec.deployment_id.clone(), process.clone());
        }
        self.db.set_deployment_pid(&spec.deployment_id, Some(pid))?;

        if let Some(stdout) = stdout {
            spawn_log_reader(process.clone(), "stdout", stdout, spec.api_key.clone());
        }
        if let Some(stderr) = stderr {
            spawn_log_reader(process.clone(), "stderr", stderr, spec.api_key.clone());
        }

        process.publish_status();
        process.write_log(
            "stdout",
            &format!("Started llama-server with PID {pid}. Waiting for health check…"),
        );
        spawn_exit_monitor(process.clone());
        spawn_health_monitor(process.clone());
        Ok(process)
    }

    pub fn get(&self, deployment_id: &str) -> Option<Arc<ManagedProcess>> {
        self.processes.lock().unwrap().get(deployment_id).cloned()
    }

    pub fn runtime(&self, deployment_id: &str) -> DeploymentRuntime {
        self.get(deployment_id)
            .map(|process| process.runtime_snapshot())
            .unwrap_or_else(|| DeploymentRuntime {
                status: DeploymentStatus::Stopped,
                ..Default::default()
            })
    }

    pub fn status(&self, deployment_id: &str) -> DeploymentStatus {
        self.get(deployment_id)
            .map(|process| *process.status.lock().unwrap())
            .unwrap_or(DeploymentStatus::Stopped)
    }

    pub fn active_pids(&self) -> Vec<(String, u32, DateTime<Utc>)> {
        self.processes
            .lock()
            .unwrap()
            .values()
            .filter(|process| process.is_active())
            .map(|process| {
                (
                    process.deployment_id.clone(),
                    process.pid,
                    process.started_at,
                )
            })
            .collect()
    }

    pub fn stop(&self, deployment_id: &str) -> AppResult<()> {
        let Some(process) = self.get(deployment_id) else {
            return Ok(());
        };
        if process.exited.load(Ordering::SeqCst) {
            process.set_status(DeploymentStatus::Stopped, None);
            process.publish_status();
            return Ok(());
        }
        process.stop_requested.store(true, Ordering::SeqCst);
        process.set_status(DeploymentStatus::Stopping, None);
        process.publish_status();
        process.write_log(
            "stdout",
            "Stop requested. Terminating llama-server process…",
        );
        if !terminate_process_tree(process.pid) {
            let mut child = process.child.lock().unwrap();
            let _ = child.kill();
        }
        let deadline = Instant::now() + Duration::from_secs(8);
        while Instant::now() < deadline {
            if process.exited.load(Ordering::SeqCst) {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        if !process.exited.load(Ordering::SeqCst) {
            let mut child = process.child.lock().unwrap();
            let _ = child.kill();
            let _ = child.wait();
        }
        process.set_status(DeploymentStatus::Stopped, None);
        process.publish_status();
        let _ = self.db.set_deployment_pid(deployment_id, None);
        Ok(())
    }

    pub fn shutdown_all(&self) {
        let processes: Vec<Arc<ManagedProcess>> =
            self.processes.lock().unwrap().values().cloned().collect();
        for process in &processes {
            process.stop_requested.store(true, Ordering::SeqCst);
            process.set_status(DeploymentStatus::Stopping, None);
            if !terminate_process_tree(process.pid) {
                let _ = process.child.lock().unwrap().kill();
            }
        }
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if processes
                .iter()
                .all(|process| process.exited.load(Ordering::SeqCst))
            {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        for process in &processes {
            if !process.exited.load(Ordering::SeqCst) {
                let _ = process.child.lock().unwrap().kill();
            }
            let _ = self.db.set_deployment_pid(&process.deployment_id, None);
        }
    }

    pub fn remove(&self, deployment_id: &str) {
        self.processes.lock().unwrap().remove(deployment_id);
    }

    pub fn tail_logs(&self, deployment_id: &str, limit: usize) -> AppResult<Vec<DeploymentLog>> {
        let Some(process) = self.get(deployment_id) else {
            return Ok(Vec::new());
        };
        let memory = process.log_tail.lock().unwrap();
        if !memory.is_empty() {
            let skip = memory.len().saturating_sub(limit);
            return Ok(memory.iter().skip(skip).cloned().collect());
        }
        drop(memory);
        read_tail_from_file(&process.log_path, deployment_id, limit)
    }
    pub fn clear_logs(&self, deployment_id: &str) -> AppResult<()> {
        let Some(process) = self.get(deployment_id) else {
            return Ok(());
        };
        process.log_tail.lock().unwrap().clear();
        let mut file = process.log_file.lock().unwrap();
        file.set_len(0)?;
        file.seek(SeekFrom::Start(0))?;
        let _ = writeln!(file, "===== Log cleared {} =====", now_rfc3339());
        let _ = file.flush();
        Ok(())
    }
}

impl ManagedProcess {
    pub fn is_active(&self) -> bool {
        let status = *self.status.lock().unwrap();
        status.is_active() && !self.exited.load(Ordering::SeqCst)
    }

    pub fn uptime_seconds(&self) -> u64 {
        // Freeze the clock once the process is gone; otherwise a stopped deployment would keep
        // reporting a growing runtime. `exited_at` comes from the exit monitor, and
        // `last_health_at` only covers an exit we never observed.
        let exited = self.exited.load(Ordering::SeqCst);
        let end = if let Some(exited_at) = *self.exited_at.lock().unwrap() {
            exited_at
        } else if exited {
            self.last_health_at
                .lock()
                .unwrap()
                .unwrap_or_else(Utc::now)
        } else {
            Utc::now()
        };
        end.signed_duration_since(self.started_at)
            .num_seconds()
            .max(0) as u64
    }

    pub fn runtime_snapshot(&self) -> DeploymentRuntime {
        let status = *self.status.lock().unwrap();
        let exit_code = *self.exit_code.lock().unwrap();
        let error = self.error.lock().unwrap().clone();
        let last_health_at = self
            .last_health_at
            .lock()
            .unwrap()
            .map(|value| value.to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
        DeploymentRuntime {
            status,
            pid: if self.exited.load(Ordering::SeqCst) {
                None
            } else {
                Some(self.pid)
            },
            started_at: Some(
                self.started_at
                    .to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
            ),
            last_health_at,
            exit_code,
            error,
            api_base_url: Some(api_base_url(&self.host, self.port)),
            model_alias: Some(self.alias.clone()),
            uptime_seconds: Some(self.uptime_seconds()),
            server_context_size: Some(*self.context_size.lock().unwrap()),
        }
    }

    pub fn set_status(&self, status: DeploymentStatus, error: Option<String>) {
        *self.status.lock().unwrap() = status;
        if let Some(error) = error {
            *self.error.lock().unwrap() = Some(error);
        }
    }

    pub fn publish_status(&self) {
        let event = DeploymentStatusEvent {
            deployment_id: self.deployment_id.clone(),
            runtime: self.runtime_snapshot(),
        };
        let _ = self.app.emit("deployment-status-changed", event);
    }

    pub fn write_log(&self, stream: &str, line: &str) {
        let timestamp = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let entry = DeploymentLog {
            deployment_id: self.deployment_id.clone(),
            timestamp: timestamp.clone(),
            stream: stream.to_string(),
            line: line.to_string(),
        };
        {
            let mut file = self.log_file.lock().unwrap();
            let _ = writeln!(file, "[{timestamp}] [{stream}] {line}");
            let _ = file.flush();
        }
        {
            let mut tail = self.log_tail.lock().unwrap();
            tail.push_back(entry.clone());
            while tail.len() > MAX_MEMORY_LOG_LINES {
                tail.pop_front();
            }
        }
        let _ = self.app.emit("deployment-log", entry);
    }

    pub fn sync_pid_cleared(&self) {
        let _ = self.db.set_deployment_pid(&self.deployment_id, None);
    }
}

/// Terminate a service together with anything it spawned. `Child::kill` only signals the direct
/// child; `taskkill /T` also covers helper processes and works even when our handle is stale.
fn terminate_process_tree(pid: u32) -> bool {
    #[cfg(windows)]
    {
        let mut command = Command::new("taskkill");
        command
            .args(["/PID", &pid.to_string(), "/F", "/T"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        command
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        Command::new("/bin/kill")
            .args(["-TERM", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }
}

fn spawn_log_reader<R: Read + Send + 'static>(
    process: Arc<ManagedProcess>,
    stream: &'static str,
    reader: R,
    api_key: Option<String>,
) {
    thread::spawn(move || {
        let reader = BufReader::new(reader);
        for line in reader.lines() {
            let Ok(mut line) = line else { break };
            if line.len() > 16_000 {
                line.truncate(16_000);
                line.push('…');
            }
            if let Some(key) = api_key.as_deref() {
                if !key.is_empty() {
                    line = line.replace(key, "***");
                }
            }
            process.write_log(stream, &line);
        }
    });
}

fn spawn_exit_monitor(process: Arc<ManagedProcess>) {
    thread::spawn(move || {
        let exit = loop {
            {
                let mut child = process.child.lock().unwrap();
                match child.try_wait() {
                    Ok(Some(status)) => break status.code(),
                    Ok(None) => {}
                    Err(_) => break None,
                }
            }
            thread::sleep(Duration::from_millis(250));
        };
        process.exited.store(true, Ordering::SeqCst);
        *process.exited_at.lock().unwrap() = Some(Utc::now());
        if let Some(file) = &process.api_key_file {
            let _ = std::fs::remove_file(file);
        }
        *process.exit_code.lock().unwrap() = exit;
        let was_stopping = process.stop_requested.load(Ordering::SeqCst);
        let previous = *process.status.lock().unwrap();
        let (status, error) = if was_stopping {
            (DeploymentStatus::Stopped, None)
        } else if previous == DeploymentStatus::Failed {
            // A health/API probe already produced the detailed failure reason.
            (DeploymentStatus::Failed, None)
        } else if previous == DeploymentStatus::Starting || previous == DeploymentStatus::Running {
            (
                DeploymentStatus::Failed,
                Some(format!(
                    "llama-server exited unexpectedly{}.",
                    exit.map(|code| format!(" with code {code}"))
                        .unwrap_or_default()
                )),
            )
        } else {
            (DeploymentStatus::Stopped, None)
        };
        if let Some(error) = error.clone() {
            process.write_log("stderr", &error);
        }
        process.set_status(status, error);
        process.sync_pid_cleared();
        process.publish_status();
    });
}

fn spawn_health_monitor(process: Arc<ManagedProcess>) {
    tauri::async_runtime::spawn(async move {
        let client = match reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(4))
            .build()
        {
            Ok(client) => client,
            Err(err) => {
                process.write_log("stderr", &format!("Health client error: {err}"));
                return;
            }
        };
        let host = connect_host(&process.host);
        let health_url = format!("http://{host}:{}/health", process.port);
        let props_url = format!("http://{host}:{}/props", process.port);
        let api_key = match process_api_key(&process) {
            Ok(value) => value,
            Err(err) => {
                process.write_log("stderr", &format!("API key error: {err}"));
                None
            }
        };
        let started = Instant::now();
        let mut failures = 0u32;
        let mut was_running = false;

        loop {
            if process.exited.load(Ordering::SeqCst)
                || process.stop_requested.load(Ordering::SeqCst)
            {
                break;
            }
            let status = *process.status.lock().unwrap();
            if !matches!(
                status,
                DeploymentStatus::Starting | DeploymentStatus::Running
            ) {
                break;
            }
            let request = client.get(&health_url);
            let request = if let Some(key) = api_key.as_deref() {
                request.bearer_auth(key)
            } else {
                request
            };
            match request.send().await {
                Ok(response) if response.status().is_success() => {
                    failures = 0;
                    *process.last_health_at.lock().unwrap() = Some(Utc::now());
                    if let Ok(body) = response.json::<serde_json::Value>().await {
                        if body
                            .get("status")
                            .and_then(|value| value.as_str())
                            .map(|value| value != "ok")
                            .unwrap_or(false)
                        {
                            break;
                        }
                    }
                    if !was_running {
                        was_running = true;
                        if let Ok(Some(context)) =
                            fetch_context_size(&client, &props_url, api_key.as_deref()).await
                        {
                            *process.context_size.lock().unwrap() = context;
                        }
                        if let Err(error) = probe_service_api(&process, api_key.as_deref()).await {
                            process.set_status(DeploymentStatus::Failed, Some(error.clone()));
                            process
                                .write_log("stderr", &format!("Service API check failed: {error}"));
                            process.publish_status();
                            let _ = process.child.lock().unwrap().kill();
                            break;
                        }
                        if let Some(file) = &process.api_key_file {
                            let _ = std::fs::remove_file(file);
                        }
                        process.set_status(DeploymentStatus::Running, None);
                        process.write_log("stdout", "Health check passed. llama-server is ready.");
                        process.publish_status();
                    }
                }
                _ => {
                    failures += 1;
                    if process.exited.load(Ordering::SeqCst) {
                        break;
                    }
                    if status == DeploymentStatus::Starting
                        && started.elapsed() > Duration::from_secs(STARTUP_TIMEOUT_SECS)
                    {
                        let error = format!(
                            "The server did not become healthy within {} seconds.",
                            STARTUP_TIMEOUT_SECS
                        );
                        process.set_status(DeploymentStatus::Failed, Some(error.clone()));
                        process.write_log("stderr", &error);
                        process.publish_status();
                        let _ = process.child.lock().unwrap().kill();
                        break;
                    }
                    if status == DeploymentStatus::Running && failures >= 5 {
                        let error = "The server stopped responding to health checks.".to_string();
                        process.set_status(DeploymentStatus::Failed, Some(error.clone()));
                        process.write_log("stderr", &error);
                        process.publish_status();
                        let _ = process.child.lock().unwrap().kill();
                        break;
                    }
                }
            }
            let interval = if was_running { 3 } else { 1 };
            tokio::time::sleep(Duration::from_secs(interval)).await;
        }
    });
}

async fn fetch_context_size(
    client: &reqwest::Client,
    url: &str,
    api_key: Option<&str>,
) -> Result<Option<u64>, reqwest::Error> {
    let request = client.get(url);
    let request = if let Some(key) = api_key {
        request.bearer_auth(key)
    } else {
        request
    };
    let response = request.send().await?;
    if !response.status().is_success() {
        return Ok(None);
    }
    let body: serde_json::Value = response.json().await?;
    Ok(body
        .get("default_generation_settings")
        .and_then(|settings| settings.get("n_ctx"))
        .and_then(|value| value.as_u64()))
}

fn process_api_key(process: &ManagedProcess) -> AppResult<Option<String>> {
    match process.db.deployment_api_key(&process.deployment_id)? {
        Some(blob) => Ok(Some(unprotect_secret(&blob)?)),
        None => Ok(None),
    }
}

/// A healthy process is not enough: every deployment must also prove it can actually run
/// a request before we report Running. Embedding/rerank deployments exercise their
/// endpoint, which catches reranker models used as embedding models, incompatible pooling
/// modes and API-key mistakes. Chat deployments run a one-token completion because
/// llama.cpp keeps serving after a failed warmup compute: the model loads, `/health`
/// reports OK, and only the first real request exposes the broken backend (for example a
/// Metal device that ran out of memory and stays in an error state).
async fn probe_service_api(process: &ManagedProcess, api_key: Option<&str>) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|err| format!("Unable to create API probe client: {err}"))?;
    let base = format!("http://{}:{}", connect_host(&process.host), process.port);
    let payload = match process.service_type {
        ServiceType::Chat => serde_json::json!({
            "prompt": "InferHearth chat health probe",
            "n_predict": 1,
            "temperature": 0.0,
            "stream": false,
            "cache_prompt": false,
        }),
        ServiceType::Embedding => serde_json::json!({
            "model": process.alias,
            "input": "InferHearth embedding health probe",
        }),
        ServiceType::Rerank => serde_json::json!({
            "query": "InferHearth rerank health probe",
            "documents": ["InferHearth rerank probe document."],
        }),
    };
    let paths: &[&str] = match process.service_type {
        ServiceType::Chat => &["/completion"],
        ServiceType::Embedding => &["/v1/embeddings"],
        ServiceType::Rerank => &["/rerank", "/v1/rerank"],
    };
    let mut last_error = None;
    for path in paths {
        let mut request = client.post(format!("{base}{path}")).json(&payload);
        if let Some(key) = api_key {
            request = request.bearer_auth(key);
        }
        let response = match request.send().await {
            Ok(response) => response,
            Err(err) => {
                last_error = Some(format!("{path}: {err}"));
                continue;
            }
        };
        let status = response.status();
        let body = response.json::<serde_json::Value>().await.ok();
        if status.is_success() {
            return Ok(());
        }
        let message = body
            .as_ref()
            .and_then(|body| {
                body.get("error").and_then(|error| {
                    error
                        .get("message")
                        .and_then(|value| value.as_str())
                        .or_else(|| error.as_str())
                })
            })
            .unwrap_or("llama-server returned an error.")
            .to_string();
        if status.as_u16() == 404 {
            last_error = Some(format!("{path}: HTTP 404"));
            continue;
        }
        let mut hint = String::new();
        if message.to_ascii_lowercase().contains("pooling type") {
            let separator =
                if message.ends_with('.') || message.ends_with('!') || message.ends_with('?') {
                    " "
                } else {
                    ". "
                };
            hint = format!(
                "{separator}Use a dedicated embedding GGUF model, or set this deployment's service type to Rerank for reranker models."
            );
        }
        return Err(format!(
            "{} endpoint check failed (HTTP {status}): {message}{hint}",
            process.service_type
        ));
    }
    Err(format!(
        "{} endpoint check failed: {}",
        process.service_type,
        last_error.unwrap_or_else(|| "no endpoint responded".into())
    ))
}

pub fn connect_host(host: &str) -> String {
    let first = host.split(',').next().unwrap_or(host).trim();
    match first {
        "0.0.0.0" => "127.0.0.1".into(),
        "::" | "[::]" => "[::1]".into(),
        value => value.to_string(),
    }
}

pub fn api_base_url(host: &str, port: u16) -> String {
    let host = connect_host(host);
    if host.contains(':') && !host.starts_with('[') {
        format!("http://[{host}]:{port}")
    } else {
        format!("http://{host}:{port}")
    }
}

fn mask_args(args: &[String], api_key: Option<&str>) -> Vec<String> {
    let mut masked = args.to_vec();
    if let Some(key) = api_key {
        if !key.is_empty() {
            for arg in &mut masked {
                if arg == key {
                    *arg = "***".into();
                }
            }
        }
    }
    masked
}

fn read_tail_from_file(
    path: &Path,
    deployment_id: &str,
    limit: usize,
) -> AppResult<Vec<DeploymentLog>> {
    let mut file = File::open(path)?;
    let length = file.metadata()?.len();
    let start = length.saturating_sub(4 * 1024 * 1024);
    file.seek(SeekFrom::Start(start))?;
    let mut content = String::new();
    file.read_to_string(&mut content)?;
    let lines: Vec<&str> = content.lines().collect();
    let skip = lines.len().saturating_sub(limit);
    Ok(lines
        .into_iter()
        .skip(skip)
        .map(|line| parse_log_line(deployment_id, line))
        .collect())
}

fn parse_log_line(deployment_id: &str, line: &str) -> DeploymentLog {
    let mut timestamp = String::new();
    let mut stream = "stdout".to_string();
    let mut message = line.to_string();
    if let Some(rest) = line.strip_prefix('[') {
        if let Some((stamp, rest)) = rest.split_once("] [") {
            if let Some((stream_name, message_body)) = rest.split_once("] ") {
                timestamp = stamp.to_string();
                stream = stream_name.to_string();
                message = message_body.to_string();
            }
        }
    }
    DeploymentLog {
        deployment_id: deployment_id.to_string(),
        timestamp,
        stream,
        line: message,
    }
}

pub fn read_log_file(
    log_path: &Path,
    deployment_id: &str,
    limit: usize,
) -> AppResult<Vec<DeploymentLog>> {
    read_tail_from_file(log_path, deployment_id, limit)
}

pub fn log_path_for(log_dir: &Path, deployment_id: &str) -> PathBuf {
    log_dir.join(format!(
        "{}.log",
        crate::core::paths::sanitize_component(deployment_id)
    ))
}
