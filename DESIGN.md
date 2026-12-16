# InferHearth Design System

> Status: v1 · derived from the shipped UI on 2026-12-04
> Audience: designers, developers, and coding agents working in this repository.
> If this document and the code disagree, fix one of them in the same change. Do not let both drift.

---

## 0. How to use this file

1. Read this file before any UI work.
2. Reuse tokens and primitives. Do not introduce a parallel visual system.
3. Treat §11 "Known deviations" as bugs, not as patterns to copy.
4. Any new pattern must be added here before it is used in more than one place.
5. Scope discipline: when fixing a specific screen, do not restyle unrelated screens.

The implementation source of truth is:

| Concern | File |
| --- | --- |
| Color tokens, fonts, global CSS | `src/index.css` |
| Buttons, cards, badges, inputs, dialogs, toasts | `src/components/common/*` |
| App shell, sidebar, page header | `src/components/layout/*` |
| Screens | `src/pages/*` |
| Copy and terminology | `src/i18n/index.ts` |
| Number, byte, time formatting | `src/utils/format.ts` |

---

## 1. Product model and vocabulary

InferHearth has three nouns that must never be used interchangeably:

| Concept | English | 中文 | Definition |
| --- | --- | --- | --- |
| Artifact | **Model** | 模型 | A GGUF file, or a shard set that loads as one model, inside the model library. |
| Configuration | **Deployment** | 推理服务（页面名）/ 推理服务配置 | A saved set of launch parameters (model, runtime, port, context, GPU layers) that can be started and stopped. |
| Process | **Service** (running instance) | 运行实例 | A running deployment: a `llama-server` process with a port and an API endpoint. |

Supporting terms:

| Term | 中文 | Meaning |
| --- | --- | --- |
| Model library | 模型库 | The collection of discovered models and the directory that holds them. Not a page name. |
| Runtime | 运行时 | The bundled llama.cpp builds (CPU, CUDA, Vulkan, Metal) pinned to a version. |
| Inference API | 推理接口 | The OpenAI-compatible HTTP endpoint exposed by a running service. |
| Scan | 扫描 | Discover model files that already exist in the library directory. |
| Validate | 校验 | Verify that runtime files and dependencies are present and usable. |
| Refresh | 刷新 | Re-read live state (runtime, hardware, metrics). |

Rules:

- **Deployment ≠ Service.** A deployment is the saved recipe; a service is the running process. This distinction is product vocabulary, not a translation preference.
- **Chinese page name is fixed.** The Deployments page is labeled **推理服务**. A saved configuration is **推理服务配置**. A live process is always **运行实例** — never 推理服务.
- **English / Chinese mapping.** English "Deployments" ↔ 中文「推理服务」; English "Service" / "Inference service" ↔ 中文「运行实例」. Keep this mapping stable in both dictionaries.
- **Compact counters** may shorten 运行实例 to 实例 when the noun is unambiguous ("2 个实例"), but never to 推理服务.
- **Model ≠ Model library.** "Models" is the page; "model library" is the collection.
- **One verb per action.** Scan discovers files, Validate checks runtime files, Refresh re-reads state. Do not use them as synonyms.
- **Do not invent English synonyms** such as "engine", "backend", "instance", "endpoint server", or "node". The localized 运行实例 is the Chinese display for Service, not a new English term.

### One fact, one place

Every fact gets a single home:

| Fact | Home |
| --- | --- |
| Runtime build + readiness | Settings → llama.cpp Runtime card |
| Running services | Sidebar status (global) + Overview services card (detail) |
| Hardware / VRAM | Overview hardware card and deployment metrics |
| Token usage | Deployment detail compact row (current run) |
| Model inventory | Models page |
| App version | Sidebar brand row |

Do not repeat the same fact in the shell, page header, hero, and a card on the same screen.

---

## 2. Visual language

### 2.1 Color

All colors are semantic CSS variables. Never hardcode a hex value in a component.

| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `--bg` | `#f3f7f8` | `#070b10` | Page canvas |
| `--bg-elevated` | `#ffffff` | `#0b1118` | Sidebar, dialogs, toasts |
| `--card` | `#ffffff` | `#0a1016` | Cards |
| `--surface-1` | `#f8fbfc` | `#0c141b` | Inset panels, inputs, read-only blocks |
| `--surface-2` | `#eef4f6` | `#111b24` | Secondary buttons, icon tiles, hover |
| `--surface-3` | `#e3ecef` | `#17242e` | Selected segments, pressed state, progress track |
| `--border` | `#dce6ea` | `#1a2731` | Default dividers and card borders |
| `--border-strong` | `#cbd9df` | `#243542` | Controls, emphasis |
| `--border-bright` | `#aec3cc` | `#354c5c` | Hover borders |
| `--foreground` | `#0b1720` | `#e9f1f5` | Primary text |
| `--muted-foreground` | `#526774` | `#93a5b3` | Body and secondary text |
| `--subtle` | `#5f7480` | `#7a8d9b` | Tertiary metadata only (see contrast) |
| `--accent` | `#0f9f83` | `#55f0c7` | Brand, primary action, active nav |
| `--accent-foreground` | `#ffffff` | `#03251d` | Text on accent fills |
| `--success` | `#178a55` | `#5bdd95` | Healthy / running / valid |
| `--warning` | `#a86a00` | `#f2b95c` | Starting / incomplete / pressure |
| `--danger` | `#c23d4a` | `#f47c82` | Failed / destructive |
| `--info` | `#1c6fb4` | `#6cbcf7` | Memory, neutral technical emphasis |
| `--terminal` | `#05080b` | `#05080b` | Terminal panels (fixed in both themes) |
| `--terminal-foreground` | `#cbd5e1` | `#cbd5e1` | Terminal body text |
| `--terminal-muted` | `#64748b` | `#64748b` | Terminal timestamps and labels |
| `--terminal-danger` | `#f47c82` | `#f47c82` | Terminal error lines |

Usage rules:

- **Accent = action or brand**, never health. A green accent badge means "category", not "OK".
- **Success / warning / danger = state only.** Never use them for decoration.
- **One accent-filled primary action per view.** Everything else is secondary, ghost, or a link.
- **Inset data blocks** use `bg-surface-1/50` or `/60` plus `border-border`. Do not use `bg-surface-2` for large reading surfaces. The chat reasoning transcript is the one deliberate exception: a borderless `surface-2/60` block (§4.11).
- **Hover** may move border to `border-bright` and background to `surface-2`. **Selected** uses a soft accent wash plus the accent left bar (navigation).
- **No new hues.** If a new semantic role is needed, add a token to `src/index.css` and this table first.
- **Terminal panels stay dark in both themes.** Use the `terminal-*` tokens; do not hardcode `#05080b` or `slate-*` colors in log, curl, or vector output.

#### Contrast

Target: WCAG AA — **4.5:1** for normal text, **3:1** for large text, icons, and control borders.

Current facts:

- `--foreground` and `--muted-foreground` pass on card and page backgrounds.
- `--subtle` is ~4.9:1 on white and ~5.5:1 on the dark card: it now passes AA for small text. It is still tertiary; prefer `muted-foreground` for body text and labels.
- `--accent` as small text on white is ~3.3:1. Use accent for icons, fills, and large/bold text; for small links use `foreground`/`muted-foreground` or a darker accent.
- `--success` and `--warning` as small text are borderline (~4.4:1). Prefer badges with tinted backgrounds and verify when used for paragraphs.

Rule of thumb: if a user needs the text to complete a task, it is not `text-subtle`.

### 2.2 Typography

Font stack: Segoe UI Variable / Segoe UI / system UI. Mono: Cascadia Code / Consolas. Do not add web fonts.

| Size | Class | Weight | Use |
| --- | --- | --- | --- |
| 24px | `text-2xl` | 600 | Page title (`PageHeader`) only |
| 18px | `text-lg` | 600 | Dialog title |
| 16px | `text-base` | 600 | Empty-state title, large section title |
| 14px | `text-sm` | 400/500/600 | Body, card title, buttons (`md`) |
| 13px | `text-[13px]` | 400 | Dense body (optional) |
| 12px | `text-xs` | 400/500 | Descriptions, labels, secondary rows |
| 11px | `text-[11px]` | 500/600 | Badges, eyebrows, compact metadata |
| 10px | — | — | **Not used.** Minimum is 11px for badges/eyebrows/meta, 12px for body |

Rules:

- Sentence case for headings, labels, and buttons. UPPERCASE only for eyebrows and badges, with `tracking-wide`.
- Titles use `tracking-tight`; body uses `leading-relaxed` when it wraps past one line.
- Do not reintroduce 10px. 11px is the floor, and only for badges, uppercase labels, code, and compact metadata.
- Live metrics use `tabular-nums` so digits do not jump.
- Paths, ports, IDs, versions, aliases, and code use `font-mono`. Prose does not.
- Do not fake hierarchy with color alone; use size and weight.

### 2.3 Spacing and density

Base unit: 4px. Allowed steps: 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32.

