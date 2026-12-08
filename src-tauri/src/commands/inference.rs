use crate::core::deployment_manager::model_alias;
use crate::core::process_manager::connect_host;
use crate::core::security::unprotect_secret;
use crate::error::{AppError, AppResult};
use crate::models::{
    Deployment, DeploymentStatus, EmbeddingItem, EmbeddingResult, RerankItem, RerankResult,
    ServiceType,
};
use crate::state::AppState;
use std::time::Instant;
use tauri::State;

fn require_running_deployment(
    state: &AppState,
    deployment_id: &str,
    expected: ServiceType,
) -> AppResult<Deployment> {
    let deployment = state
        .db
        .deployment(deployment_id)?
        .ok_or_else(|| AppError::new("deployment_not_found", "Deployment not found."))?;
    if deployment.service_type != expected {
        return Err(AppError::new(
            "service_type_mismatch",
            format!(
                "This deployment is a {} service, not a {} service.",
                deployment.service_type, expected
            ),
        ));
    }
    let status = state.processes.status(deployment_id);
    if status != DeploymentStatus::Running {
        return Err(AppError::new(
            "deployment_not_running",
            match status {
                DeploymentStatus::Starting => {
                    "The model is still loading. Wait for the health check to pass."
                }
                DeploymentStatus::Failed => {
                    "The deployment failed. Check its logs before testing the API."
                }
                DeploymentStatus::Stopping => "The deployment is stopping.",
                _ => "Start the deployment before testing the API.",
            },
        ));
    }
    Ok(deployment)
}

fn client() -> AppResult<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(180))
        .build()?)
}

fn base_url(deployment: &Deployment) -> String {
    format!(
        "http://{}:{}",
        connect_host(&deployment.host),
        deployment.port
    )
}

