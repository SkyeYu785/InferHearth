use crate::core::deployment_manager::model_alias;
use crate::core::process_manager::connect_host;
use crate::error::{AppError, AppResult};
use crate::models::{ChatEvent, ChatRequest, DeploymentStatus};
use crate::state::AppState;
use futures_util::StreamExt;
use std::time::Instant;
use tauri::ipc::Channel;
use tauri::State;

#[tauri::command]
pub fn stop_chat(state: State<'_, AppState>, deployment_id: String) -> AppResult<bool> {
    Ok(state.chat.cancel(&deployment_id))
}

#[tauri::command]
pub async fn chat_completion(
    state: State<'_, AppState>,
    request: ChatRequest,
    on_event: Channel<ChatEvent>,
) -> AppResult<()> {
    if request.messages.is_empty() {
        return Err(AppError::new(
            "invalid_chat",
            "At least one chat message is required.",
        ));
    }
    if request
        .messages
        .iter()
        .any(|message| message.content.len() > 4 * 1024 * 1024)
    {
        return Err(AppError::new(
            "invalid_chat",
            "A chat message exceeds the 4 MiB limit.",
        ));
    }
    if !(0.0..=2.0).contains(&request.temperature) {
        return Err(AppError::new(
            "invalid_temperature",
            "Temperature must be between 0 and 2.",
        ));
    }
    if !(0.0..=1.0).contains(&request.top_p) {
        return Err(AppError::new(
            "invalid_top_p",
            "top_p must be between 0 and 1.",
        ));
    }
    if request.max_tokens == 0 || request.max_tokens > 32_768 {
        return Err(AppError::new(
            "invalid_max_tokens",
            "Max tokens must be between 1 and 32,768.",
        ));
    }

    let deployment = state
        .db
        .deployment(&request.deployment_id)?
        .ok_or_else(|| AppError::new("deployment_not_found", "Deployment not found."))?;
    if deployment.service_type != crate::models::ServiceType::Chat {
        return Err(AppError::new(
            "service_type_mismatch",
            "This deployment is not a chat service. Use the API test panel for embedding or reranking endpoints.",
        ));
    }
    let status = state.processes.status(&request.deployment_id);
    if status != DeploymentStatus::Running {
        return Err(AppError::new(
            "deployment_not_running",
            match status {
                DeploymentStatus::Starting => {
                    "The model is still loading. Wait for the health check to pass."
                }
                DeploymentStatus::Failed => {
                    "The deployment failed. Check its logs before chatting."
                }
                DeploymentStatus::Stopping => "The deployment is stopping.",
                _ => "Start the deployment before sending a message.",
            },
        ));
    }
    if state.chat.is_active(&request.deployment_id) {
        return Err(AppError::new(
            "chat_in_progress",
            "A response is already being generated for this deployment. Stop it before sending another message.",
        ));
    }

    let api_key = match state.db.deployment_api_key(&request.deployment_id)? {
        Some(blob) => Some(crate::core::security::unprotect_secret(&blob)?),
        None => None,
    };
    let alias = match state.processes.runtime(&deployment.id).model_alias {
        Some(alias) => alias,
        None => {
            let model = state.db.model(&deployment.model_id)?;
            model_alias(&deployment, model.as_ref())
        }
    };
    let url = format!(
        "http://{}:{}/v1/chat/completions",
        connect_host(&deployment.host),
        deployment.port
    );

    // llama.cpp only publishes cumulative cache counters, so this reply's own reuse
    // is the difference between two `/metrics` samples taken around the request.
    let cache_probe = match crate::core::token_usage::client() {
        Some(client) => {
            let host = connect_host(&deployment.host);
            let before =
                crate::core::token_usage::fetch(&client, &host, deployment.port, api_key.as_deref())
                    .await;
            before.map(|before| CacheProbe {
                client,
                host,
                port: deployment.port,
                api_key: api_key.clone(),
                before,
            })
        }
        None => None,
    };

    let flag = state.chat.begin(&request.deployment_id);
    let result = run_chat(
        &on_event,
        &request,
        &url,
        &alias,
        api_key.as_deref(),
        cache_probe.as_ref(),
        flag.clone(),
    )
    .await;
    state.chat.finish(&request.deployment_id, &flag);
    result
}