| Context | Value |
| --- | --- |
| Page padding | `px-8 py-7` (32 / 28) |
| Page max width | `max-w-[1500px]` |
| Header → content | `mb-6` |
| Grid gap between cards | `gap-5` (20) |
| Inner grid gap | `gap-2.5` / `gap-3` / `gap-4` |
| Card header | `px-5 pt-5` |
| Card content | `px-5 py-4` |
| Compact card | `p-3.5` or `p-4` |
| Stack spacing | `space-y-3` / `space-y-4` / `space-y-5` |

Density: this is a desktop operations tool, not a marketing site. Prefer compact, scannable rows over large decorative empty areas. A card whose content is two short lines should not be 200px tall.

### 2.4 Radius and elevation

| Element | Radius |
| --- | --- |
| Cards | `rounded-xl` (12) |
| Buttons, inputs, inner tiles | `rounded-lg` (8) |
| Badges, chips | `rounded-md` (6) |
| Dialogs | `rounded-2xl` (16) |
| Pills, switches, progress | `rounded-full` |

Elevation:

- Card: 1px border + a faint vertical surface gradient + subtle inset highlight + soft ambient shadow (already in `Card`).
- Dialog: strong shadow + blurred scrim.
- Toast/popover: elevated background + strong shadow.
- The page canvas may carry a very faint dot texture and ambient accent/info tint. Keep it low-contrast; it must never compete with content.
- Do not add colored glows except the primary button and the running-status dot.

### 2.5 Iconography

Lucide only. Sizes: 14 (`size-3.5`) inline, 16 (`size-4`) default, 18 (`size-4.5`) feature tiles, 20 (`size-5`) empty states.

- Icons never replace a label for a primary action.
- Icon-only buttons require `title` and `aria-label`.
- Do not use emoji as icons.
- Decorative icons are `aria-hidden`; they must not look interactive.

---

## 3. Layout

### 3.1 App shell

| Region | Rule |
| --- | --- |
| Sidebar | Fixed 240px (`w-60`), full height, elevated/translucent background; app version in the brand row, global service status in the footer |
| Main | Scrolls independently; content centered at `max-w-[1500px]`, `px-8 py-7` |
| Page transition | Fade-up 320ms, once per route |

There is no top bar. The sidebar already owns navigation and identity; the page header owns the page title. A second breadcrumb layer would repeat both. Global service status lives once, in the sidebar footer.

On macOS the window uses an overlaid title bar (`titleBarStyle: Overlay`, `hiddenTitle`): the native bar is transparent, the traffic lights float over the sidebar's top-left corner at `trafficLightPosition` (16, 22) so they clear the edge, and the window title is dropped because the sidebar brand row already names the app. The shell reserves that strip with `--titlebar-inset` (36px on macOS, 0px elsewhere) instead of drawing a bar of its own, so the area behind the lights is the same app canvas as the rest of the window. The sidebar brand and page header sit just below the lights (`--sidebar-top` / `--content-top`: 6px + inset in windowed mode, 42px total), not another full 24/28px below it, so the top band stays compact. A transparent `.titlebar-drag-region` strip (`data-tauri-drag-region`) spans the reserved strip so dragging the top edge still moves the window and double-click still zooms it. In macOS fullscreen the title bar and lights hide, so the shell collapses the strip (`html.titlebar-overlay.titlebar-fullscreen` sets `--titlebar-inset: 0px` and removes the drag region), while the brand and header keep the same 42px top position as in windowed mode. That stays clear of the light zone and keeps the top layout from moving when toggling fullscreen, including during the exit animation. The window appearance is switched with the app theme (`setTheme`), so the lights and window chrome never contradict a dark or a light app. Other platforms keep the native frame.

### 3.2 Grid

- 12 columns at `xl` (≥1280px), single column below.
- Standard splits: **8/4** (primary + inspector), **7/5** (two related panels), **6/6** (two peer panels, e.g. Settings model library + app behavior), **12** (full-width table or library).
- Use `gap-5` between major cards, `gap-2.5`–`gap-4` inside cards.
- CSS grid items stretch by default. If a row's cards have different content heights, either:
  - set `items-start`, or
  - add content that justifies the height (chart, list, actions).
  Never ship a card with 150–250px of blank space because a neighbor is taller.

### 3.3 Page anatomy

```
PageHeader
  title (24/600)   description (14/muted)   actions (one primary max)
[optional status strip or progress banner]
Content grid
[optional page-level meta line: detection time, version — only if new information]
```

- The page header owns the primary action. Do not repeat the same primary action inside a hero or a card on the same screen.
- A dashboard's first screen should answer "what is running, is it healthy, what can I do next" — not restate the product slogan.
- Footer meta lines are allowed only for information not already shown above.

