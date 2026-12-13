# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 1.1.x | Yes |
| 1.0.x | No (please upgrade) |

Security fixes are released for the latest minor version only.

## Reporting a vulnerability

**Do not open a public issue for a security problem.**

Report it privately through GitHub Security Advisories:

<https://github.com/SkyeYu785/InferHearth/security/advisories/new>

Please include:

- Affected version and platform (Windows x64 / macOS Apple Silicon).
- A description of the issue and its impact.
- Reproduction steps or a proof of concept.
- Any relevant log lines from `logs/app.log` or the deployment log. Never include API keys.

You will get an acknowledgement on the advisory thread. Once a fix is available, the
advisory is published with credit unless you ask to stay anonymous.

## Scope

In scope:

- The InferHearth desktop application (`src/`, `src-tauri/`), the installers, and the
  bundled runtime packaging scripts.
- Handling of API keys, the SQLite database, log files, and child-process management.
- The local HTTP surface exposed by managed `llama-server` processes as configured by the
  app (default `127.0.0.1`).
- The static website under `website/`.

Out of scope:

- Vulnerabilities in llama.cpp, GGUF model files, GPU drivers or the operating system.
  Report those upstream (for llama.cpp: <https://github.com/ggml-org/llama.cpp/security>).
- Anything that requires an attacker to already have local code execution as the same
  user, or physical access to the machine.
- Deliberate misconfiguration, such as binding a service to `0.0.0.0` on an untrusted
  network, or sharing an API key.

## Security design notes

These are the guarantees the project tries to keep; a regression in any of them is a valid
report.

- Managed `llama-server` processes bind to `127.0.0.1` by default. Choosing `0.0.0.0`
  shows an explicit warning in the UI.
- API keys are generated on the backend, encrypted at rest with Windows DPAPI or
  AES-256-GCM using a random key stored in the macOS login Keychain, and never included in
  routine deployment payloads.
- The plaintext key is handed to `llama-server` through a short-lived file under
  `cache/api-keys/`, never through the command line, and the file is removed after the
  health check or process exit. Log output is scrubbed for the key value.
- The frontend has no shell or raw filesystem access; every system operation goes through
  a typed Tauri command.
- Orphan cleanup only terminates processes whose command line carries the unique
  `--alias inferhearth-<slug>` marker.
- The application makes no outbound network requests and collects no telemetry.

## Dependency updates

Dependabot watches the pnpm and Cargo manifests and the GitHub Actions workflows. The
third-party license inventory is regenerated with `pnpm licenses:generate` whenever
dependencies change.

## No bug bounty

This is a volunteer project and does not offer a paid bounty. Public credit in the
advisory is given for valid reports.
