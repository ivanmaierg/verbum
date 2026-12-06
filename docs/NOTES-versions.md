# Version notes

verbum pins exact versions of the Effect and OpenTUI packages. Their UI, CLI and HTTP modules are marked unstable and can change in a minor release, so every upgrade is a deliberate change in its own PR.

## Pinned versions

| Package | Version | Source | Notes |
|---|---|---|---|
| `effect` | 4.2.0 | npm | Includes `effect/ui`, `effect/cli`, `effect/http`. Release commit [`b16fde2`](https://github.com/Effect-TS/effect/commit/b16fde22dd9ade441a56c0b05006b171cf3a31a8) (Effect-TS/effect, 2026-12-02). |
| `@effect/platform-bun` | 4.2.0 | npm | Same release train as `effect`. |
| `@effect/ui-opentui` | 4.2.0 | npm | Same release train. Peer: `@opentui/core ^0.9.9`. Needs Bun 1.3.14+. |
| `@opentui/core` | 0.9.13 | npm | Peer of `@effect/ui-opentui`; also used directly for `TextAttributes`. React and `@opentui/react` are gone since Phase 4. |
| `typescript` | 5.9.3 | npm | Used by `bun run typecheck` and CI. |
| Bun | 1.3.14 | CI (`.github/workflows/ci.yml`) | The minimum for `@effect/ui-opentui`. |

These are normal npm releases, not pkg.pr.new snapshots. To take an unreleased upstream fix, pin a pkg.pr.new build by its exact commit SHA. Record it in this table, and move back to the next npm release as soon as one exists.

## How to upgrade

1. Upgrade `effect`, `@effect/platform-bun` and `@effect/ui-opentui` **together**, to the same version. They share one release train, and a mismatched pair can fail at runtime.
2. Do not bump `@opentui/core` alone. A new 0.x minor needs a matching `@effect/ui-opentui` release first (check its peer range).
3. Read the "Upgrade notes" section of the Effect release post (for example https://effect.website/blog/releases/effect/42) and the OpenTUI release notes (https://opentui.com/docs/releases/).
4. Run `bun run typecheck`, `bun test`, `bun run build`, then the CLI smoke commands and one manual TUI session.
5. Update this file in the same PR.

## tsconfig requirements

`strict` and `exactOptionalPropertyTypes` are on. Effect and Effect UI expect both.