Overview composition (reference implementation):

```
PageHeader (Scan)
Running services (full-width rows, one link per service)
Hardware (CPU + memory side by side, GPU full-width row below)
Model library (4 recent models + View all)
```

- No metrics strip. Counts belong in the title of the card that owns the data (`Running services (2)`, `Model library (12)`), not in a separate summary that repeats them.
- No marketing hero on Overview. The product name and runtime live in the shell.
- Runtime readiness has one home (Settings); Overview only shows a warning when it is unavailable.
- Services use a full-width row layout so the card scales past three services.

### 3.4 Card rules

Use a card when content is a bounded, independently actionable group.

- Do not wrap an entire page in a card.
- Do not nest cards more than two levels. Inside a card, use a bordered `surface-1` tile or a divider, not another full card.
- Every card needs a reason to have a border: grouping, action scope, or elevation.
- Read-only data uses borderless rows with dividers. Input-like chrome is reserved for editable controls.
- A card title is 14/600; a card description is 12/muted and optional. Do not use an uppercase 11px label as the only title.
- A deployment card summarizes identity, status, configuration, endpoint, and actions. Live metrics (token usage, throughput) belong to the deployment detail; do not add metric rows that appear only while the service runs, because they desynchronize card heights.
- The deployments list leads with live services (`running`, `starting`, `stopping`) and keeps creation order inside each group, so a running instance is never buried below the fold. The order is derived at render time with a stable comparator (`createdAt`, then `id`); do not persist it in the store or freeze it on mount. Transitional states rank with `running` so one start or stop moves a card exactly once.
- A failed deployment card shows only the `FAILED` status badge plus `Details`. Error text and log hints belong to the deployment detail; do not repeat the error message on the card, because it desynchronizes card heights and duplicates the detail banner.
- While a service is starting, the pulsing status badge is the only progress indicator on the card; the "what is happening" hint belongs to the deployment detail.

### 3.5 Responsive

Test at 1280, 1440, and 1920 CSS pixels, in light and dark themes.

- Below `xl`, multi-column grids collapse to one column; stats may use two columns.
- Model cards: 2 columns at `md`, 3 at `xl` (not only at `2xl`).
- Never rely on hover for essential actions.
- Long paths truncate with `truncateMiddle` or `title`, never overflow.

---

## 4. Components

### 4.1 Button

| Variant | Use |
| --- | --- |
| `primary` | The single most important action in the view |
| `secondary` | Default for most actions |
| `outline` | Low-emphasis but still a button (rare) |
| `ghost` | Toolbars, icon buttons, inline actions |
| `danger` | Stop service, destructive confirmation |
| `subtle` | Dense toolbars where a filled neutral button is needed |

| Size | Height | Text |
| --- | --- | --- |
| `sm` | 32px | 12px |
| `md` | 38px | 14px |
| `lg` | 44px | 15px |
| `icon` | 36×36 | — |
| `icon-sm` | 32×32 | — |

- Loading replaces the leading icon with a spinner and disables the button.
- Do not put two `primary` buttons in one viewport.
- Destructive buttons must not look like neutral ones.
- A disabled button must have a visible reason nearby, not only a `title`.

### 4.2 Badge and status

Badge: 11px, semibold, uppercase, `rounded-md`, 1px border, 1.5 gap.

| Variant | Meaning |
| --- | --- |
| `accent` | Classification: service type, runtime, feature tag |
| `success` | Healthy / running / valid |
| `warning` | Starting / stopping / incomplete / pressure |
| `danger` | Failed / invalid / destructive |
| `info` | Technical neutral (memory, model family) |
| `default` / `muted` / `outline` | Neutral metadata |

Status vocabularies are **per domain**. Do not mix them:

| Domain | Values | Badge |
| --- | --- | --- |
| Deployment | `stopped`, `starting`, `running`, `stopping`, `failed` | `default`, `warning`, `success`, `warning`, `danger` |
| Model | `valid`, `incomplete`, `invalid` | `success`, `warning`, `danger` |
| Runtime build | `available`, `unavailable` | `success`, `warning` |

Rules:

- Status is always **text + color**, never color alone.
- A GPU runtime build is `available` only when both the build and its driver/device exist.
  A bundled CUDA build on an Intel or AMD machine is installed but unusable, so it shows
  `unavailable` with a muted one-line reason (for example "No NVIDIA GPU was detected").
  Leave build problems (missing files, missing DLLs) in the warning block.
- Do not introduce `READY` or `ONLINE`. `AVAILABLE` belongs only to runtime builds; `VALID` belongs only to models.
- Use `DeploymentStatusBadge` and `ModelStatusBadge`; do not hand-roll status pills.

