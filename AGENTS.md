# AGENTS.md

Guidance for coding agents working in this repository.

InferHearth (炉边) is a Tauri 2 desktop app for running local GGUF models with a bundled
llama.cpp runtime. The UI is React 19 + TypeScript + Vite + Tailwind CSS v4. UI copy is
bilingual (English / Simplified Chinese).

## Read first

1. `DESIGN.md` — the design system, layout rules, component usage, and known deviations.
2. `README.md` — product scope and runtime behavior.
3. `src/i18n/index.ts` — canonical English and Chinese terminology.

If a response or a change touches the UI, load `DESIGN.md` before writing code.

## Stack

- React 19, TypeScript, Vite 7
- Tailwind CSS v4 via `@tailwindcss/vite` (tokens in `src/index.css`, no `tailwind.config`)
- Tauri 2 (`src-tauri/`), Rust backend
- Zustand stores in `src/app/store`
- React Router 7 (`src/app/router.tsx`)
- lucide-react icons
- Custom primitives in `src/components/common` (not generated shadcn components)
- pnpm (see `pnpm-lock.yaml`)

## Commands

```bash
pnpm dev          # Vite dev server (browser)
pnpm tauri dev    # Full desktop app
pnpm check        # TypeScript project check
pnpm build        # Type check + production build
pnpm test:rust    # Rust tests
```

Run `pnpm check` after any TypeScript/React change. Do not claim a UI change is verified
without a build or screenshot check.

## Hard rules

1. **Read `DESIGN.md` before UI work.** It is the source of truth for tokens, spacing,
   components, states, and copy.
2. **Use semantic tokens.** Never hardcode hex colors, shadows, or radii. Add a token to
   `src/index.css` and `DESIGN.md` first if a new role is genuinely needed.
3. **Reuse primitives.** Use `Button`, `Card`, `Badge`, `StatusBadge`, `Input`, `Field`,
   `Dialog`, `EmptyState`, `CopyButton`, `Progress`, `toast` before writing new ones.
4. **One primary action per view.** Keep the primary CTA in the page header. Do not repeat it
   in a hero, banner, or card on the same screen.
5. **One fact, one place.** Do not repeat runtime status, service status, or model counts in
   the top bar, sidebar, header, and cards simultaneously.
6. **Vocabulary is fixed:** Model (模型) → Deployment (推理服务, the page name and a saved
   configuration) → Service (运行实例, a live process). Never use 推理服务 for a running
   process, and never call a model a library.
7. **Status is domain-specific** and always text + color. Use `DeploymentStatusBadge` and
   `ModelStatusBadge`; do not hand-roll status pills or invent synonyms.
8. **Read-only data is not an input.** Do not use input chrome for values the user cannot
   edit. Use label/value rows with dividers.
9. **No dead controls.** If it looks like a button, it must act. Decorative icons must not use
   button chrome.
10. **Destructive actions need confirmation** and must not sit directly next to Edit as a bare
    icon. Prefer an overflow menu plus `ConfirmDialog`.
11. **All strings go through `src/i18n/index.ts`** with both `en` and `zh` keys in the same
    change. Do not concatenate translated fragments.
12. **Never display internal identifiers** (telemetry sources, build hashes, database ids) as
    user-facing hints.
13. **Verify**: light + dark theme, 1280 / 1440 / 1920 widths, keyboard focus, and the
    loading / empty / error / disabled states.
14. **Stay in scope.** Do not restyle unrelated screens or retheme the app. `DESIGN.md` §11 is
    a backlog, not permission to refactor opportunistically.

## Where things live

| Area | Path |
| --- | --- |
| Tokens and global CSS | `src/index.css` |
| Primitives | `src/components/common/` |
| App shell | `src/components/layout/` |
| Screens | `src/pages/` |
| Router | `src/app/router.tsx` |
| Stores | `src/app/store/` |
| Backend services | `src/services/` |
| Copy / translations | `src/i18n/index.ts` |
| Formatting helpers | `src/utils/format.ts` |
| Tauri commands | `src-tauri/src/` |

## UI change protocol

1. Read `DESIGN.md` §1 (vocabulary), §3 (layout), §4 (components), §11 (known deviations).
2. Inspect the target screen and list the primitives and tokens it already uses.
3. Write a short plan: layout structure, actions (one primary), states to cover.
4. Implement with existing tokens and primitives; prefer the smallest diff.
5. Run `pnpm check`.
6. Screenshot at 1280, 1440, and 1920 in light and dark; check focus and overflow.
7. If a new pattern was introduced, update `DESIGN.md` in the same change.

## Common tasks

- **New screen**: `src/pages/<Name>/index.tsx`, add the route in `src/app/router.tsx`, use
  `PageHeader` + `Card` grid, add a title key to `TopBar` and both dictionaries.
- **New status**: extend the domain status union in `src/types/index.ts`, map it in
  `StatusBadge.tsx`, add `status.*` keys in both languages.
- **New setting**: add the field to `src/services/settings.ts`, the store, the Settings page,
  and both dictionaries.
- **New metric**: format with `src/utils/format.ts`; use `tabular-nums`; label the unit and
  the time window.

## Do not

- Do not replace the custom primitives with a component library or a generated design system.
- Do not add a second color palette, font, or spacing scale.
- Do not put marketing copy inside operational screens.
- Do not remove the bundled runtime, model discovery, or API behavior while changing layout.
- Do not edit `dist/`, `release/`, or `node_modules/`.
- Do not commit secrets or local absolute paths into user-facing copy.

## When to update this file

Update `AGENTS.md` when commands, project structure, or non-negotiable rules change.
Update `DESIGN.md` when a token, component, layout pattern, or piece of vocabulary changes.