async fn run_chat(
    channel: &Channel<ChatEvent>,
    request: &ChatRequest,
    url: &str,
    alias: &str,
    api_key: Option<&str>,
    cache_probe: Option<&CacheProbe>,
    cancelled: std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> AppResult<()> {
    use std::sync::atomic::Ordering;

    let started_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    if channel
        .send(ChatEvent::Start {
            model: alias.to_string(),
            started_at,
        })
        .is_err()
    {
        return Ok(());
    }

    let mut payload = serde_json::json!({
        "model": alias,
        "messages": request.messages,
        "stream": true,
        "temperature": request.temperature,
        "max_tokens": request.max_tokens,
        "top_p": request.top_p,
        "stream_options": { "include_usage": true }
    });
    match request.enable_thinking {
        // Per-request, so turning reasoning off never restarts the service.
        // `reasoning_effort` is the generic switch; the template kwarg covers
        // templates that gate their thinking block on `enable_thinking`.
        Some(false) => {
            payload["reasoning_effort"] = serde_json::json!("none");
            payload["chat_template_kwargs"] = serde_json::json!({ "enable_thinking": false });
        }
        // Ask explicitly so templates that require `enable_thinking` to think are not
        // left at their own default when the toggle is on.
        Some(true) => {
            payload["chat_template_kwargs"] = serde_json::json!({ "enable_thinking": true });
        }
        None => {}
    }

    let client = reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(std::time::Duration::from_secs(10))
        .build()?;
    let mut builder = client.post(url).json(&payload);
    if let Some(key) = api_key {
        builder = builder.bearer_auth(key);
    }
    let started = Instant::now();
    let response = match builder.send().await {
        Ok(response) => response,
        Err(err) => {
            let _ = channel.send(ChatEvent::Error {
                message: format!("Unable to reach llama-server: {err}"),
            });
            return Ok(());
        }
    };
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        let detail = body.chars().take(2_000).collect::<String>();
        let _ = channel.send(ChatEvent::Error {
            message: format!(
                "llama-server returned HTTP {status}{}",
                if detail.trim().is_empty() {
                    String::new()
                } else {
                    format!(": {detail}")
                }
            ),
        });
        return Ok(());
    }

    let mut stream = response.bytes_stream();
    let mut buffer: Vec<u8> = Vec::new();
    let mut first_token_at: Option<Instant> = None;
    let mut completion_tokens: Option<u64> = None;
    let mut prompt_tokens: Option<u64> = None;
    let mut timing_tps: Option<f64> = None;
    let mut timing_predicted: Option<u64> = None;
    let mut finish_reason: Option<String> = None;

    'stream: loop {
        if cancelled.load(Ordering::SeqCst) {
            break;
        }
        let next = tokio::time::timeout(std::time::Duration::from_millis(250), stream.next()).await;
        let chunk = match next {
            Err(_) => continue,
            Ok(None) => break,
            Ok(Some(Ok(chunk))) => chunk,
            Ok(Some(Err(err))) => {
                let _ = channel.send(ChatEvent::Error {
                    message: format!("The response stream ended unexpectedly: {err}"),
                });
                return Ok(());
            }
        };
        buffer.extend_from_slice(&chunk);
        while let Some(newline) = buffer.iter().position(|byte| *byte == b'\n') {
            let line_bytes: Vec<u8> = buffer.drain(..=newline).collect();
            let line = String::from_utf8_lossy(&line_bytes);
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data == "[DONE]" {
                break 'stream;
            }
            let Ok(value) = serde_json::from_str::<serde_json::Value>(data) else {
                continue;
            };
            if let Some(error) = value.get("error") {
                let message = error
                    .get("message")
                    .and_then(|value| value.as_str())
                    .unwrap_or("llama-server returned an error while generating.");
                let _ = channel.send(ChatEvent::Error {
                    message: message.to_string(),
                });
                return Ok(());
            }
            if let Some(usage) = value.get("usage") {
                completion_tokens = usage
                    .get("completion_tokens")
                    .and_then(|value| value.as_u64())
                    .or(completion_tokens);
                prompt_tokens = usage
                    .get("prompt_tokens")
                    .and_then(|value| value.as_u64())
                    .or(prompt_tokens);
            }
            if let Some(timings) = value.get("timings") {
                timing_tps = timings
                    .get("predicted_per_second")
                    .and_then(|value| value.as_f64())
                    .or(timing_tps);
                timing_predicted = timings
                    .get("predicted_n")
                    .and_then(|value| value.as_u64())
                    .or(timing_predicted);
            }
            let Some(choice) = value
                .get("choices")
                .and_then(|choices| choices.as_array())
                .and_then(|choices| choices.first())
            else {
                continue;
            };
            // llama.cpp reports why generation ended on the last choice chunk:
            // `stop` for a natural finish, `length` when the output limit or the
            // context window cut it short.
            if let Some(reason) = choice.get("finish_reason").and_then(|value| value.as_str()) {
                if !reason.is_empty() {
                    finish_reason = Some(reason.to_string());
                }
            }
            let delta = choice.get("delta");
            let content = delta
                .and_then(|delta| delta.get("content"))
                .and_then(|value| value.as_str())
                .unwrap_or_default()
                .to_string();
            let reasoning = delta
                .and_then(|delta| {
                    delta
                        .get("reasoning_content")
                        .or_else(|| delta.get("reasoning"))
                })
                .and_then(|value| value.as_str())
                .unwrap_or_default()
                .to_string();
            if !content.is_empty() || !reasoning.is_empty() {
                if first_token_at.is_none() {
                    first_token_at = Some(Instant::now());
                }
                let event = ChatEvent::Delta {
                    content,
                    reasoning: if reasoning.is_empty() {
                        None
                    } else {
                        Some(reasoning)
                    },
                };
                if channel.send(event).is_err() {
                    return Ok(());
                }
            }
        }
    }

    let total_ms = started.elapsed().as_millis() as u64;
    if cancelled.load(Ordering::SeqCst) {
        let _ = channel.send(ChatEvent::Stopped { total_ms });
        return Ok(());
    }

    let first_token_ms = first_token_at.map(|instant| {
        instant
            .duration_since(started)
            .as_millis()
            .min(u64::MAX as u128) as u64
    });
    let completion_tokens = completion_tokens.or(timing_predicted);
    let tokens_per_second = timing_tps.or_else(|| match (completion_tokens, first_token_at) {
        (Some(tokens), Some(first)) if tokens > 0 => {
            let seconds = first.elapsed().as_secs_f64();
            if seconds > 0.05 {
                Some(tokens as f64 / seconds)
            } else {
                None
            }
        }
        _ => None,
    });

    let _ = channel.send(ChatEvent::Done {
        completion_tokens,
        prompt_tokens,
        cache_hit_ratio: match cache_probe {
            Some(probe) => probe.hit_ratio().await,
            None => None,
        },
        first_token_ms,
        tokens_per_second,
        total_ms,
        finish_reason,
    });
    Ok(())
}

/// One-request view of the cumulative KV cache counters exposed by `/metrics`.
struct CacheProbe {
    client: reqwest::Client,
    host: String,
    port: u16,
    api_key: Option<String>,
    before: crate::core::token_usage::TokenUsage,
}

impl CacheProbe {
    async fn hit_ratio(&self) -> Option<f64> {
        let after = crate::core::token_usage::fetch(
            &self.client,
            &self.host,
            self.port,
            self.api_key.as_deref(),
        )
        .await?;
        after.cache_hit_ratio_since(&self.before)
    }
}