### 4.3 Input, Select, Field

- Height 38px, `rounded-lg`, `surface-1`, `border`, inner shadow, focus ring `accent/15`.
- Labels are always visible. A placeholder is not a label.
- `Field` provides label + optional hint. Hints render as an `InfoTooltip` (icon right of the label) on hover or keyboard focus, are 11px, and never carry required information alone.
- Read-only values must not use input chrome. Use a mono value with a copy button, or a label/value row.
- Selects use the shared `Select` listbox: a 38px trigger, a popup rendered in a portal so dialogs do not clip it, focus retained on the trigger, and Arrow / Home / End / Enter / Space / Esc / Tab support. Do not drop in an unstyled native `<select>` or a div menu without these semantics.
- Boolean settings use a `Field` whose child is a bordered 38px row: state text left (`common.enabled` / `common.disabled`), `Switch` right. Disable the switch when the setting has no effect in the current mode and explain why in the hint.
- Validation errors appear inline next to the field, with the cause and the fix.

### 4.4 Card

`Card` + `CardHeader` + `CardTitle` + `CardDescription` + `CardContent`.

- Header: title left, action/badge right.
- Content: 20px horizontal padding.
- Card actions live in the header (Edit) or a bordered row inside the content (Delete). Do not add a footer bar just to hold one action.
- Cards in a row must align intentionally (see §3.2).

### 4.5 Dialog and confirmation

- Sizes: `sm` (confirm), `md` (default form), `lg`, `xl`.
- Title 18/600, description 14/muted, footer right-aligned.
- Esc closes; scrim click closes; focus is trapped inside the dialog and restored to the trigger on close.
- Destructive actions use `ConfirmDialog` with a `danger` confirm button and a specific label ("Delete deployment", not "OK").
- Confirm actions that interrupt in-flight requests, not every action. Restart is only
  offered while the service is running and always confirms; restarting a stopped
  deployment is Start, so do not show both actions.
- License documents open in a `lg` Dialog as a selectable, scrollable mono block, launched
  from Settings → Licenses. They are never rendered inline on the page.

### 4.6 Empty state

`EmptyState` with icon tile, 16/600 title, 14/muted description, optional 12px hint, and **one** primary action (plus at most one secondary).

- Empty states must explain the next step, not just state absence.
- Distinguish "nothing exists yet" from "nothing matches the filter".

### 4.7 Toast

- Bottom-right, max width 360px, success/error/info.
- Use for background results (copy, save, delete, scan finished).
- Do not use a toast for a state the user can already see; do not stack more than 3.
- Error toasts include a short cause and, when possible, the next action.

### 4.8 CopyButton

- Always gives visible feedback (icon swap + toast).
- Icon-only by default; pass a label only when the action is not obvious from context.
- Copy the exact value the user needs (base URL, full endpoint, API key), not a partial string.

### 4.9 Progress

- Track 6px, rounded, `surface-3`; indicator `accent` by default.
- Color encodes **pressure**, not domain: `<80%` accent, `80–95%` warning, `>95%` danger.
- Always pair with a label and a value/total; a bare bar is not information.
- Animate width at 500ms; no looping shimmer except indeterminate loading.
- The deployment form's memory estimate block pairs the pools a launch will touch (VRAM + system memory on a dedicated GPU, one unified-memory row on Apple Silicon) with a pressure bar, a total/used line, a weights · KV cache · buffer breakdown, and a warning line naming the over-budget pool and the context that would fit. It is read-only estimate output, never a control.

### 4.10 Lists and tables

No shared table component yet. When adding one:

- Row height 40–44px; 12–14px text; dividers only, no zebra stripes.
- Right-align numeric columns and use `tabular-nums`.
- Sticky header for more than 10 rows.
- Row actions live at the end, with destructive actions inside an overflow menu.
- Sort and filter state must be visible and resettable.
- Model cards append the quantization to the title and show the parent folder when names collide; the library sorts by name, size, or recently added.

### 4.11 Chat composer

