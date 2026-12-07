# Verbum: port plan to Effect 4 + Effect UI + `@effect/ui-opentui`

- Date: 2026-12-06
- Status: built — all phases are PRs (see §12); §11 adds the opencode / T3 Chat addendum
- Base: `main` at `befe7f0` (last commit 2026-05-13)
- Target chosen by Ivan (2026-12-06): **Effect core + Effect UI + `@effect/ui-opentui`**. Experimental and unstable-API caveats accepted.

## 1. Short answer

1. The target stack exists today, first-party, on npm. Effect **4.2.0** (2026-12-02) ships Effect UI as `effect/ui` inside the `effect` package. The terminal host is **`@effect/ui-opentui@4.2.0`**, built on `@opentui/core ^0.9.9`. No custom renderer is necessary.
2. I proved the stack on this machine with a spike: strict type check passes, a headless test passes under `bun test`, `bun build --compile` works, and the binary draws a bordered OpenTUI box and exits cleanly.
3. Verbum is small: about 2,000 lines of logic and 240 passing tests. Its TUI is already a pure reducer with tagged actions. That maps almost one-to-one onto an Effect UI component (`init` / `update` / `view` + Commands).
4. **Plan: port in place, in 7 phases (0–6).** Each phase is one pull request with a working binary and green CI. Keep the domain, the parser, the reducer logic and the tests. Replace the plumbing (Promise/Result, ports, `fetch`, argv, React hooks).
5. Do Phase 0 first, whatever happens next. The Bible API changed its JSON shape. Today `verbum john 3:16` prints `Error: verse not found in this chapter.` (exit 1). Red-letter verses (words of Jesus) disappear in the CLI and the TUI.
6. Vercel Labs `tui` (released 2026-12-04) is interesting but is a different model (immediate mode, no flexbox, Node 24 + `scriptc` native compiler). It is not a fit for this port. A custom Effect UI host on top of `tui` is a large side project (estimate in §9).

## 2. Current state (observed 2026-12-06)

### 2.1 Runtime and tooling

| Item | Value |
|---|---|
| Runtime | Bun (local 1.3.14; README says 1.2.19+; CI uses `bun-version: latest`) |
| Language | TypeScript strict, `moduleResolution: bundler`, `jsxImportSource: @opentui/react`, path alias `@/*` → `src/*`, `noEmit` |
| Type check | No `typecheck` script and no `typescript` dev dependency. `bunx tsc --noEmit` (TS 5.9.3) passes with 0 errors. CI does not type-check. |
| Tests | `bun test`: **240 pass, 0 fail**, 16 files, about 0.6 s |
| Coverage | 87.7 % lines overall. Domain, application, API: about 100 %. Gaps: `src/tui/reader/reader-screen.tsx` 13 %, `src/tui/reader/use-passage-fetch.ts` 9 %, `src/cli/render.ts` 46 %. |
| Build | `bun build --compile src/index.tsx --outfile verbum` → 67 MB binary |
| CI | `.github/workflows/ci.yml` on push and PR to `main`: install, test, compile, 2 smoke runs (`john 3:16` must contain "loved"; `xyzzy 99:99` must exit 2). Last run green on 2026-05-13. |
| Process | OpenSpec SDD with 11 archived changes at that date (OpenSpec was removed later; the workflow is ODD, see `docs/house-rules.md`), ADRs 0001–0010 in `docs/decisions/`, 14 house rules in `docs/house-rules.md` |

### 2.2 Dependencies

| Package | Range | Locked |
|---|---|---|
| `@opentui/core` | `^0.2.6` | 0.2.6 (2026-05-08) |
| `@opentui/react` | `^0.2.6` | 0.2.6 |
| `react` | `^19.2.6` | 19.2.6 |
| `zod` | `^3.23.8` | 3.25.76 |
| dev: `@types/bun`, `@types/node`, `@types/react`, `figlet`, `@types/figlet` | | |

Renderer: **React** only (`@opentui/react`). No Solid, no Vue.

### 2.3 How the code is wired

```
src/index.tsx        argv empty → tuiDriver(repo)   else → run(argv) → process.exit(code)
src/cli/run.ts       parseArgs → "vod" subcommand | parseReference → getPassage → render → exit 0/1/2
src/tui/tui-driver   createCliRenderer + createRoot(renderer).render(<App/>); one useKeyboard switch
                     maps keys → reducer actions; SIGINT goes to the same quit path
src/tui/reader/*     readerReducer (pure, 27 action types, 4 state kinds), ReaderScreen (JSX),
                     usePassageFetch (useEffect → getChapter use case → dispatch)
```

Hexagonal layers as they exist:

| Layer | Files | Lines (no tests) | Notes |
|---|---|---|---|
| Domain | `src/domain/*` | about 470 | Pure. `Result<T,E>`, error unions with `kind`, branded `BookId` / `TranslationId`, reference parser (245 lines), book suggestions, chapter counts |
| Application | `src/application/*` | about 120 | One port: `BibleRepository.getChapter(...) : Promise<Result<Chapter, RepoError>>`. Use cases `getPassage` and `getChapter` take the repository as an argument. `pickVerseForDate` is pure. |
| Driven adapter | `src/api/*` | about 140 | `createHelloAoBibleRepository()` with `fetch` + Zod. One `try/catch` boundary. No cache. |
| CLI driver | `src/cli/*` | about 350 + 431 lines of verse-pool data | Exit-code contract, ANSI color gates (`NO_COLOR`, `FORCE_COLOR`), TTY spinner |
| TUI driver | `src/tui/*` | about 845 | Reducer 320, screen 270, driver 116, welcome 100 |
| Tests | 18 files | about 2,470 | Reducer tests alone: 1,012 lines |

Data: fetched live from `https://bible.helloao.org/api/{translation}/{book}/{chapter}.json`. Translation fixed to `BSB`. Nothing is stored on disk. ADR 0006 (filesystem cache) and ADR 0008 (JSON preferences) are decided but **not built**.

