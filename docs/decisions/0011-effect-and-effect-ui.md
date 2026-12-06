# 0011 — Adopt Effect 4 and Effect UI

- Status: accepted
- Date: 2026-12-06
- Supersedes: [0010](0010-typescript-native-architecture.md) (its rejection of Effect-TS); amends [0005](0005-zod-at-boundary.md) and [0001](0001-runtime-and-tui-stack.md)

## Context

ADR 0010 rejected Effect-TS: "a full rewrite of the error model … overkill for a single-screen TUI with one async operation."

Two things changed:

- Effect 4.2.0 (2026-12-02) ships **Effect UI** (`effect/ui`), an Elm-architecture UI library, and an official terminal host, **`@effect/ui-opentui`**, built on OpenTUI. verbum's TUI is already a pure reducer with tagged actions, so the TUI maps onto it almost one-to-one.
- The project goal is learning (ADR 0001). Ivan chose Effect core + Effect UI + `@effect/ui-opentui` as the target (2026-12-06), and accepted that the UI modules are unstable.

The full investigation and the phased plan are in [docs/plans/effect-opentui-port.md](../plans/effect-opentui-port.md).

## Decision

Port verbum in place to Effect 4, in phases, with a working binary after each phase:

- **IO is Effect.** Use cases return `Effect<A, RepoError, BibleRepository>`. They no longer return `Promise<Result<T, E>>`.
- **Ports are Effect services.** `BibleRepository` is a `Context.Service`. Adapters are Layers (`HelloAoBibleRepositoryLayer` over `HttpClient`). Tests provide stub Layers.
- **Repository errors are a Schema tagged union** (`RepoError`, discriminated by `_tag`). They are plain data, so they stay safe in UI state and can be encoded later. Match them with `RepoError.match` or `Effect.catchTag`.
- **Effect `Schema` replaces Zod** at the API boundary. Zod is removed. Schemas still live only in `src/api/`. The exception is `src/domain/errors.ts`, which uses `Schema` to define the error union.
- **Pure domain parsing keeps `Result`.** `parseReference` and `makeBookId` stay synchronous and pure. `ParseError` is a `Schema.TaggedUnion` too (since Phase 2), so both error unions use `_tag`.
- **TUI:** one Effect UI component on `@effect/ui-opentui` (`src/tui/app/`, since Phase 4). The pure `readerReducer` still owns every reader transition; the component adds the screen switch, keys (an `onKeyPress` Subscription), the fetch (the `FetchChapter` Command), the spinner and the terminal width. React and `@opentui/react` are removed. The reader state and actions have full Schemas (`src/tui/reader/reader-state.ts`); their TypeScript types derive from them, and every value encodes to JSON for the Effect UI message log, replay and devtools.
- **Versions are exact pins.** See [docs/NOTES-versions.md](../NOTES-versions.md).

## Alternatives considered

| Option | Why not |
|---|---|
| Keep ADR 0010 (Promise + Result, React TUI) | No path to Effect UI. It defeats the stated learning goal. |
| Effect core with the React TUI kept (`@effect/atom-react`) | Cheapest path. It is still the fall-back if the Effect UI host blocks Phase 4. |
| Effect core with Vercel Labs `tui` | Immediate mode with no flexbox, Node 24 + `scriptc` as its home runtime, and only days old. A second TUI rewrite. |
| Restart in a new repository | Loses the 240 tests and the decision history; no working app until the end. |

## Consequences

- **Good:** typed errors and dependencies in every signature; Layers make adapter swaps (cache, test stubs) a one-line change; one runtime for CLI and TUI after Phase 4.
- **Trade-off:** `effect/ui`, `effect/cli` and `effect/http` are unstable and can change in a minor release. Upgrades must be deliberate (see the version notes). There is a learning curve.
- **House rules changed:** 1 and 12 (IO returns Effect), 2 (`class` allowed for Effect services), 4 (Schema instead of Zod), 5 (repository errors use `_tag`). See [house-rules.md](../house-rules.md).
- **Revisit when:**
  - The Effect UI host blocks a verbum need in Phase 4. Then fall back to the React TUI with Effect at the edge.
  - Effect UI changes its API faster than verbum can follow.