- The composer footer holds the output limit (`Output limit` / 输出上限) on the left and Stop / Send on the right. The keyboard hint and the token usage share one meta row under the composer: hint left, usage right.
- The output limit is a **per-request** cap on the reply, not the context window. Offer only presets that fit inside the context window, and never label the control with the context size.
- When the model's chat template exposes a thinking switch (`enable_thinking`, `thinking`, or `reasoning_effort`), the composer footer adds a reasoning toggle right of the output limit, separated by a hairline divider. It is an icon button (`Brain`, `icon-sm`) with `aria-pressed`: accent border, accent tint, and accent icon when reasoning is on; ghost and muted when off. The tooltip names the action ("Turn reasoning off" / "Turn reasoning on") and the button is disabled while a reply streams. Off is a per-request flag (`reasoning_effort: none` plus `chat_template_kwargs.enable_thinking: false`) and on sends `chat_template_kwargs.enable_thinking: true`, so toggling never restarts the service; hide the control entirely for templates that cannot skip reasoning.
- When a reply ends at a limit (`finish_reason = length`), the assistant reply carries an inline warning note: the output-limit case names the token cap, context exhaustion says the window is full. Never truncate a reply silently.
- A turn that fails carries its error under that reply: a danger-tinted note (icon + 11px text) inside the assistant message column, replacing `chat.noReply` when the body is empty. The composer area has no separate error banner, so one failure is stated in one place, next to the reply it ended. The note must name the cause and the next action, not just pass the server's raw wording through.
- Only user messages get a bubble (accent tint, right-aligned, `max-w-[85%]`). Assistant replies are borderless and sit directly on the transcript canvas, filling the message column at a fixed width, so expanding or collapsing the reasoning panel never resizes the reply or re-wraps the answer. Do not reintroduce a bordered or filled assistant bubble.
- Reasoning streams in a collapsible panel above the reply body. It stays open while that reply is generating and still has no body text, and collapses as soon as body text starts or the stream ends without any, so the body renders directly under the toggle; the toggle (label + chevron, `aria-expanded`) reopens it for review.
- The live thinking state belongs to the reply in flight only. A turn that ends without body text shows `chat.noReply` with its panel collapsed, and earlier turns keep that finished state instead of re-entering the thinking placeholder.
- While a live reply has no body text, its pending hint appears only after a 400ms grace period, so a fast first token never flashes one. The `chat.thinking` label requires reasoning text; a reply without reasoning shows the pulsing dot alone. Never label a non-reasoning model as thinking.
- The reasoning panel is a borderless disclosure: a compact toggle (the label with the chevron directly after it) followed by the transcript in a rounded `surface-2/60` block — two sibling blocks, never one framed container, with no border, divider, or outer frame. The toggle is its own block-level row (`flex w-fit`), so a collapsed panel's following line (the body, the no-reply text, or the pending hint) always starts below it instead of sitting beside it. Keep it above the reply body inside the assistant message column. Never pin a full reasoning transcript above the answer, and never hide the fact that reasoning exists.
- A conversation is session state keyed by deployment id and kept in memory for the lifetime of the app process: switching tabs, switching deployments, or leaving the page keeps the transcript, the unsent draft, and a reply still streaming (the turn finishes in the background and lands in the transcript). Clear chat, deleting the deployment, or quitting the app drops it; chat history is never written to SQLite.
- A stopped service keeps its transcript: swap the composer for a plain muted `chat.notRunning` line (icon + 12px text, no input chrome, no repeated Start button — the page header owns that action) and keep the last reply's usage right-aligned below it. The keyboard hint (`chat.sendHint`) belongs to the composer and disappears with it. A session without messages keeps the stopped empty state, which owns its Start action.
- Clearing a conversation is confirmed first. Because the clear button is disabled once the transcript is empty, the dialog cannot hand focus back to it: after confirming, move focus to the composer, or to the stopped empty state's Start action when no composer is rendered.

---

## 5. States

Every interactive surface must define all of these before it ships:

| State | Requirement |
| --- | --- |
| Loading | Skeleton for page-level content; spinner inside the triggering button for actions. Never a blank panel. |
| Empty | Icon + title + explanation + one next action. |
| Error | Inline banner: what failed, why (translated), and what to do next. Offer Retry or Logs. |
| Disabled | Visibly dimmed plus a nearby explanation. Do not rely on `title` alone. |
| Hover | Border brightens and/or surface shifts; 150ms. |
| Focus | 2px accent ring with 2px offset; visible in both themes. |
| Selected | `surface-3` background plus accent marker. |
| Running | Success badge + pulsing dot; the pulse is the only allowed infinite animation. |
| Starting / stopping | Warning badge + pulsing dot + explanatory text. |

Do not show stale data as if it were live. If metrics are older than the polling interval, label the timestamp or show a warning.

---

## 6. Content and formatting

### Voice

Calm, specific, technical. The app is already installed; it does not need to sell itself inside operational screens.

- No exclamation marks, no "Oops", no "Successfully!".
- Prefer "Model deleted" over "The model was successfully deleted."
- Name the object and the consequence: "Stop the service before editing its configuration."
- Do not expose internal implementation strings (telemetry source, build hash, database id) as user-facing hints.

