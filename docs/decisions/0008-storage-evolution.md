# 0008 — Storage evolution: JSON now, SQLite at v4

- Status: accepted (PreferencesStore built 2026-12-06, see the update)
- Date: 2026-05-09

> **Update (2026-12-06, Effect port phase 8).** `PreferencesStore` is built as an Effect service (`src/application/ports/preferences-store.ts`) with a JSON file adapter (`src/api/json-preferences-store.ts`). What it stores follows Ivan's choice (option B): the **last reading session** — book, chapter, the verse at the cursor, and the translation (id and name). The TUI reopens there instead of the welcome screen.
>
> - **Location:** `preferences.json` in the platform config directory: `~/Library/Application Support/verbum` on macOS, `$XDG_CONFIG_HOME/verbum` or `~/.config/verbum` on Linux. `VERBUM_CONFIG_DIR` overrides it. It is separate from the chapter cache, so `verbum cache clear` keeps the session.
> - **Format:** `{ "version": 1, "session": { ref, translationId, translationName } }`, decoded with Effect Schema. A missing, corrupt or unknown-version file means "no session"; the next save replaces it.
> - **Failure:** saving never fails the app. Without a usable config directory, the session lasts one run (in memory).
> - **Favorites (added 2026-12-06, follow-up of the port):** the same file holds `favorites`, a list of translation ids. Format: `{ "version": 1, "session"?: { ... }, "favorites"?: ["ENGWEBP", ...] }`; both keys are optional, so a file from before favorites still loads. Each save reads the file, changes its own key and writes it back, one save at a time, so a session save never drops the favorites and the other way round. The picker shows favorites first with a ★; `Tab` toggles one.
> - **Hardening (2026-12-06, review of PR #31):** each key decodes on its own. A bad `session` does not lose the favorites, and a bad `favorites` value does not lose the session; a save replaces only its own key and writes every other key back as it was read. Favorite entries that are not non-empty strings are dropped. Only a missing file reads as empty: a file that exists but cannot be read is never overwritten, and the save fails with `PreferencesError` (the app ignores it). A save writes a temporary file and renames it over `preferences.json`, so a crash mid-write leaves the old file whole. A favorite is saved as one change (add or remove one id) applied to the file as it is now, re-read inside the lock, so two running verbum processes do not erase each other. Across processes the only window is the moment between that read and the rename. In the TUI, session and favorite saves run one at a time in the order they were made, so a slow earlier save never lands after a newer one. A symlinked `preferences.json` (for example into a dotfiles repository) stays a link: the save resolves the real path, writes next to it and keeps the file's permission bits. A save that fails leaves a debug log entry; set `VERBUM_DEBUG_LOG=<file>` to append those entries to a file (nothing is logged to the terminal).
> - **Not stored yet:** bookmarks and history (v2).

## Context

Multiple persistence stores are planned across the roadmap:

- **v1** — `PreferencesStore` (last position, default translation, favorite translations)
- **v2** — `BookmarkStore`, `HistoryStore`
- **v4** — `SearchIndex` (requires FTS5)
- **v7** — `NoteStore` (relational queries are valuable here)

Initial instinct was "use SQLite from v2 onward — v4 needs it anyway." That instinct violated one of our core rules: **don't add abstractions beyond what the task requires**.

## Decision

**Use JSON for v1-v3. Migrate to SQLite when v4 lands.**

| Store | v1-v3 | v4+ |
|---|---|---|
| `PreferencesStore` | JSON | JSON (stays — no reason to move) |
| `BookmarkStore` (v2) | JSON | SQLite |
| `HistoryStore` (v2) | JSON | SQLite |
| `SearchIndex` (v4) | — | SQLite FTS5 |
| `NoteStore` (v7) | — | SQLite |

Storage location:

- `~/.config/verbum/preferences.json` — preferences (always JSON)
- `~/.local/share/verbum/bookmarks.json` — bookmarks in v2-v3
- `~/.local/share/verbum/history.json` — history in v2-v3
- `~/.local/share/verbum/data.db` — SQLite database from v4 onward (replaces the JSONs above; FTS5 index, notes, bookmarks, history all live in separate tables)

### Migration at v4

When v4 lands, `BookmarkStore` and `HistoryStore` adapters swap from JSON to SQLite. The migration is contained:

1. Read existing JSON files
2. Write rows to new SQLite tables
3. Atomic swap (rename JSON → `.bak`, activate SQLite)
4. Verify, then delete `.bak`

Estimated implementation: ~50 lines, run-once on first v4 launch. Hexagonal architecture means **use cases don't notice** — the port stays the same, only the adapter swaps.

## Alternatives considered

| Option | Why rejected |
|---|---|
| SQLite from v2 | Forward-engineering; violates "don't add abstractions beyond what the task requires"; introduces schema migration concerns before they pay off |
| JSON forever | v4 search needs FTS5; doing full-text search across thousands of cached chapters with `Array.filter` is a non-starter |
| Multiple SQLite databases (one per store) | More files to manage, no benefit over a single DB with separate tables |
| In-process embedded store (e.g. lowdb, conf) | Adds a dependency for what `JSON.parse` + `Bun.file` already does in 5 lines |

## Consequences

- **Good:** v1-v3 stays radically simple; bookmark file is human-readable and grep-friendly; migration is one contained change at v4; no schema migrations to manage in v2-v3
- **Trade-off:** one-time migration cost at v4 (~50 lines); no rich queries on bookmarks until v4, but `Array.filter` covers what v2 needs (list, filter by book/translation/date)
- **Revisit when:**
  - Bookmarks scale to 100k+ entries (extremely unlikely for a single user)
  - Users start asking for query-driven bookmark views before v4
  - JSON file size on disk becomes a real concern (won't happen at human scale)
