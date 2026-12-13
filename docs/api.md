# API Reference

Every running deployment is a managed `llama-server` process that speaks an
OpenAI-compatible HTTP API on its own host and port. This document describes the surface
InferHearth exposes; the exact request/response behavior follows the bundled llama.cpp
build (b13098).

- [Base URL and model alias](#base-url-and-model-alias)
- [Authentication](#authentication)
- [Endpoints by service type](#endpoints-by-service-type)
- [Health and discovery](#health-and-discovery)
- [Chat completions](#chat-completions)
- [Embeddings](#embeddings)
- [Rerank](#rerank)
- [Streaming](#streaming)
- [Errors](#errors)
- [Client examples](#client-examples)
- [Operational notes](#operational-notes)

## Base URL and model alias

| Item | Value |
| --- | --- |
| Base URL | `http://<host>:<port>` — `http://127.0.0.1:8080` by default |
| OpenAI base URL | `http://127.0.0.1:8080/v1` |
| Model alias | `inferhearth-<slug>`, derived from the model file name |

The host and port are chosen per deployment (`127.0.0.1` and a free port by default).
Both the base URL and the alias are shown on the deployment detail screen and can be
copied from there.

The alias is derived from the model name, lowercased, with non-alphanumeric characters
collapsed into `-` and trimmed to 40 characters. For example, `Qwen2.5-7B-Instruct.gguf`
becomes `inferhearth-qwen2-5-7b-instruct`. If the model name has no usable characters the
deployment name is used, and as a last resort the first 8 characters of the deployment id.
Clients should read the alias from `GET /v1/models` instead of hardcoding it.

The `inferhearth-` prefix is also the marker InferHearth uses to identify its own
processes during orphan cleanup, so it is always present.

## Authentication

Authentication is off by default. Enable **Require API key** on the deployment to turn it
on:

- InferHearth generates a random key of the form `sk-inferhearth-<32 hex><32 hex>`.
- The key is encrypted at rest (Windows DPAPI, or AES-256-GCM with a key in the macOS
  login Keychain) and is never returned in normal deployment payloads.
- Copy it from the deployment detail screen with **Copy API key**. Changing or replacing
  the key requires stopping the service first.
- The key is handed to `llama-server` through a short-lived file, so it never appears in
  the process command line or in logs.

Send it on every request:

```http
Authorization: Bearer sk-inferhearth-...
```

A missing or wrong key returns `401 Unauthorized`. OpenAI SDKs require an `api_key` value
even when the server does not check it; any non-empty string works when authentication is
disabled.

## Endpoints by service type

A deployment is created as one of three service types. Only the endpoints of that type are
meaningful; the others return `404` or an error from llama.cpp.

| Endpoint | Chat | Embedding | Rerank | Notes |
| --- | --- | --- | --- | --- |
| `GET /health` | ✓ | ✓ | ✓ | `200` with `{"status":"ok"}` once the model is loaded |
| `GET /props` | ✓ | ✓ | ✓ | Model path, chat template, actual context size |
| `GET /v1/models` | ✓ | ✓ | ✓ | OpenAI model list containing the deployment alias |
| `GET /metrics` | ✓ | ✓ | ✓ | Prometheus text; enabled by InferHearth |
| `POST /v1/chat/completions` | ✓ | — | — | OpenAI chat, streaming or not |
| `POST /v1/completions` | ✓ | — | — | Raw completion, provided by llama.cpp |
| `POST /v1/embeddings` | — | ✓ | — | OpenAI embeddings |
| `POST /rerank` | — | — | ✓ | Cohere/Jina-style rerank |
| `POST /v1/rerank` | — | — | ✓ | Alias, used as a fallback |

InferHearth's own client code always calls `/rerank` and falls back to `/v1/rerank` when
the server answers `404`. Point third-party clients at `/rerank` for lowest latency.

## Health and discovery

```bash
curl http://127.0.0.1:8080/health
```

```json
{"status":"ok"}
```

`/health` returns `503` while the model is loading and only turns `200` when the server is
ready. InferHearth additionally runs a capability probe before showing **Running**: an
embedding or rerank deployment must answer a real request on its own endpoint.

```bash
curl http://127.0.0.1:8080/v1/models
```

```json
{
  "object": "list",
  "data": [
    {
      "id": "inferhearth-qwen2-5-7b-instruct",
      "object": "model",
      "created": 1765400000,
      "owned_by": "llama.cpp"
    }
  ]
}
```

`/props` exposes the runtime view of the model, including the context size llama.cpp
actually allocated (`default_generation_settings.n_ctx`). InferHearth reads it to display
the real context instead of the requested value.

## Chat completions

`POST /v1/chat/completions` — standard OpenAI chat format.

```bash
curl http://127.0.0.1:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <key>" \
  -d '{
    "model": "inferhearth-qwen2-5-7b-instruct",
    "messages": [
      {"role": "system", "content": "You are concise."},
      {"role": "user", "content": "What is a GGUF file?"}
    ],
    "temperature": 0.7,
    "top_p": 0.95,
    "max_tokens": 256,
    "stream": false
  }'
```

Response (abridged):

```json
{
  "id": "chatcmpl-...",
  "object": "chat.completion",
  "model": "inferhearth-qwen2-5-7b-instruct",
  "choices": [
    {
      "index": 0,
      "message": {"role": "assistant", "content": "A GGUF file is ..."},
      "finish_reason": "stop"
    }
  ],
  "usage": {"prompt_tokens": 42, "completion_tokens": 61, "total_tokens": 103}
}
```

Supported fields are those of the bundled llama.cpp server: `messages`, `model`,
`temperature`, `top_p`, `top_k`, `min_p`, `repeat_penalty`, `max_tokens`/`max_completion_tokens`,
`stop`, `seed`, `stream`, `stream_options`, `response_format` (JSON schema), `tools` and
`tool_choice` for models with a tool-calling template, and `n`.

Practical limits and behaviors:

- `max_tokens` is capped by the deployment's context size. InferHearth's own chat UI limits
  a single reply to 32,768 tokens and shows a truncation warning when the limit is hit.
- Reasoning models can be switched per request without restarting the service:

  ```json
  {"reasoning_effort": "none", "chat_template_kwargs": {"enable_thinking": false}}
  ```

  Omit both fields to use the template default. Streamed reasoning arrives as
  `delta.reasoning_content` (or `delta.reasoning`).
- Streaming responses include a final usage chunk when
  `"stream_options": {"include_usage": true}` is set, which is how InferHearth measures
  token counts.

## Embeddings

`POST /v1/embeddings` — available when the deployment's service type is **Embedding**
(started with `--embeddings`).

```bash
curl http://127.0.0.1:8080/v1/embeddings \
  -H "Content-Type: application/json" \
  -d '{
    "model": "inferhearth-bge-m3",
    "input": ["first document", "second document"]
  }'
```

```json
{
  "object": "list",
  "data": [
    {"object": "embedding", "index": 0, "embedding": [0.0123, -0.0456, "..."]},
    {"object": "embedding", "index": 1, "embedding": [0.0789, 0.0112, "..."]}
  ],
  "model": "inferhearth-bge-m3",
  "usage": {"prompt_tokens": 8, "total_tokens": 8}
}
```

- The vector dimension is fixed by the model and is read from the GGUF metadata; the
  deployment detail screen shows it before the first request.
- The context size for embedding deployments comes from the model; InferHearth does not
  pass `-c`, so the server uses the model's native context.
- Embedding models used with `--reranking`, or pooling configurations llama.cpp cannot
  serve as OpenAI embeddings, fail the startup probe and the deployment is marked
  **Failed** with the server's error instead of staying healthy but unusable.

## Rerank

`POST /rerank` — available when the deployment's service type is **Rerank** (started with
`--reranking`).

```bash
curl http://127.0.0.1:8080/rerank \
  -H "Content-Type: application/json" \
  -d '{
    "query": "What is machine learning?",
    "documents": [
      "A machine is a physical device.",
      "Machine learning learns patterns from data."
    ],
    "top_n": 2
  }'
```

```json
{
  "results": [
    {"index": 1, "relevance_score": 0.9812},
    {"index": 0, "relevance_score": 0.1043}
  ]
}
```

- Results are ordered best-first by `relevance_score`.
- `top_n` is optional; the server returns every document when it is omitted.
- InferHearth's test panel accepts up to 100 documents per request and documents up to
  16 KiB each; these are UI limits, not server limits.
- The endpoint is Cohere/Jina-shaped, not part of the OpenAI specification. Clients that
  only speak OpenAI will not find a rerank operation.

## Streaming

Set `"stream": true` to receive Server-Sent Events. Each event is a `data:` line holding a
JSON chunk, terminated by `data: [DONE]`.

```bash
curl -N http://127.0.0.1:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "inferhearth-qwen2-5-7b-instruct",
    "messages": [{"role": "user", "content": "Count to five."}],
    "stream": true,
    "stream_options": {"include_usage": true}
  }'
```

```text
data: {"choices":[{"index":0,"delta":{"role":"assistant","content":""}}]}

data: {"choices":[{"index":0,"delta":{"content":"One"}}]}

data: {"choices":[{"index":0,"delta":{"content":", two"}}]}

data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

data: {"choices":[],"usage":{"prompt_tokens":18,"completion_tokens":9,"total_tokens":27}}

data: [DONE]
```

Aborting the HTTP request stops generation for that request. InferHearth's own chat panel
also tracks first-token latency and measures throughput from the `/metrics` counters taken
before and after the request.

## Errors

llama.cpp returns a JSON error body with a non-2xx status:

```json
{"error":{"code":400,"message":"...","type":"invalid_request_error"}}
```

| Status | Meaning |
| --- | --- |
| `400` | Malformed request, unknown field value, or context overflow |
| `401` | API key missing or wrong (authentication enabled) |
| `404` | Endpoint does not exist for this service type (for example `/v1/embeddings` on a chat deployment) |
| `500` | Model rejected the request, for example a failed compute |
| `503` | Model still loading; `/health` also answers `503` |

Connection refused means the deployment is stopped or crashed. Check the status on the
deployment screen and the log file under `logs/deployments/`.

InferHearth's own Tauri commands wrap these into a structured error
`{ code, message }` for the UI; the HTTP API is not affected.

## Client examples

### Python (OpenAI SDK)

```python
from openai import OpenAI

client = OpenAI(
    base_url="http://127.0.0.1:8080/v1",
    api_key="sk-inferhearth-...",  # any non-empty string when auth is disabled
)

stream = client.chat.completions.create(
    model="inferhearth-qwen2-5-7b-instruct",
    messages=[{"role": "user", "content": "Hello from Python"}],
    stream=True,
)
for chunk in stream:
    delta = chunk.choices[0].delta.content if chunk.choices else None
    if delta:
        print(delta, end="", flush=True)
```

```python
vectors = client.embeddings.create(
    model="inferhearth-bge-m3",
    input=["first document", "second document"],
)
print(vectors.data[0].embedding[:8])
```

### JavaScript / TypeScript (OpenAI SDK)

```ts
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "http://127.0.0.1:8080/v1",
  apiKey: "sk-inferhearth-...",
});

const stream = await client.chat.completions.create({
  model: "inferhearth-qwen2-5-7b-instruct",
  messages: [{ role: "user", content: "Hello from TypeScript" }],
  stream: true,
});

for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content ?? "");
}
```

### Rerank (direct HTTP)

```python
import requests

response = requests.post(
    "http://127.0.0.1:8080/rerank",
    json={"query": "local inference", "documents": ["...", "..."]},
    headers={"Authorization": "Bearer sk-inferhearth-..."},
    timeout=30,
)
for hit in response.json()["results"]:
    print(hit["index"], hit["relevance_score"])
```

### Other clients

Any client that accepts a custom OpenAI base URL works: LangChain and LlamaIndex chat
models, Open WebUI, LibreChat, AnythingLLM, Continue, and similar tools. Use the base URL
ending in `/v1` for chat and embeddings, and the bare base URL for `/health`, `/props`,
`/metrics` and `/rerank`.

## Operational notes

- **One process per deployment.** `--parallel 1` is passed, so a deployment handles one
  request at a time. Create additional deployments (each with its own port) for concurrency.
- **Ports.** New deployments pick a free port automatically; the chosen port is visible on
  the deployment screen. Ports are not reserved while the service is stopped.
- **Binding.** `127.0.0.1` keeps the API local. `0.0.0.0` exposes it to the network; the UI
  warns before saving.
- **Metrics.** `/metrics` is enabled by InferHearth and follows the Prometheus text format.
  Useful series: `llamacpp:prompt_tokens_total`, `llamacpp:prompt_tokens_cached_total`,
  `llamacpp:tokens_predicted_total`, `llamacpp:predicted_tokens_seconds`,
  `llamacpp:kv_cache_usage_ratio`, `llamacpp:requests_processing`.
- **Model alias stability.** The alias follows the model name, so renaming the model or
  pointing the deployment at another file changes it. Re-read `/v1/models` after edits.
- **Lifetime.** Stopping the deployment — or quitting InferHearth, depending on the close
  behavior setting — terminates the process and closes the port.