### Labels and actions

- Sentence case.
- CTA = verb + object: "Scan library", "Create deployment", "Open chat", "Stop service", "Copy API key".
- Ban generic "Submit", "OK", "Yes" as the only label in a destructive flow.
- A link that navigates should say where it goes ("View deployments"), not pretend to perform an action.

### Numbers

- Bytes use binary units via `formatBytes`: `KiB`, `MiB`, `GiB`, `TiB`, one decimal except bytes.
- Percent: one decimal via `formatPercent`.
- Duration: `Xd Xh`, `Xh Xm`, `Xm Xs`, or `Xs` via `formatDuration`.
- Dates and times use `formatDateTime` / `formatTime`; do not invent formats.
- Model size and library size use the same unit style. VRAM uses "used of total" and a separate "free" line.
- Live metrics use `tabular-nums`.
- Metrics that share a name must state their scope. Instance memory is the service process (RSS); system memory is host used/total. Never pair one scope's usage with another scope's total in the same value/progress bar.
- Each deployment metric row shows exactly one memory-pool tile: the pool the service loads into. On Apple Silicon that pool **is** host memory — the tile is labeled unified memory, shows host used/total, and hints "free · shared with CPU"; a separate system-memory tile or device GPU-memory tile for the same pool counts it twice. On dedicated-VRAM hosts the tile is VRAM and the instance-memory hint states the process share of system memory.
- The deployment metrics grid stays at eight tiles on every platform so `xl` rows are even (4 + 4): CPU · instance memory · graphics · memory pool, then uptime · PID · last health check · context window. Do not add a separate system-memory tile; host-memory headroom belongs in the instance-memory hint. A ninth tile wraps into a lone row; fold a fact into a hint instead.
- The context window (`-c` / `n_ctx`) has one home: the metrics-row tile. Do not repeat it as a configuration row.
- Metric tiles stack label, value, and hint vertically. Let the hint wrap; do not truncate scope, device, or timestamp details.
- Token counts use `formatTokenCount` (grouped digits; compact from 100k using the UI language's units) and throughput uses `formatTokenRate` (`tok/s`). Token usage is cumulative for the current service process and resets when the service restarts; always label the scope ("this run"). Embedding and rerank services only process prompt tokens, so they show input usage only — never render a zero output, total, or throughput for them.
- Stopping a service keeps its final token totals in the same row, relabeled "last run" (`this run` while live). The snapshot is taken from the last `/metrics` read before the process exits, holds only the token counters (never CPU, memory, PID, or GPU samples), and is session state like the chat transcript: the next run replaces it, deleting the deployment drops it, and quitting the app loses it. Do not persist it to SQLite or present it as live data.
- Throughput has two scopes and each one names itself: the chat header reports the last reply (`This reply 19.9 tok/s`, taken from the request's own timings), and the deployment metrics row reports the process average (`average 20.0 tok/s`, cumulative predicted tokens over decode seconds). Never render a bare `tok/s`, and never present the two as the same number.
- Token usage is a compact inline row under the eight tiles, not a second grid of four tiles. Do not show a derived total; input and output are the facts.
- KV cache reuse is a ratio, so it may join a token row: the deployment metrics row reports the run average and says so ("average cache hit rate"), sitting after output and before the throughput; the chat footer reports the reply that just finished. The denominator is all prompt tokens (evaluated + reused), rendered with `formatPercent`. Hide the value when the runtime does not expose the cached counter — never show `0.0%` for "unknown".
- The chat footer ends with one compact context gauge: a small ring plus the percent in whole numbers, measured as the last reply's prompt + completion tokens over the deployment's context window (`serverContextSize`, falling back to `contextSize`). It appears only once a reply has reported usage, and it sits to the right of the raw counts — the counts are the arithmetic, the gauge is the fill level. Keep it out of the chat header, which owns the model identity.

### Internationalization

- All user-facing strings go through `src/i18n/index.ts`.
- Add English and Chinese keys in the same change; never ship one language only.
- Chinese and English must use the canonical vocabulary in §1.
- Do not concatenate translated fragments to build a sentence; use placeholders.

### Endpoints and aliases

- The model alias is derived from the model name: `inferhearth-<slug>` (lowercase,
  hyphen-separated, 40 characters max), falling back to the deployment name and then the
  deployment id. Never display `inferhearth-<uuid>`; the alias appears in URLs, curl, and
  client configuration, so it must read as the model.
- Chat and embedding services serve the OpenAI-compatible API under `<base>/v1`; the API card
  shows that URL as its own copyable row next to the base URL. Rerank has no `/v1` alias, so
  it shows only the base URL.

---

## 7. Interaction

- **One primary action per view.** Secondary actions go to the header or an overflow menu.
- **Destructive actions** require confirmation, use danger styling, and must not sit directly next to Edit as an unlabeled icon. Prefer an overflow menu.
- **Disabled actions** explain why in visible text ("Stop the service to edit").
- **No dead controls.** If it looks like a button, it must do something. Decorative elements must not use button chrome.
- **No duplicate CTAs.** If the page header has "Scan library", the hero/card does not repeat it.
- **Copy actions** use `CopyButton` and confirm success.
- **Motion**: 150ms for hover/color, 220ms for dialogs/toasts, 320ms for page entrance, 500ms for progress. `prefers-reduced-motion` collapses all animation and transition durations to near-zero.
- **Keyboard**: every action reachable by Tab; Enter/Space activate; Esc closes overlays.

---

## 8. Accessibility

- 4.5:1 for normal text, 3:1 for large text, icons, and control borders.
- Minimum 12px for body content; 11px only for badges, uppercase labels, code, and compact metadata.
- Visible focus ring on every interactive element.
- Icon-only buttons have `aria-label` (and `title` for pointer users).
- Status uses text + color; never color alone.
- Form fields have programmatic labels; errors are associated with the field.
- Dialogs trap focus, focus the first field or the panel, restore focus on close, and set `aria-modal`.
- Toasts use `role="status"` + `aria-live="polite"` for success/info and `role="alert"` + `aria-live="assertive"` for errors.
- No clickable `div`/`span` without role and keyboard handling.
- Honor reduced motion for page, dialog, toast, and pulse animations.

---

## 9. Do / Don't

**Do**

- Use semantic tokens from `src/index.css`.
- Reuse `Button`, `Card`, `Badge`, `StatusBadge`, `Input`, `Field`, `Dialog`, `EmptyState`, `CopyButton`.
- Keep one home for each fact.
- Put the primary action in the page header, once.
- Show text + color for status.
- Use borderless rows for read-only data.
- Explain disabled states and errors.
- Cover loading, empty, error, and long-content cases.
- Check light and dark, 1280/1440/1920.
- Add i18n keys in both languages.

**Don't**

- Hardcode hex colors, shadows, or radii.
- Invent a second design system or import a component library wholesale.
- Repeat "Scan" in both the header and a hero.
- Stretch a card to match a taller neighbor and leave dead space.
- Style read-only values as inputs.
- Use accent for health or success for decoration.
- Show internal strings (`windows-nvidia-smi`, `b13098` as a context hint, raw UUIDs as aliases).
- Reintroduce 10px text.
- Put Delete next to Edit as two bare icons.
- Add a decorative element that looks like a button.
- Let a skill or generator retheme the app without an explicit request.

---

## 10. Implementation map

| Need | Use |
| --- | --- |
| Page title + description + actions | `PageHeader` |
| Bounded group | `Card` family |
| Primary / secondary / danger action | `Button` variants |
| Status | `DeploymentStatusBadge`, `ModelStatusBadge` |
| Category tag | `Badge variant="accent"` |
| Form row | `Field` + `Input` / `Select` |
| Confirmation | `ConfirmDialog` |
| Empty / no results | `EmptyState` |
| Copy value | `CopyButton` |
| Success / error feedback | `toast` + `Toaster` |
| Percentage bar | `Progress` |
| Byte / percent / duration / time | `src/utils/format.ts` |
| Layout shell | `AppLayout` + `Sidebar` |

---

## 11. Known deviations (fix list)

These are verified against the current code. Treat them as backlog, not precedent.

None currently open. Add a verified gap here as soon as one is found; do not let this section drift.

---

## 12. Pre-merge checklist

- [ ] Only existing tokens, radii, shadows, and primitives were used.
- [ ] No new color, font, or spacing one-offs.
- [ ] One primary action in the view; no duplicate CTA.
- [ ] Read-only data is not styled as an input.
- [ ] Status has text + color and uses the right domain vocabulary.
- [ ] Loading, empty, error, disabled, and long-text states are covered.
- [ ] Destructive action is confirmed and not adjacent to Edit.
- [ ] Keyboard focus is visible; icon buttons have labels.
- [ ] Light and dark themes both checked.
- [ ] 1280 / 1440 / 1920 widths checked.
- [ ] All strings have English and Chinese keys.
- [ ] No internal identifiers leak into user-facing copy.
- [ ] `pnpm check` passes.
- [ ] This document was updated if a new pattern was introduced.