### 2.4 Broken, stale or half-finished

1. **Live bug (blocks CI today).** The helloao API now returns `{ "text": "...", "wordsOfJesus": true }` objects inside verse content. `RawVerseSchema` in `src/api/schemas.ts` accepts only strings and `{ noteId }`. The adapter silently drops every verse that fails the schema. Observed: John 3 has 36 verses and 6 are dropped (3, 5, 10, 12, 16, 19). `verbum john 3:16` → exit 1. The CI smoke step fails on its next run. The fixture `src/api/__fixtures__/john-3-bsb.json` still has the old shape, so `bun test` stays green and hides the bug.
2. README says "Status: design phase … Source code lands with v1". That is stale.
3. README and roadmap promise `--format json|markdown`. Not built: `verbum john 3:16 --format json` → parse error, exit 2.
4. Verse ranges (`john 3:16-18`) are not parsed (exit 2). A whole chapter (`john 3`) works.
5. Open PR [#16](https://github.com/ivanmaierg/verbum/pull/16) (translation picker, +2,174 / −56, mergeable, CI green in May). It adds `getTranslations()` to the port and a `Translation` type. Never merged.
6. The OpenSpec config still said the house rules exist for a Go port. ADR 0010 dropped that. (OpenSpec was removed later, so this item is closed.)
7. **ADR 0010 explicitly rejected Effect-TS** ("full rewrite of the error model … overkill"). The port needs a new ADR that supersedes it.

### 2.5 OpenTUI upgrade check (scratch copy)

I bumped `@opentui/core` and `@opentui/react` from 0.2.6 to **0.9.13** in a copy of the repo:

- `tsc --noEmit`: 0 errors. `bun test`: 240 pass. `bun build --compile`: OK (76 MB).
- The compiled TUI in a pseudo-terminal (100×30) drew the welcome screen and the reader palette, then quit on `q` with exit 0.

So the OpenTUI upgrade alone is cheap. It is also required: `@effect/ui-opentui` needs `@opentui/core ^0.9.9`.

## 3. Target stack research

### 3.1 Effect 4

| Fact | Source |
|---|---|
| `effect` latest is **4.2.0** (2026-12-02). 3.x is now the `prev` tag (3.22.6). | `npm view effect dist-tags` |
| In v4 the former satellite packages live inside `effect`: `effect/cli`, `effect/http`, `effect/schema`, `effect/persistence`, `effect/reactivity`, `effect/testing`, `effect/ui`. These sub-modules are tagged `@stability unstable`. Core modules (`Effect`, `Layer`, `Context`, `Schema`, `Config`) are mostly `stable`. | `effect@4.2.0` exports and JSDoc tags |
| The old `@effect/cli` (0.77) and `@effect/platform` (0.97) are the v3 line. Do not mix them with v4. | npm |
| Platform layers: `@effect/platform-bun@4.2.0` (`BunRuntime.runMain`, `BunServices`, `BunFileSystem`, `BunHttpClient`, …). | npm |
| v4 building blocks: `class X extends Context.Service<X, Shape>()("X") {}`; `Data.TaggedError("Tag")`; `Config`; `HttpClient` + `FetchHttpClient`; `KeyValueStore.layerFileSystem(dir)`; `PersistedCache`; `UserDirectories`. | `effect@4.2.0` type declarations |
| 4.2 release notes: "Its core APIs live under `effect/ui`, with a browser host under `effect/ui/html` and a terminal host in `@effect/ui-opentui`. The API is unstable and may change in minor releases." | https://effect.website/blog/releases/effect/42 |

### 3.2 Effect UI and `@effect/ui-opentui`

| Fact | Source |
|---|---|
| Effect UI: each component is an Elm Architecture program: Schemas for props, model, messages; pure `init`, `update`, `view`; side effects as Commands and Subscriptions that run in the instance's Scope. It continues Foldkit. | https://effect.website/blog/effect-ui , https://ui.effect.website/ , https://github.com/Effect-TS/ui |
| The renderer only talks to a `Host` interface ("switching target is a Layer swap. `Host` is public so third parties can implement one"). Hosts shipped: browser (`effect/ui/html`), terminal (`@effect/ui-opentui`), test (`effect/ui/testing` `TestHost`). | `effect/dist/ui/Renderer.d.ts` |
| The code moved from Effect-TS/ui into the effect monorepo in PR #11180 and was published as part of 4.2.0. The Effect-TS/ui README still shows the old `@effect/ui` imports and pkg.pr.new snapshot installs; that README predates the move. | https://github.com/Effect-TS/effect/releases (entry `@effect/ui-opentui@4.2.0`) |
| `@effect/ui-opentui@4.2.0` on npm since 2026-12-02. Peers: `effect ^4.2.0`, `@opentui/core ^0.9.9`. Runtime: **Bun 1.3.14+** (no flag) or Node 26.4+ with `--experimental-ffi`. | npm, package README |
| Modules: `OpenTui` (vocabulary: `box`, `scrollbox`, `text`, `span`, `b`, `i`, `u`, `a`, `br`, `input`, `textarea`, `select`, `tabSelect`, `slider`, `code`, `diff`, `markdown`, `asciiFont`), `OpenTuiHost` (`run`, `mount`, `layer`, `layerFromRenderer`), `OpenTuiSubscription` (`onKeyPress`, `shortcuts`, `onPaste`, `onResize`), `OpenTuiKeyboard`, `OpenTuiCommand` (`focus`, `scrollTo`, `scrollBy`, `measure`, `quit`, clipboard). Testing: `OpenTuiPlay` and `TestOpenTuiEvents` (no FFI), `OpenTuiTest` (real frames over `@opentui/core/testing`). | package README, https://effect.website/docs/v4/api/ui-opentui |
| Screens with Back: `RouterStack` keeps each history entry mounted; Esc pops. Fits verbum's palette → reader → verse picker flow. | package README |
| Size: the host package is about 4,150 lines of TypeScript. | package `src/` |
| Examples: `snake-tui`, `routing-tui` (written against the pre-move `@effect/ui`). | https://github.com/Effect-TS/ui |

### 3.3 OpenTUI

| Fact | Source |
|---|---|
| Latest `@opentui/core` / `react` / `solid`: **0.9.13** (2026-12-03). `@opentui/vue`: 0.1.25. | npm |
| Since 0.2.6: 0.3 (big API churn), 0.5 (images, clipboard), 0.6.0 (native scene, owner Context), 0.7.0, 0.8.0 (row repaint, native ScrollBox), 0.9.0 (native Markdown, `renderBlock` replaces `renderNode`). None of these break verbum's surface (checked in §2.5). | https://opentui.com/docs/releases/ |
| Real-world precedent: opencode runs OpenTUI + Solid with the renderer inside `Effect.acquireRelease`. | https://zread.ai/anomalyco/opencode/19-tui-with-opentui-and-solidjs |

### 3.4 Vercel Labs `tui` (evaluated, not chosen)

| Fact | Source |
|---|---|
| npm `tui` 0.1.0 (2026-12-04), 0.2.0, 0.2.1 (2026-12-05). Apache-2.0. Zero dependencies, about 1 MB unpacked. "Vercel Labs experiment"; "its API will change before 1.0". | npm, https://github.com/vercel-labs/tui , https://tui-sdk.dev |
| **Immediate mode.** `runApp({ view(frame) })` draws the whole screen from your state on each changed frame. `tui` diffs the screen, handles keys, paste, mouse, Unicode 17 widths. | package README, `dist/app/app.d.ts` |
| **No flexbox.** Layout is rectangle math: `split(rect, "rows", [-1, 1])`, `inset`, `center`. | `dist/app/frame.d.ts` |
| Components drawn each frame from state: `Listbox`, `Tabs`, `Table`, `Input`, `Textarea`, `Dialog`, `ScrollArea`; `definePrimitive` for new ones; `createMarkdown` + `drawLines`; `createFilter` / `findMatch` for search; `wrap`, `truncate`; canvas, charts, springs. | package README |
| Testing and agents: `createTestApp` (headless, press keys, read the screen); `tui/agent` MCP server (`snapshot`, `act`) for a running app. | package README |
| Runtime: `engines.node >=24`. Native binaries come from `scriptc` (Vercel Labs TS → native compiler, 0.5.0, needs clang): about 2 MB binary, about 2 ms start. | npm `tui`, npm `scriptc` |
| **Bun check (this investigation):** a `ScrollArea` reader with `createTestApp` passes under `bun test`; `bun build --compile` works (61 MB); in a pseudo-terminal the same file under compiled Bun, `bun` and `node` drew the same output. Whether `scriptc` can compile Effect code is unknown (not tested). | scratch spike |

## 4. Version pins and toolchain (part of the plan)

### 4.1 Pins

Pin exact versions (no caret) for every package below. The Effect UI, CLI and HTTP modules are unstable and can change in a minor release.

| Package | Pin | Why |
|---|---|---|
| `effect` | `4.2.0` | Core + `effect/ui`, `effect/cli`, `effect/http`, `effect/persistence` |
| `@effect/ui-opentui` | `4.2.0` | Terminal host. Released in lock-step with `effect`. |
| `@effect/platform-bun` | `4.2.0` | `BunRuntime.runMain`, file system, HTTP client |
| `@opentui/core` | `0.9.13` | Peer of the host is `^0.9.9`. 0.9.13 is the latest and was tested. |
| `typescript` (dev) | `5.9.3` | Tested version. Add it so CI can type-check. |
| `@effect/language-service` (dev, optional) | `0.87.5` | Editor diagnostics for Effect code |
| Bun | `1.3.14` or later, pinned in CI | Host requires Bun 1.3.14+ |

**Correction to the brief:** the packages are on npm as normal releases. No pkg.pr.new snapshot and no commit SHA is necessary. Use a pkg.pr.new snapshot only if a fix is merged upstream but not yet released; then pin its exact commit SHA in `package.json`, and replace it with the next npm release as soon as one exists.

### 4.2 What breaks when the versions move

- `effect` and `@effect/ui-opentui` share one release train. Upgrade them **together**, in one commit. A mismatched pair can fail at the type level or at runtime (the host imports `effect/ui` internals).
- Effect UI is unstable: a minor (4.3) can rename `Component.define` / `make` options, `$.evolve` / `$.run`, `UiSchema.TaggedEnum`, or `TestHost` helpers. Expect edits in every component and component test on such an upgrade.
- `@opentui/core` 0.x minors break APIs (0.3.3 removed 266 symbols). The host's peer range (`^0.9.9`) means 0.10 needs a new host release first. Do not bump `@opentui/core` alone.
- Effect minors carry breaking notes for unstable modules (4.2 changed `FileSystem.glob`, cookies, YAML). Read the "Upgrade notes" section of each release post before an upgrade.
- Upgrade procedure: one PR per upgrade; run `typecheck`, `bun test`, the CI smoke runs and one manual TUI session.

### 4.3 tsconfig

Required by Effect and Effect UI:

- `"strict": true` (already set).
- `"exactOptionalPropertyTypes": true`. Effect's docs and the Effect-TS/ui README ask for it. My spike type-checks with it on. Today's verbum code fails with it: 5 errors, all in `src/tui/reader/reader-screen.tsx` (optional `fg` / `attributes` props). That file is rewritten in Phase 4; fix or suppress until then.
- `"moduleResolution": "bundler"`, `"module": "ESNext"`, `"target": "ES2022"` or later (already set).
- `"allowImportingTsExtensions": true` only if you use `.ts` import suffixes (optional).
- Remove `"jsx"` and `"jsxImportSource"` at the end of Phase 4: Effect UI views use the `h` builder, not JSX.
- Optional: add the `@effect/language-service` plugin.

## 5. Target architecture

```mermaid
flowchart TB
  subgraph Drivers["Drivers (presentation)"]
    CLI["CLI: effect/cli Command tree<br/>verbum &lt;ref&gt; [--format] | vod | cache clear | (no args → TUI)"]
    TUI["TUI: Effect UI components on @effect/ui-opentui<br/>App (RouterStack) → Welcome, Reader (palette, chapter grid, pager, verse picker)"]
  end
  subgraph App["Application (Effect programs)"]
    UC["getPassage / getChapter / verseOfTheDay<br/>Effect&lt;Passage, AppError, BibleRepository | AppConfig&gt;"]
    CMD["UI Commands: FetchChapter, Quit<br/>(thin wrappers over use cases)"]
  end
  subgraph Domain["Domain (pure)"]
    D["Reference parser, BookId, suggestions, chapter counts,<br/>tagged errors, Schema types"]
  end
  subgraph Infra["Driven adapters (Layers)"]
    HAO["HelloAoBibleRepository.layer<br/>HttpClient + Schema decode"]
    CACHE["CachedBibleRepository.layer<br/>KeyValueStore on disk (~/.cache/verbum)"]
    CFG["AppConfig.layer<br/>Config: translation, cache dir"]
  end
  CLI --> UC
  TUI --> CMD --> UC
  UC --> D
  UC -. requires .-> Port["BibleRepository (Context.Service)"]
  CACHE -- implements --> Port
  CACHE -- delegates miss --> HAO
  HAO --> HTTP["FetchHttpClient / BunHttpClient"]
  Main["main.ts: Layer.mergeAll(...) → BunRuntime.runMain"] --> CLI
```

How the TUI consumes the Effect runtime: `OpenTuiHost.run(App, props)` returns an `Effect` whose requirements are the services that the components' Commands use (`BibleRepository`, `AppConfig`). `main.ts` provides one merged Layer and runs it with `BunRuntime.runMain`. The CLI and the TUI share the same Layer, so the cache and config are the same in both modes. `OpenTuiHost.run` owns the `CliRenderer`; Ctrl+C, an exit signal or `OpenTuiCommand.quit()` destroys it and closes the application Scope (which cancels in-flight fetches).

### 5.1 What replaces what

| Today | After the port |
|---|---|
| `Result<T,E>` + `Promise<Result<T,E>>` (house rules 1, 12) | Pure domain functions may keep a `Result` (Effect's own `Result` module). Every IO function returns `Effect<A, E, R>`. |
| Error unions with `kind` + `isRepoError` predicate (rule 5) | Tagged errors: `class NetworkError extends Data.TaggedError("NetworkError")<{ message: string }> {}`. Handle with `Effect.catchTag` / `Match.tag`. One exhaustive `Match` maps errors to exit codes. |
| `interface BibleRepository` + factory (rules 2, 3) | `class BibleRepository extends Context.Service<BibleRepository, { getChapter(...): Effect<Chapter, RepoError> }>()("verbum/BibleRepository") {}` plus `HelloAoBibleRepository.layer`. Tests use `Layer.succeed(BibleRepository, fake)`. |
| Use cases take `repo` as first argument | Use cases do `yield* BibleRepository`. The requirement shows in the type. |
| Zod schemas in `src/api/` (rule 4, ADR 0005) | `Schema` from `effect`, still only at the boundary. Remove Zod. The schema accepts `{ text, wordsOfJesus }` items. |
| `fetch` inside `try/catch` | `HttpClient.get(url)` + Schema decode of the JSON body, `Effect.timeout`, `Effect.retry(Schedule.exponential(...))`. |
| `DEFAULT_TRANSLATION_ID` constant | `AppConfig` service from `Config` (env `VERBUM_TRANSLATION`; later the preferences file). |
| No cache (ADR 0006 not built) | `CachedBibleRepository` layer over `KeyValueStore.layerFileSystem`. Use cases do not change. |
| `parseArgs` + hand-written dispatch | `effect/cli` `Command`: positional reference, `--format`, `vod`, `cache clear`, generated `--help`. |
| `withLoading` spinner (`setInterval`) | An Effect combinator: fork a spinner fiber, interrupt it in `Effect.ensuring`. Keep the TTY and `NO_COLOR` rules. |
| `tuiDriver` + React `App` + `useKeyboard` switch | `OpenTuiHost.run(App, {})`. Keys as `OpenTuiSubscription.shortcuts([...])` per state. `q` → `OpenTuiCommand.quit()`. Keep the TTY and minimum-size checks as a guard before `run`. |
| `readerReducer` (27 actions, 4 state kinds) | `Reader` component: `message` = `UiSchema.TaggedEnum` with the same actions, `model` = the same state union as a `Schema`, `update` = the same transitions. |
| `usePassageFetch` (`useEffect` + `cancelled` flag) | Command `FetchChapter` → `PassageFetched` / `FetchFailed`. The instance Scope cancels it. |
| Spinner frame `useState` + `setInterval` in the screen | A Subscription (timer) active only while the model is `loading`. |
| `index.tsx` branches on `argv.length` | `main.ts` runs the root CLI `Command`; with no reference it runs the TUI. |

### 5.2 Rules and ADRs

- Write **ADR 0011 "Adopt Effect 4 and Effect UI"**. It supersedes ADR 0010 and amends ADR 0005 (Schema instead of Zod) and ADR 0001 (OpenTUI 0.9 through the Effect UI host; React removed).
- House rules to change: 1 and 12 (Effect instead of `Promise<Result>` for IO), 2 (allow `class` for `Context.Service`, tagged errors, `Command.Service`), 5 (`_tag` instead of `kind`), 8 (`useReducer` → Effect UI `update`). Rules 3, 4, 6, 11, 13, 14 stay.

## 6. Migration phases

Each phase is one PR, ships a working binary and keeps CI green. Effort: S ≤ 1 evening, M = 2–4 evenings, L = 1–2 weeks of evenings.

### Phase 0 — Healthy baseline (S)

- Fix the schema: accept `{ text, wordsOfJesus? }` content items and join their text. Refresh the John 3 fixture from the live API. Add a test that fails on the old schema.
- Bump `@opentui/core` and `@opentui/react` to `0.9.13` (verified in §2.5).
- Add `typescript@5.9.3` as a dev dependency and a `typecheck` script; run it in CI. Pin Bun in CI to 1.3.14+.
- Decide on PR #16 (decision D3).
- Fix the README status line.
- Tests: the existing 240 + the new schema test. CI smoke passes again.

### Phase 1 — Effect core and the repository port (M)

- Add `effect@4.2.0` and `@effect/platform-bun@4.2.0` (exact pins). Turn on `exactOptionalPropertyTypes` (fix or suppress the 5 known errors in `reader-screen.tsx`).
- Define tagged errors, the `BibleRepository` service and `AppConfig`.
- Port `HelloAoBibleRepository` to `HttpClient` + `Schema`. Remove Zod.
- Port `getPassage` / `getChapter` to `Effect.gen`. Add a temporary promise bridge (one `ManagedRuntime` with the app Layer, `runtime.runPromise(...)`) so the React TUI and the old CLI keep working unchanged.
- Tests: port use-case and adapter tests to Effect with test Layers (`Layer.succeed`, an in-memory HTTP client). Domain tests stay as they are. Runner: `bun test` + `Effect.runPromise` (decision D5).
- Rewrite: `src/api/*`, `src/application/*`, `src/domain/errors.ts`, `src/domain/result.ts`. Keep: the rest of the domain.

### Phase 2 — CLI on `effect/cli` (M)

- Replace `run.ts` / `vod.ts` with an `effect/cli` `Command`: `verbum <reference...>`, `verbum vod`, `--format text|json|markdown` (the roadmap promise), `--help`, `--version`.
- Keep the exit-code contract: 0 OK, 1 repository error, 2 parse error, mapped in one place.
- Port `withLoading` to an Effect combinator; keep the ANSI and `NO_COLOR` logic as pure functions.
- `main.ts` builds the Layer once and calls `BunRuntime.runMain`. With no arguments it still starts the React TUI through the bridge.
- Tests: call the command handler with test Layers; assert stdout, stderr and exit code. The CI smoke steps stay as they are.

### Phase 3 — Filesystem cache (S–M)

- Build ADR 0006 as a Layer: `CachedBibleRepository` wraps `HelloAoBibleRepository` with `KeyValueStore.layerFileSystem` under the user cache directory (`UserDirectories`). Add `verbum cache clear`.
- Tests: hit, miss, corrupt entry (decode failure → refetch), with `KeyValueStore.layerMemory`.

### Phase 4 — TUI on Effect UI + `@effect/ui-opentui` (L)

Add `@effect/ui-opentui@4.2.0`. Do the work in 3 slices; each one ships.

1. **Shell and welcome screen.** A root `App` component with `RouterStack` (routes: welcome, reader). `OpenTuiHost.run(App, ...)` provided with the app Layer. Quit shortcut. The TTY and size guard run before `run`. Until slice 3 lands, the reader route can still exit to the old React reader, or this slice stays on a branch until slice 2 is ready (the hosts do not share one renderer).
2. **Reader model and update.** Port `ReaderState` to a `Schema` model and `ReaderAction` to `UiSchema.TaggedEnum` messages. Port the 1,012 lines of reducer tests to `update` tests first (test-first); then move the 27 transitions one by one.
3. **Reader view, keys and fetch.** Port the view (`box` with title and bottom title, the 70-column page, the chapter grid, the verse picker, the spinner). Replace the `useKeyboard` switch with `shortcuts` per state. Replace `usePassageFetch` with the `FetchChapter` Command. Remove React, `@opentui/react`, JSX settings and the promise bridge.

- Tests: `TestHost` + `TestOpenTuiEvents` for key flows (no FFI); `OpenTuiPlay` for typing in the palette and focus; `OpenTuiTest` frame snapshots for the reader page (FFI, runs under Bun). This closes today's 13 % coverage gap on the screen.
- Gate after slice 1: if the host blocks the work (missing widget, a host bug, API churn), file the bug upstream and decide whether to wait, patch, or fall back to option (a) in §9.

### Phase 5 — Translations and preferences (M)

- Port or rebuild PR #16 (translation picker) on the new stack: `getTranslations` on the service, a picker component (`select` with a filter), a persistent indicator.
- Build ADR 0008 v1: `PreferencesStore` service (last position, default translation, favorites) as JSON through `KeyValueStore`.

### Phase 6 — Clean-up (S)

- Update `docs/architecture.md`, house rules, the ADR index and the README stack table.
- Remove dead code. Compare binary size and cold start of `verbum john 3:16` with today (67 MB).

### 6.1 Rewrite vs keep

| Keep as-is (pure) | Port (same logic, new plumbing) | Rewrite |
|---|---|---|
| Reference parser, book aliases, `BookId`, book suggestions, chapter counts, verse-of-the-day picker and its 365-entry pool, ANSI color rules, domain tests | Use cases, repository adapter, reducer transitions (as `update`), reducer tests, exit-code contract, spinner | Entry point, CLI dispatch, React screens and hooks, `tui-driver`, schemas (Zod → Schema) |

### 6.2 Effort and risk per phase

| Phase | Effort | Risk |
|---|---|---|
| 0 Healthy baseline | S | Low |
| 1 Effect core + port | M | Low–medium (v4 learning curve) |
| 2 CLI on `effect/cli` | M | Medium (`effect/cli` unstable) |
| 3 Cache layer | S–M | Low |
| 4 TUI on Effect UI | L | **High** (host published 2026-12-02, unstable API) |
| 5 Translations + preferences | M | Medium |
| 6 Clean-up | S | Low |

Total: about 4–6 weeks of evenings for one person. Phases 0–3 (about 1.5–2 weeks) deliver most of the Effect value at low risk.

## 7. Risks

1. **Unstable APIs.** `effect/ui`, `@effect/ui-opentui`, `effect/cli` and `effect/http` can change in a minor release. Mitigation: exact pins (§4.1), one upgrade PR at a time (§4.2), small TUI slices.
2. **Very new host.** Few users and two examples. Expect bugs. Mitigation: the spike already type-checks, tests, compiles and renders under Bun; report bugs upstream.
3. **Runtime floor.** Bun 1.3.14+ (or Node 26.4+ with `--experimental-ffi`). Pin Bun in CI.
4. **Binary size and start-up.** Today 67 MB; the Effect UI spike is 75 MB. Measure cold start before and after.
5. **Rules churn.** ADR 0010 and house rules 1, 2, 5, 12 conflict with idiomatic Effect. Write ADR 0011 first.
6. **Upstream API drift.** The helloao API already changed once without notice. Add a scheduled CI smoke run (for example weekly) against the real API.
7. **Learning cost.** Effect v4 and Effect UI at the same time is a lot. Phases 1–3 teach the core before the UI.

## 8. Decisions for Ivan

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Port in place or restart fresh | port in place / new repo | Port in place (see §9.4) |
| D2 | TUI target | **decided 2026-12-06:** Effect UI + `@effect/ui-opentui` | — |
| D3 | PR #16 (translation picker) | merge in Phase 0 / close and rebuild in Phase 5 | Merge in Phase 0 if it rebases cleanly; its tests port over |
| D4 | Error shape | `_tag` tagged errors everywhere / keep `kind` unions in the pure domain | `_tag` everywhere, one convention |
| D5 | Test runner | `bun test` + `Effect.runPromise` / `@effect/vitest` | `bun test` (fast, FFI works for `OpenTuiTest`, no new tool) |
| D6 | Storage | cache + JSON prefs on `KeyValueStore` / SQLite now (`effect/sql`) | `KeyValueStore` now; SQLite at roadmap v4 |
| D7 | Version policy | exact pins / caret ranges | Exact pins while the UI modules are unstable |
| D8 | Runtime | Bun / Node 26.4+ with `--experimental-ffi` | Bun (no flag, `bun build --compile` already in place) |
| D9 | Process | **closed:** the port was tracked with ODD, one feature document for all phases. OpenSpec was removed later. | — |
| D10 | Phase 0 now, independent of the port | yes / fold into Phase 1 | Yes: user-visible bug and broken CI |

## 9. Alternatives (short)

### 9.1 (a) Effect core + OpenTUI React (or Solid), Effect inside

Keep the React screens and `useReducer`; Effect runs the use cases, adapters and CLI, and the TUI calls them through a `ManagedRuntime` or `@effect/atom-react@4.2.0`. This is the cheapest path (Phases 0–3 plus a small bridge, about M) and uses mature renderer bindings. The cost is two runtimes in one app: React owns scheduling and cancellation in the TUI, so Effect's scopes stop at the edge, and screen tests stay thin. `@effect/atom-react` imports `react-dom/server` in one module, which adds weight to the binary. It stays the fall-back if the Effect UI host blocks Phase 4; Phases 0–3 are identical in both paths.

### 9.2 (b) Effect core + Vercel Labs `tui`

An immediate-mode library with good parts for verbum (`ScrollArea`, `Listbox`, `Input`, `createFilter` for search, `createMarkdown`, `createTestApp`, an MCP agent server) and very fast native binaries through `scriptc`. Against it for this port: it is 2 days old and explicitly unstable; layout is rectangle math, not flexbox, so the centered 70-column page and grids are drawn by hand; its home runtime is Node 24 + `scriptc`, and the small fast binary needs `scriptc`, which may not compile Effect (unknown). Under Bun it works as a plain library (checked). Moving here means a second TUI rewrite and gives up the first-party Effect UI host. Effort: L for the TUI, plus runtime risk. Verdict: **stay on OpenTUI**; watch `tui` and keep the domain and application layers free of TUI types, so a later switch touches only the TUI driver.

### 9.3 (d) Stretch: Effect UI with a custom host over `tui`

Feasible on paper: Effect UI's renderer talks only to a public `Host<Node>` interface (about 12 required members: `createElement`, `createText`, `setText`, `setAttr`, `setProp`, `insertBefore`, `remove`, `parentOf`, `nextOf`, `setEvents`, `elements`, `controlled`, `runsMounts`). The catch: `tui` is immediate mode, with no retained node tree, no layout engine and no element focus model to map onto. A host would need its own retained tree, a flexbox engine (for example Yoga), a per-frame draw walk over the tree with `tui` primitives, focus and key routing to handlers, an element vocabulary module, Subscriptions (keys, resize), Commands (quit, focus, scroll) and test harnesses. The official OpenTUI host is about 4,150 lines **and** gets layout, focus and widgets from OpenTUI's retained tree for free. A `tui` host is realistically 4,000–6,000 lines: **XL, several weeks to months of evenings**, on two APIs that both change. It is a fun yak shave, not a verbum feature. Keep it as an optional later side project, only after Phase 6, and only if `tui` stabilizes.

### 9.4 Restart fresh instead of porting

A new repo from `bun create` with Effect 4 + `@effect/ui-opentui`, copying only the pure domain and the verse-pool data. For: no bridge, no mixed period, no house-rule fight; the app is small. Against: the value of verbum is the domain and the 240 tests (1,012 lines of reducer tests pin fixed UX bugs such as the chapter-phase edit bug from PR #15), plus the ADR trail and the records of past changes; a restart copies most of that anyway and has no working reader until the end. **Recommendation: port in place.** Re-check at the end of Phase 1: if the bridge and old layout cost more than they save, switch to a fresh layout then.

## 10. Sources

- Effect 4.2 release notes: https://effect.website/blog/releases/effect/42
- Effect UI announcement: https://effect.website/blog/effect-ui
- Effect UI walkthrough: https://ui.effect.website/
- `@effect/ui-opentui` API reference: https://effect.website/docs/v4/api/ui-opentui
- Effect releases (`@effect/ui-opentui@4.2.0`, PR #11180): https://github.com/Effect-TS/effect/releases
- Effect UI repository and examples (`snake-tui`, `routing-tui`): https://github.com/Effect-TS/ui
- OpenTUI releases: https://opentui.com/docs/releases/
- OpenTUI React bindings: https://opentui.com/docs/bindings/react/
- opencode TUI (OpenTUI + Solid, renderer in an Effect scope): https://zread.ai/anomalyco/opencode/19-tui-with-opentui-and-solidjs
- Vercel Labs `tui`: https://github.com/vercel-labs/tui , https://tui-sdk.dev , https://www.npmjs.com/package/tui
- `scriptc`: https://www.npmjs.com/package/scriptc , https://scriptc.dev
- Community proposal, OpenTUI + Effect: https://github.com/overengineeringstudio/effect-utils/issues/35
- npm registry data (`npm view`, `npm pack`) for `effect`, `@effect/*`, `@opentui/*`, `tui`, read on 2026-12-06
- Verbum open PR #16: https://github.com/ivanmaierg/verbum/pull/16

## 11. Architecture addendum: ideas from opencode and T3 Chat (2026-12-06)

Ivan's request (verbatim): "de yapa mejora la arqutiectura del sistema. inspirate en opencode/t3chat". Phases 0–4 are done (#17 to #21). This section says what to take from each project, what to refuse, and how the remaining phases change.

### 11.1 What the two projects do

**opencode** (anomalyco/opencode, Bun + Effect 4 + OpenTUI/Solid):

- **Brain and clients are separate.** A `core` package owns sessions, tools and config. A `server` exposes it over HTTP. A `protocol` package is the public contract. TUI, desktop, web and SDK are thin clients.
- **Strict dependency direction.** Client code may import the protocol but never `core` or `server` directly. The rule keeps clients thin and the contract stable.
- **Typed services.** Core services are Effect services. The renderer runs inside an `Effect.acquireRelease` scope.
- **Other parts:** an event bus streams changes to every client; persistence is SQLite through Drizzle.
- Sources: https://zread.ai/anomalyco/opencode/18-server-protocol-and-sdk , https://opencode.ai/docs/build/sdk/ , https://zread.ai/anomalyco/opencode/19-tui-with-opentui-and-solidjs

**T3 Chat** (closed source; what is public):

- **Local first.** Data lives in a local store (Dexie/IndexedDB, plus Convex with a local cache). The UI reads it first, so lists render with no spinner, and the server syncs behind it.
- **Client-side navigation and early feedback.** Navigation happens without server round trips, and the UI reacts at once.
- **Honest about staleness.** Theo shows stale data faded until the server confirms it, so the UI does not claim more certainty than it has.
- Sources: https://grokipedia.com/page/T3_Chat (architecture section), https://finance.biggo.com/podcast/971378effad6e8e4 (Theo on the local cache and faded stale data).

### 11.2 Decisions: take, adapt, refuse

| Idea | Verdict | Why (one line) |
|---|---|---|
| A headless **core API** that every client drives (opencode `core` + `protocol`) | **Take** | verbum already has 2 clients (CLI, TUI), and the roadmap has 2 more (an MCP server at v11, maybe web). One typed core boundary makes each new client a thin adapter. |
| **Dependency direction rule:** clients import only `src/core`, never adapters (opencode) | **Take** | It is cheap to check with a test, and it keeps the hexagon honest as the code grows. |
| Core API as **Schemas** (opencode `protocol`) | **Take, small** | Request and response types as Effect Schemas let a later RPC/MCP surface reuse them without a rewrite. |
| A separate **server process / daemon** with HTTP (opencode `server`) | **Refuse for now** | One local user and one process: a daemon adds start, stop and port management for no gain. The core boundary keeps the door open (`effect/rpc` over stdio for the v11 MCP server). |
| **Event bus / SSE** to clients (opencode) | **Refuse** | Nothing in verbum changes while you read; there are no long jobs to stream. |
| **SQLite via an ORM** now (opencode) | **Refuse for now** | ADR 0008 already puts SQLite at roadmap v4 (search). JSON and KeyValueStore cover v1–v3. |
| **Local-first reads** (T3 Chat) | **Already done** | Phase 3: the disk cache serves every chapter read once, offline. |
| **Instant navigation by prefetch** (T3 Chat: data is local before you ask) | **Take** | When a chapter opens, warm the previous and next chapters in the background, so `n` and `p` feel instant. |
| **In-memory layer above the disk cache** (T3 Chat: render from local memory) | **Take, small** | It makes repeat views within a session free (no disk read, no JSON parse). It is cheap with Effect `Cache`. |
| **Background revalidation / sync** of cached chapters (T3 Chat) | **Refuse** | Bible text never changes; `CACHE_VERSION` already handles a parser change. |
| **Show stale data faded while refreshing** (T3 Chat) | **Refuse** | Nothing is ever stale here (see the line above). The nearest case is keeping the old chapter dimmed during a load instead of a spinner, and that is a UX choice for Ivan (§11.4). |
| **Download a whole translation for offline use** (local-first, ADR 0006 `verbum sync`) | **Optional later** | It is useful on a plane, but it costs about 1,189 requests per translation. Worth it only if Ivan wants it. |
| **Remember state between runs** (T3 Chat keeps the sidebar local) | **Take, minimal** | Remember the last chosen translation (decided: option A). Reopening at the last position is a UX question (§11.4). |
| **Plugins** (opencode) | **Refuse** | The roadmap rules plugins out until real users ask. |

### 11.3 Target shape after the addendum

```mermaid
flowchart LR
  subgraph Clients["Clients (thin)"]
    CLI["CLI — effect/cli"]
    TUI["TUI — Effect UI on @effect/ui-opentui"]
    MCP["MCP server (roadmap v11, later)"]
  end
  subgraph Core["src/core — the only API clients import"]
    V["Verbum service<br/>readPassage · readChapter · verseOfTheDay<br/>listTranslations · prefetch · cache"]
    P["protocol: Schemas for requests,<br/>responses and errors"]
  end
  subgraph Inside["Behind the core (clients never import)"]
    UC["use cases (application)"]
    MEM["in-memory chapter cache (Effect Cache)"]
    DISK["disk cache (KeyValueStore)"]
    API["helloao adapter (HttpClient)"]
  end
  CLI --> V
  TUI --> V
  MCP -.-> V
  V --> UC --> MEM --> DISK --> API
```

- **`src/core/`** holds the `Verbum` service (a `Context.Service`) and its Layer, plus `protocol.ts` (Schemas). It is the only module that `src/cli/` and `src/tui/` may import (besides pure domain types and render helpers).
- The **TUI `FetchChapter` Command** calls `Verbum.readChapter`. The **CLI handlers** call `Verbum.readPassage` and `Verbum.verseOfTheDay`.
- **Prefetch** is `Verbum.prefetchAround(ref)`: a fire-and-forget fiber that warms chapter − 1 and chapter + 1 in the memory and disk caches. Its errors are ignored.
- **The read path** is memory → disk → network. A cold `n` is one network call, as today; a warmed `n` costs nothing.

### 11.4 Open UX questions for Ivan (not built until answered)

1. While a chapter that is not cached loads, keep the current text on screen dimmed (T3-style) instead of the spinner?
2. Reopen the TUI at the last position instead of the welcome screen?
3. Add `verbum sync <translation>` to download a translation for offline use?

### 11.5 What changes in the phases

| Phase | Before | After |
|---|---|---|
| 0–4 | done (#17–#21) | unchanged |
| **5** | translations + preferences | **Core API boundary** (new): `src/core/` with the `Verbum` service and protocol Schemas; CLI and TUI depend only on it; a test enforces the import rule. Size M. |
| **6** | docs cleanup | **Instant navigation** (new): an in-memory chapter cache above the disk cache, plus prefetch of the neighbor chapters after each load. Size S–M. |
| **7** | — | **Translations** (port of PR #16 on top of the core API) + **remember the last translation** (option A). Size M–L. |
| **8** | — | Docs cleanup (the old Phase 6). Size S. |
| later | — | Optional: the §11.4 items, `verbum sync`, the MCP server over the core (roadmap v11). |

Tasks stay one PR per phase, chained, with tests and docs in each.

## 12. Delivery record (2026-12-06)

| Phase | What | PR | State |
|---|---|---|---|
| 0 | Healthy baseline: API red-letter bug, OpenTUI 0.9.13, typecheck in CI | [#17](https://github.com/ivanmaierg/verbum/pull/17) | merged |
| 1 | Effect core: services, tagged errors, Schema, Zod removed | [#23](https://github.com/ivanmaierg/verbum/pull/23) (was #18) | merged |
| 2 | CLI on `effect/cli`, `--format` | [#19](https://github.com/ivanmaierg/verbum/pull/19) | merged |
| 3 | Disk cache, `verbum cache clear` | [#20](https://github.com/ivanmaierg/verbum/pull/20) | merged |
| 4 | TUI on Effect UI + `@effect/ui-opentui`, React removed | [#21](https://github.com/ivanmaierg/verbum/pull/21) | merged |
| 5 | Core API (`Verbum`), import rule (§11) | [#24](https://github.com/ivanmaierg/verbum/pull/24) (was #22) | open |
| 6 | Instant navigation: memory cache + prefetch (§11) | [#25](https://github.com/ivanmaierg/verbum/pull/25) | open |
| 7 | Translation picker (port of #16) | [#26](https://github.com/ivanmaierg/verbum/pull/26) | open |
| 8 | Reopen where you left off; dimmed page while loading | [#27](https://github.com/ivanmaierg/verbum/pull/27) | open |
| 9 | `verbum sync <translation>` | [#28](https://github.com/ivanmaierg/verbum/pull/28) | open |
| 10 | Docs cleanup | this PR | open |

Ivan's decisions (2026-12-06): Effect + Effect UI + `@effect/ui-opentui` (§8 D2); remember the last translation and position (option B); keep the page dimmed while loading; build `verbum sync`; close #16 once #26 is merged.

Known follow-ups:

- Done: `ReaderState`, `ReaderAction` and the dimmed page have full Schemas (`src/tui/reader/reader-state.ts`); the types derive from them.
- Done: favorite translations (roadmap v1). They live in `preferences.json` (ADR 0008); the picker lists them first with a ★, and `Tab` toggles one.
- The binary is about 76 MB (Bun runtime embedded); CLI start-up is about 0.1 s because the TUI loads lazily.

## Appendix: spikes run for this plan (scratch only, not in the repo)

| Spike | Result |
|---|---|
| Current verbum on `@opentui/*` 0.9.13 | tsc 0 errors, 240 tests pass, compile OK (76 MB), TUI renders and quits in a pseudo-terminal |
| Effect UI counter (`effect` 4.2.0, `@effect/ui-opentui` 4.2.0, `@effect/platform-bun` 4.2.0, `@opentui/core` 0.9.13, Bun 1.3.14) | tsc strict + `exactOptionalPropertyTypes`: 0 errors; `TestHost` + `TestOpenTuiEvents` test passes (count 0 → 2); compile OK (75 MB); binary draws the bordered box and exits 0. A key press through the pseudo-terminal did not show in the captured frame (not investigated; the update logic is covered by the headless test). |
| `tui` 0.2.1 `ScrollArea` reader | `createTestApp` test passes under `bun test`; compile OK (61 MB); same pseudo-terminal output under compiled Bun, `bun` and `node`. My `q` handler did not stop the app in any of the 3 runtimes (my spike's bug, not a Bun issue). |
| Live API check | `GET /api/BSB/JHN/3.json`: 6 of 36 verses use `{ text, wordsOfJesus }` items, which the current schema drops |
