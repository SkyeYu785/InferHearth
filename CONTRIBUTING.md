# Contributing to InferHearth

Thanks for helping. This document covers the toolchain, the rules that are not negotiable,
and what CI expects from a pull request.

## Before you start

- Read [README.md](README.md) for the product scope and [DESIGN.md](DESIGN.md) if your
  change touches the UI. `DESIGN.md` is the source of truth for tokens, layout,
  components, states and vocabulary.
- Search existing issues and pull requests before opening a new one.
- For anything larger than a bug fix, open an issue first so the approach can be agreed
  on before you write code.
- Security issues must not be filed publicly. See [SECURITY.md](SECURITY.md).

## Toolchain

| Tool | Version |
| --- | --- |
| Node.js | 20+ (22 tested in CI) |
| pnpm | 10+ |
| Rust | 1.80+ stable |
| Windows | Visual Studio Build Tools with **Desktop development with C++** |
| macOS | Xcode Command Line Tools, Apple Silicon |

```bash
pnpm install
pnpm runtime:fetch          # Windows runtime archives
pnpm runtime:fetch:macos    # macOS arm64 runtime
```

`src-tauri/resources/runtime` is populated by those scripts and is not committed. Pull
requests must never add runtime binaries or model files.

## Checks CI runs

```bash
pnpm check                                   # TypeScript project check
pnpm test:rust                               # Rust unit tests
```

Run the same commands locally before pushing. A UI change is only complete when it has
been checked in light and dark themes at 1280, 1440 and 1920 px widths, including the
loading, empty, error and disabled states.

## Rules that are hard requirements

1. **Read `DESIGN.md` before UI work.** Use semantic tokens from `src/index.css`; never
   hardcode hex colors, shadows or radii.
2. **Reuse primitives** from `src/components/common` (`Button`, `Card`, `Badge`,
   `StatusBadge`, `Input`, `Field`, `Dialog`, `EmptyState`, `CopyButton`, `Progress`,
   `toast`) before writing new ones.
3. **One primary action per view**, in the page header. No dead controls.
4. **Vocabulary is fixed:** Model (模型) → Deployment (推理服务) → Service (运行实例).
5. **All UI strings go through `src/i18n/index.ts`**, with both `en` and `zh` keys in the
   same change. Never concatenate translated fragments.
6. **Never display internal identifiers** (build hashes, telemetry sources, database ids)
   as user-facing hints.
7. **Stay in scope.** Do not restyle unrelated screens or retheme the app.
8. Do not edit `dist/`, `node_modules/`, or `THIRD_PARTY_LICENSES.md` by hand.

## Commit messages

Use Conventional Commits: `type(scope): summary`, for example
`fix(deployments): freeze uptime once the process exits`.

Common types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `perf`, `build`.
Keep the summary imperative and under ~72 characters; put the reasoning in the body.

## Pull requests

- One logical change per pull request.
- Fill in `.github/pull_request_template.md`: what changed, why, how it was verified.
- Add screenshots or a short screen recording for UI changes, in both themes.
- Update the affected documentation in the same pull request. `docs/` is part of the
  product, not an afterthought.
- Update [CHANGELOG.md](CHANGELOG.md) for user-visible changes.
- Do not bump the version; releases are cut by the maintainer. Pushing a `v*` tag builds
  both installers and publishes them to GitHub Releases, after checking that the tag
  matches the version in `package.json`, `Cargo.toml` and `tauri.conf.json`.

## Documentation and licensing

- Documentation is written in English. `README.zh-CN.md` is the Simplified Chinese
  translation of `README.md`; keep the two in sync when either changes.
- New dependencies must be compatible with the MIT license. Run
  `pnpm licenses:generate` after changing Rust or frontend dependencies and commit the
  regenerated `THIRD_PARTY_LICENSES.md`.

## Reporting bugs

Use the bug report template and include:

- InferHearth version, platform and OS build.
- The deployment's runtime (CPU / CUDA / Vulkan / Metal), model file name and
  quantization.
- The relevant lines from `logs/app.log` and the deployment's `logs/deployments/*.log`.
- Whether the problem reproduces with a different runtime or a smaller model.

Never paste API keys or full model paths that reveal private information.

## Code of conduct

Participation is covered by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
