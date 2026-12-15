# Changelog

All notable changes to InferHearth are documented here. This project follows
[Semantic Versioning](https://semver.org/) and the format of
[Keep a Changelog](https://keepachangelog.com/).

## [1.1.0] - 2026-12-13

### Added

- Apple Silicon macOS support: Metal and CPU runtimes, DMG packaging, Apple GPU
  utilization and unified-memory metrics.
- Vulkan runtime for AMD and Intel GPUs on Windows, with per-adapter device selection.
- llama.cpp upgraded to b13098 with a slimmed, server-only runtime package.
- Deployment controls for KV-cache quantization and offload, plus expert-aware memory
  planning for MoE models (`--n-cpu-moe`).
- Live VRAM/RAM estimation while editing a deployment; model filtering by service type.
- Token usage for each run (input, output, KV-cache hit rate) with scoped throughput
  labels and a last-run snapshot after a service stops.
- Chat: per-request reasoning toggle, output limit with truncation feedback,
  context-window gauge, and in-memory chat sessions that survive navigation.
- Settings: bundled third-party license viewer, system theme option, compact layout.
- Model alias derived from the model name (`inferhearth-<slug>`) and kept in sync after
  editing; embedding dimensions cached per model file.
- Documentation: Chinese README, user guide, API reference, troubleshooting guide, and
  open-source project files (contributing guide, code of conduct, security policy, issue
  and pull request templates, Dependabot and CI).

### Changed

- Live metrics are sampled every second, and uptime freezes once a process exits.
- Deployment detail and overview were simplified: duplicate facts, created/updated rows
  and no-op refresh controls were removed.
- Third-party license notices are generated from the lockfiles.
- Pushing a `v*` tag now builds the Windows and macOS installers in CI and publishes them
  to GitHub Releases; the tag is checked against the package version.

### Fixed

- Managed `llama-server` processes are stopped when the app dies.
- Chat generation errors attach to the failed reply, and stopped replies remain readable.
- macOS GPU utilization smoothing and hardware detection build fixes.
- Remaining backend English copy and GPU-layer hints are localized.
- NSIS installer uses the app icon; dialog footers no longer clip with long labels.

## [1.0.0] - 2026-12-03

- First public release: bundled llama.cpp (CPU and CUDA), GGUF model library with shard
  grouping, chat/embedding/rerank deployments, process lifecycle and health checks,
  hardware monitoring, an OpenAI-compatible API, a built-in streaming chat client,
  encrypted API keys, system tray behavior and a bilingual English/Chinese UI.
