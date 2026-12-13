## What changed

<!-- One or two sentences. Link the issue this closes, if any. -->

## Why

<!-- The user problem or the bug this addresses. -->

## How it was verified

- [ ] `pnpm check`
- [ ] `pnpm test:rust`
- [ ] Light and dark theme checked at 1280 / 1440 / 1920 px (UI changes)
- [ ] Loading, empty, error and disabled states checked (UI changes)

## Checklist

- [ ] The change stays within the requested scope.
- [ ] UI changes use semantic tokens and existing primitives (`DESIGN.md` read first).
- [ ] All new UI strings are in `src/i18n/index.ts` with both `en` and `zh` keys.
- [ ] Documentation in `docs/` and `README.md` updated where behavior changed.
- [ ] `CHANGELOG.md` updated for user-visible changes.
- [ ] No secrets, local absolute paths, runtime binaries or model files added.
- [ ] `THIRD_PARTY_LICENSES.md` regenerated if dependencies changed.

## Screenshots

<!-- Required for UI changes: before/after, light and dark. Delete otherwise. -->