fn api_key(state: &AppState, deployment_id: &str) -> AppResult<Option<String>> {
    match state.db.deployment_api_key(deployment_id)? {
        Some(blob) => Ok(Some(unprotect_secret(&blob)?)),
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn test_embeddings(
    state: State<'_, AppState>,
    deployment_id: String,
    input: String,
) -> AppResult<EmbeddingResult> {
    let input = input.trim().to_string();
    if input.is_empty() {
        return Err(AppError::new(
            "invalid_embedding_input",
            "Enter text to embed.",
        ));
    }
    if input.len() > 64 * 1024 {
        return Err(AppError::new(
            "invalid_embedding_input",
            "Embedding input must be 64 KiB or smaller.",
        ));
    }
    let deployment = require_running_deployment(&state, &deployment_id, ServiceType::Embedding)?;
    let alias = match state.processes.runtime(&deployment.id).model_alias {
        Some(alias) => alias,
        None => {
            let model = state.db.model(&deployment.model_id)?;
            model_alias(&deployment, model.as_ref())
        }
    };
    let key = api_key(&state, &deployment_id)?;
    let url = format!("{}/v1/embeddings", base_url(&deployment));
    let payload = serde_json::json!({
        "model": alias,
        "input": input,
    });
    let started = Instant::now();
    let mut request = client()?.post(&url).json(&payload);
    if let Some(key) = key.as_deref() {
        request = request.bearer_auth(key);
    }
    let response = request.send().await.map_err(|err| {
        AppError::new(
            "embedding_request_failed",
            format!("Unable to reach llama-server: {err}"),
        )
    })?;
    let status = response.status();
    let body: serde_json::Value = response.json().await.map_err(|err| {
        AppError::new(
            "embedding_response_invalid",
            format!("llama-server returned an unreadable response: {err}"),
        )
    })?;
    if !status.is_success() {
        return Err(http_error("embedding_request_failed", status, &body));
    }

    let data = body
        .get("data")
        .and_then(|value| value.as_array())
        .map(|items| {
            items
                .iter()
                .enumerate()
                .filter_map(|(fallback_index, item)| {
                    let embedding: Vec<f64> = item
                        .get("embedding")
                        .and_then(|value| value.as_array())?
                        .iter()
                        .filter_map(|value| value.as_f64())
                        .collect();
                    if embedding.is_empty() {
                        return None;
                    }
                    Some(EmbeddingItem {
                        index: item
                            .get("index")
                            .and_then(|value| value.as_u64())
                            .unwrap_or(fallback_index as u64) as u32,
                        embedding,
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    if data.is_empty() {
        return Err(AppError::new(
            "embedding_response_empty",
            "llama-server returned no embedding vectors.",
        ));
    }
    let dimension = data.first().map(|item| item.embedding.len()).unwrap_or(0);
    let usage = body.get("usage");
    Ok(EmbeddingResult {
        model: body
            .get("model")
            .and_then(|value| value.as_str())
            .map(str::to_string),
        dimension,
        data,
        prompt_tokens: usage
            .and_then(|value| value.get("prompt_tokens"))
            .and_then(|value| value.as_u64()),
        total_tokens: usage
            .and_then(|value| value.get("total_tokens"))
            .and_then(|value| value.as_u64()),
        total_ms: started.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
pub async fn test_rerank(
    state: State<'_, AppState>,
    deployment_id: String,
    query: String,
    documents: Vec<String>,
    top_n: Option<usize>,
) -> AppResult<RerankResult> {
    let query = query.trim().to_string();
    if query.is_empty() {
        return Err(AppError::new("invalid_rerank_input", "Enter a query."));
    }
    let documents: Vec<String> = documents
        .into_iter()
        .map(|document| document.trim().to_string())
        .filter(|document| !document.is_empty())
        .collect();
    if documents.is_empty() {
        return Err(AppError::new(
            "invalid_rerank_input",
            "Add at least one document to rank.",
        ));
    }
    if documents.len() > 100 {
        return Err(AppError::new(
            "invalid_rerank_input",
            "Reranking supports at most 100 documents per request.",
        ));
    }
    if documents.iter().any(|document| document.len() > 16 * 1024) {
        return Err(AppError::new(
            "invalid_rerank_input",
            "Each rerank document must be 16 KiB or smaller.",
        ));
    }
    let deployment = require_running_deployment(&state, &deployment_id, ServiceType::Rerank)?;
    let key = api_key(&state, &deployment_id)?;
    let base = base_url(&deployment);
    let payload = serde_json::json!({
        "query": query,
        "documents": documents,
    });
    let started = Instant::now();
    let http = client()?;
    let mut response = None;
    for path in ["/rerank", "/v1/rerank"] {
        let mut request = http.post(format!("{base}{path}")).json(&payload);
        if let Some(key) = key.as_deref() {
            request = request.bearer_auth(key);
        }
        let candidate = request.send().await.map_err(|err| {
            AppError::new(
                "rerank_request_failed",
                format!("Unable to reach llama-server: {err}"),
            )
        })?;
        if candidate.status().as_u16() == 404 {
            response = Some((path, candidate));
            continue;
        }
        response = Some((path, candidate));
        break;
    }
    let Some((path, response)) = response else {
        return Err(AppError::new(
            "rerank_request_failed",
            "No rerank endpoint responded.",
        ));
    };
    let status = response.status();
    let body: serde_json::Value = response.json().await.map_err(|err| {
        AppError::new(
            "rerank_response_invalid",
            format!("llama-server returned an unreadable response: {err}"),
        )
    })?;
    if !status.is_success() {
        return Err(http_error("rerank_request_failed", status, &body));
    }

    let mut results: Vec<RerankItem> = if let Some(items) = body.as_array() {
        items
            .iter()
            .enumerate()
            .filter_map(|(fallback_index, item)| {
                let score = item
                    .get("score")
                    .or_else(|| item.get("relevance_score"))
                    .and_then(|value| value.as_f64())?;
                let index = item
                    .get("index")
                    .and_then(|value| value.as_u64())
                    .unwrap_or(fallback_index as u64) as u32;
                Some(RerankItem {
                    index,
                    relevance_score: score,
                    document: documents.get(index as usize).cloned(),
                })
            })
            .collect()
    } else {
        body.get("results")
            .and_then(|value| value.as_array())
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| {
                        let score = item
                            .get("relevance_score")
                            .or_else(|| item.get("score"))
                            .and_then(|value| value.as_f64())?;
                        let index = item
                            .get("index")
                            .and_then(|value| value.as_u64())
                            .unwrap_or(0) as u32;
                        Some(RerankItem {
                            index,
                            relevance_score: score,
                            document: documents.get(index as usize).cloned(),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    };
    if results.is_empty() {
        return Err(AppError::new(
            "rerank_response_empty",
            format!("llama-server returned no rerank results from {path}."),
        ));
    }
    results.sort_by(|a, b| {
        b.relevance_score
            .partial_cmp(&a.relevance_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    if let Some(top_n) = top_n {
        results.truncate(top_n.clamp(1, documents.len()));
    }
    Ok(RerankResult {
        model: body
            .get("model")
            .and_then(|value| value.as_str())
            .map(str::to_string),
        results,
        total_ms: started.elapsed().as_millis() as u64,
    })
}

fn http_error(code: &str, status: reqwest::StatusCode, body: &serde_json::Value) -> AppError {
    let message = body
        .get("error")
        .and_then(|error| {
            error
                .get("message")
                .and_then(|value| value.as_str())
                .or_else(|| error.as_str())
        })
        .unwrap_or("llama-server returned an error.")
        .to_string();
    AppError::new(code, format!("HTTP {status}: {message}"))
}
