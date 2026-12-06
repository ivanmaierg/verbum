# Architecture

`verbum` is a TUI + CLI Bible reader built on **Hexagonal (Ports & Adapters)** with a **Screaming** top-level structure. The architecture isolates pure domain logic from any framework, runtime, or external service so that swapping the API, rewriting the TUI, or adding new consumers (web, server) is contained — never a redesign.

## Dependency rule

Arrows point inward. The domain knows nothing about HTTP, OpenTUI, the filesystem, or any framework. Infrastructure depends on the domain (it implements its ports). Presentation depends on the application. **Never** the reverse.

## Layers

Since the Effect port (ADR 0011, plan §11) the drivers reach the inside through one headless **core API**, `src/core` (the `Verbum` service and its protocol Schemas). This is opencode's client/core split: every client (CLI, TUI, later an MCP server) is a thin adapter over the same core.

```
┌──────────────────────────────────────────────────────┐
│ CLIENTS (drivers)              src/cli  •  src/tui   │
│   CLI (effect/cli)  •  TUI (Effect UI on OpenTUI)    │
└─────────────────────┬────────────────────────────────┘
                      │ imports only @/core and @/domain
                      ▼
┌──────────────────────────────────────────────────────┐
│ CORE API                                   src/core  │
│   Verbum: readPassage · readChapter · verseOfTheDay  │
│           cacheLocation · clearCache                 │
│   protocol: Reference / Passage / error Schemas      │
└─────────────────────┬────────────────────────────────┘
                      │ runs use cases
                      ▼
┌──────────────────────────────────────────────────────┐
│ APPLICATION (use cases + ports)     src/application  │
│   getPassage · getChapter · pickVerseForDate         │
│   BibleRepository (port, an Effect service)          │
└─────────────────────┬────────────────────────────────┘
                      │ depends on PORTS only
                      ▼
┌──────────────────────────────────────────────────────┐
│ DOMAIN (the heart)                       src/domain  │
│   Reference, Passage, Verse, BookId, error unions    │
│   Pure. Zero IO.                                     │
└──────────────────────────────────────────────────────┘
                      ▲ implements ports
┌─────────────────────┴────────────────────────────────┐
│ INFRASTRUCTURE (driven adapters)            src/api  │
│   reads: memory → disk → network                     │
│   MemoryCachedBibleRepository (Effect Cache, 200)    │
│   CachedBibleRepository (KeyValueStore on disk)      │
│   HelloAoBibleRepository (HttpClient + Schema)       │
└──────────────────────────────────────────────────────┘
  src/runtime (AppLayer) wires it all; only src/index.ts imports it.
```

**Instant navigation (plan §11):** `Verbum.readChapter` warms the chapters before and after in the background (inside the book), so `n` / `p` in the TUI usually find the chapter in memory. One-shot CLI reads do not prefetch.

**Import rule (house rule 15):** `src/cli` and `src/tui` import `@/core` and the pure `@/domain`, never `@/application`, `@/api` or `@/runtime`. `src/core/import-rule.test.ts` enforces it.

## Tech stack

| Layer | Technology |
|---|---|
| Runtime | Bun 1.3.14+ |
| Language | TypeScript (strict, `exactOptionalPropertyTypes`) |
| Effects | Effect 4: services, Layers, typed errors (ADR 0011) |
| CLI | `effect/cli` |
| TUI | Effect UI (`effect/ui`) on `@effect/ui-opentui` + `@opentui/core` |
| Validation | Effect Schema, at the API and storage boundaries only |
| Data source | Free Use Bible API (`https://bible.helloao.org`) |
| Distribution | `bun build --compile` → standalone binary |

Exact versions and the upgrade procedure: [NOTES-versions.md](NOTES-versions.md).

## Ports

| Port | Responsibility | Adapter |
|---|---|---|
| `BibleRepository` | `getChapter`, `getTranslations`, `getBooks` | `HelloAoBibleRepository` (HttpClient + Schema), wrapped by `CachedBibleRepository` (disk) and `MemoryCachedBibleRepository` |
| `ChapterCache` | Where the cache lives; clear it | KeyValueStore on disk (ADR 0006) |
| `PreferencesStore` | The last reading session (chapter, verse, translation) | JSON file in the config directory (ADR 0008) |

## Domain model

| Type | Kind | Notes |
|---|---|---|
| `Reference` | Value object | `{ book: BookId, chapter, verses: { start, end } }` — parsed from "john 3:16" |
| `BookId` | Branded string | Built only by `makeBookId` (rule 6) — e.g. `"GEN"`, `"JHN"` |
| `Passage` / `Chapter` | Aggregates | The verses a reference resolves to / a whole chapter |
| `Translation` | Value object | `{ id, name, language, languageEnglishName, textDirection }` |
| `ParseError`, `RepoError`, … | Schema tagged unions | Discriminated by `_tag` (rule 5) |
| `parseReference` | Pure function | `string → Result<Reference, ParseError>` |

## Folder layout

```
src/
├── index.ts         # entry — CLI or TUI; the only importer of runtime/
├── domain/          # pure logic and value Schemas — zero IO
├── application/     # use cases and ports (Effect services)
├── core/            # the Verbum service + protocol Schemas — what clients use
├── api/             # adapters: helloao HTTP, disk/memory caches, preferences file
├── runtime/         # AppLayer — wires adapters, cache and config directories
├── cli/             # effect/cli command tree, rendering, spinner
├── tui/             # Effect UI app (app/), reader reducer and text helpers (reader/)
└── testing/         # stub Layers and helpers for tests
```

## Dual-mode entry

- `verbum` (no args) → the TUI (it reopens the last session)
- `verbum <reference>` / `vod` / `sync` / `cache clear` → the CLI

Both drive the same core (`Verbum`). Only the presentation differs.

## Boundary discipline (Schema)

Effect Schemas decode untrusted JSON (the API, the cache files, the preferences file) at the boundary. Domain and application code see plain TypeScript types. A decode failure becomes a typed error (`SchemaMismatch`) or, for local files, a cache miss / "no session".
