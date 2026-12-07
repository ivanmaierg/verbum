# User Flow

How users interact with `verbum` — the journeys, the modes, the navigation model. This doc bridges architecture (what the system *is*) and UI (what users *see*). Detailed visual mockups live in `ui-sketches.md` (separate doc).

## TL;DR

- **Two modes from one binary.** `verbum <ref>` for one-shot output; `verbum` for the TUI.
- **Routing rule: only verse-level references go one-shot CLI.** Everything else opens the TUI.
- **Command palette (`Ctrl+K`) is the spine of the TUI.** Type anything — book name, reference, action — fuzzy-filtered, Enter to dispatch.
- **Shell completion** (`verbum <TAB>`) covers the CLI side. Users should never type a book name in full anywhere.

## The TUI as built (2026-12-06)

The rest of this doc describes the target flow. Parts of it are not built yet. This section says what the TUI does today, with the names of the visual identity ([ADR 0012](decisions/0012-visual-identity-shell-and-ghost.md), sketches in [ui-sketches.md](ui-sketches.md)).

**Screens**

| Screen | When | What it shows |
|---|---|---|
| Welcome | `verbum` with no saved session | The inscription `VERBVM`, the incipit of John, a reference prompt. Type a reference and press Enter. |
| Reading | A reference was opened, or `verbum` with a saved session | The frieze (Latin book name, Roman chapter, genre, translation), the verses, the HUD (position, translation code, cache tier, key hints). |
| `INDEX` (the palette) | `/` | An overlay over the dimmed page. Sections: References, Books, Commands. |
| `TRANSLATIONES` (the translation picker) | `t`, or the palette's `Switch translation` | An overlay with a filter. Favorites first, then the translation being read. |
| `CLAVES` (the keys view) | `?` where there is no text input (reading, the verse grid), or the palette's `Show keybindings` | An overlay that lists every key, grouped by where it works. It is built from the keymap that handles the keys (`src/tui/app/keymap.ts`), so it cannot list a key that does not work. |

**Keys**

| Where | Key | Action |
|---|---|---|
| Welcome | printable keys, Backspace | Type the reference |
| Welcome | `Enter` | Open what was typed (a reference opens the chapter; a book opens its chapter grid) |
| Welcome | `/`, `Tab`, `↑`, `↓` | Open the palette, which keeps what was typed |
| Reading | `↑` `↓` | Move the cursor one verse |
| Reading | `[` `]` | Previous and next page (the verses that fit the terminal). On a double page, both pages turn. |
| Reading | `n` `p` | Next and previous chapter. At the ends of a book the chapter stays, and the HUD says `last chapter reached` or `first chapter reached`. |
| Reading | `t` | Open the translation picker |
| Reading | `r` | Turn the red letter option on or off |
| Reading | `/` | Open the palette |
| Reading, verse grid | `?` | Show the keys view (`CLAVES`) |
| Keys view | `↑` `↓`, `Esc` | Scroll, close and return to the view behind |
| Palette | `↑` `↓` | Move through the rows of every section |
| Palette | `Tab` | Complete the selected row (a book opens its chapter grid; a reference becomes the query) |
| Palette | `Enter` | Open the selected row |
| Palette | `Esc` | Return to the view behind it (the chapter, or the welcome screen) |
| Chapter and verse grids | arrows, `Enter`, `Esc` | Move, open, go back |
| Translation picker | letters | Filter |
| Translation picker | `Tab` | Toggle the favorite |
| Translation picker | `Enter`, `Esc` | Switch, close |
| Reading, verse grid, keys view | `q` | Quit |
| Palette, welcome prompt | `q` | Quit while nothing is typed. Once a character is typed, `q` is a letter, so a query can hold one. |
| Chapter grid, translation picker | `q` | A letter: the grid's input holds the book name, and the filter takes every letter |
| Everywhere | `Ctrl+C` | Quit |

**Not built yet:** the Book List and Chapter List views, `Ctrl+K` and `:` for the palette (the key is `/`), `j` `k`, next and previous book (`N` `P`), mouse input, routing `verbum <book>` to the TUI, shell completion as described below, and a first-run translation picker (the first run starts in BSB).

**Loading and errors**

- A chapter that loads in less than about 150 ms changes nothing on screen until it is drawn.
- A longer load dims the chapter on screen and shows two pointing hands that approach each other in the frieze.
- These two rules hold for every load from a chapter on screen: `n`, `p`, a translation switch, and a reference or a chapter opened from the palette.
- A chapter that cannot be loaded leaves the chapter on screen in place. The HUD says why.
- A first reference that cannot be loaded shows the error page: what happened, and what to try.

- A terminal of 156 columns or more shows a double page: two pages side by side, like an open book. `↑` `↓` cross from one page to the other.

**Options** (environment): `VERBUM_THEME=terminal|fresco|incunable|auto` (the default is `terminal`, or the theme saved with a palette `Theme` command), `VERBUM_GLYPHS=plain`, `VERBUM_NO_MOTION=1`, `VERBUM_SPREAD=off`, `NO_COLOR=1`.

## Modes of interaction

| Mode | Trigger | Purpose | Exit |
|---|---|---|---|
| **One-shot CLI** | `verbum <book> <chapter>:<verse>` (verse specified) | Print and exit; pipe-friendly | Exits after output |
| **TUI** | `verbum` (no args) OR any incomplete reference | Browse, read, navigate; sticky | Runs until user quits |

Both modes call the same use cases. The decision lives in `src/index.tsx` based on argv and the parse result.

## Routing rule

The reference's specificity decides the mode:

| Input | Mode | Behavior |
|---|---|---|
| `verbum` | TUI | Last position (or first-run flow) |
| `verbum <book>` | TUI | Chapter List view, scoped to that book |
| `verbum <book> <chapter>` | TUI | Reading view at that chapter |
| `verbum <book> <chapter>:<verse>` | CLI | Print verse, exit |
| `verbum <book> <chapter>:<v1>-<v2>` | CLI | Print range, exit |
| `verbum books` (subcommand) | TUI | Book browser as entry point |
| `verbum cache <subcmd>` | CLI | Cache management; print result, exit |
| `verbum completion <shell>` | CLI | Emit completion script to stdout |

The principle: **specific enough to print → print. Otherwise → navigate.**

## Intents (what users come to do)

| Intent | Path | v1? |
|---|---|---|
| "Show me this verse, now" | `verbum john 3:16` | ✅ |
| "Show me this chapter" | `verbum psalm 23` → TUI reading view | ✅ |
| "I want to read for a while" | `verbum` → TUI | ✅ |
| "Browse all books" | `verbum books` or `Ctrl+K` "books" | ✅ |
| "Find a book by partial name" | Fuzzy filter / palette | ✅ |
| "Switch translation" | `Ctrl+K` "translation" | ✅ |
| "Favorite a translation for quick access" | Translation Picker → press `Tab` | ✅ |
| "Resume where I left off" | `verbum` → TUI at last position | ✅ |
| "Pipe a verse to clipboard" | `verbum john 3:16 \| pbcopy` | ✅ |
| "Find verses about X" | Palette / search | v4 |
| "Bookmark this" | `Ctrl+K` "bookmark" | v2 |
| "Compare two translations" | Palette / parallel view | v5 |

## TUI views

Five views in v1, each with a single responsibility:

| View | Entered from | Primary action |
|---|---|---|
| **Reading** | App boot, palette ref-dispatch, list selection | Read passages, scroll, navigate chapters |
| **Book List** | `verbum books`, palette "books" | Pick a book |
| **Chapter List** | `verbum <book>`, palette "<book>", or from Book List | Pick a chapter within a book |
| **Translation Picker** | Palette "translation" | Switch active translation |
| **Command Palette** | `Ctrl+K` from anywhere | Dispatch a reference, run an action |

## Navigation hierarchy

```
            ┌──────────────┐
            │  Book List   │  ← `verbum books` or palette "books"
            └──────┬───────┘
                   │ Enter
                   ▼
            ┌──────────────┐
            │ Chapter List │  ← `verbum <book>` or palette "<book>"
            └──────┬───────┘
                   │ Enter
                   ▼
            ┌──────────────┐
            │ Reading View │  ← `verbum <book> <ch>` or palette ref / list selection
            └──────────────┘
```

`Esc` always goes one level up. The Command Palette and Translation Picker are **overlays** — they appear above the current view and dismissing returns to it. They are not part of the hierarchy.

## Command palette (Ctrl+K) — the spine of the TUI

> **Built today:** the key is `/`. The overlay is titled `INDEX`. It has three sections: References, Books and Commands (`Switch translation`, `Red letter`, the four `Theme` commands, `Show keybindings`, `Quit`). The examples below with `niv`, `help` and `quit` describe the target, not today's palette.

Pressing `Ctrl+K` (or `:`) anywhere opens an overlay with a fuzzy-filtered input. The palette dispatches **both references and commands**:

- Type `john 3:16` → top result is "John 3:16" → Enter → reading view at the verse
- Type `psalm` → "Psalms — 150 chapters", "Psalm 23", "Psalm 119"…
- Type `translation` → "Switch translation" command
- Type `niv` → "Switch to NIV (New International Version)"
- Type `help` → "Show keybindings"
- Type `quit` → quit command

Behavior:

- Reading view stays visible behind the palette, dimmed
- `↑/↓` (or `j/k`) move selection
- `Tab` accepts the top suggestion as input (keep typing)
- `Enter` dispatches the selected result
- `Esc` cancels and dismisses

## Fuzzy filter — reusable primitive

Used in: Book List, Chapter List, Translation Picker, Command Palette. Same component, different data source. **One implementation, four use cases.**

Behavior: type → live-filter results → match by substring **and** fuzzy match (transposed letters, abbreviations).

Examples:

- `joh` matches "John", "1 John", "2 John", "3 John", "Joel"
- `1cor` matches "1 Corinthians" (alias-aware)
- `kjv` matches "King James Version" in the translation picker

## Keybindings

Direct keybinds are kept minimal. The palette is the universal launcher.

### Reading view

| Key | Action |
|---|---|
| `j` / `↓` | Scroll down one verse |
| `k` / `↑` | Scroll up one verse |
| `n` | Next chapter |
| `p` | Previous chapter |
| `N` | Next book |
| `P` | Previous book |
| `Ctrl+K` or `:` | Open command palette |
| `Esc` | Back (to Chapter List, or close TUI if no parent) |
| `q` | Quit (saves position) |

### List views (Book / Chapter / Translation Picker)

| Key | Action |
|---|---|
| `j` / `↓` | Next item |
| `k` / `↑` | Previous item |
| Any letter | Begin filtering (the search bar at the top of the view) |
| `Enter` | Select |
| `Esc` | Back / clear filter |
| `Ctrl+K` or `:` | Open palette (overlays) |
| `q` | Quit |

**Translation Picker only:**

| Key | Action |
|---|---|
| `Tab` | Toggle favorite on the highlighted translation (picker stays open; letters go to the filter) |

### Command palette overlay

| Key | Action |
|---|---|
| `↑` / `↓` | Move selection |
| `Tab` | Accept top suggestion as input |
| `Enter` | Dispatch |
| `Esc` | Cancel |

## Mouse support

The TUI is **keyboard-first** — every action has a keybinding — but **mouse works as a parallel input** for pointer-comfortable users. Native via OpenTUI (`useMouse: true` at the renderer level; components register `onMouseDown` handlers that dispatch to the same actions as keyboard).

| Action | Mouse | Keyboard equivalent |
|---|---|---|
| Focus a verse (Reading view) | Click verse | `j` / `k` |
| Scroll | Mouse wheel | `j` / `k` |
| Open a book (Book List) | Click book row | `Enter` |
| Open a chapter (Chapter List) | Click chapter cell | `Enter` |
| Select a translation | Click translation row | `Enter` |
| Toggle favorite (Translation Picker) | Click the `★` glyph next to a translation | `Tab` |
| Run a palette command/reference | Click result row | `Enter` |
| Dismiss overlay | Click outside the overlay | `Esc` |

Mouse and keyboard dispatch the **same use cases** — there are no mouse-only or keyboard-only features. This keeps the architecture symmetric: input source is a presentation concern, not a domain one.

## Shell completion (CLI side)

Implemented via `verbum completion bash|zsh|fish` — emits a completion script the user installs once. After install:

```bash
$ verbum <TAB>
books     cache     completion     genesis     exodus     leviticus     ...

$ verbum john <TAB>
1   2   3   4   5   6   7   8   9   10   ...   21

$ verbum 1<TAB>
1cor   1jn   1kgs   1pet   1sam   1thess   1tim   1chr   1john
```

Suggestions are static (66 books + aliases) plus context-aware chapter ranges per book.

## CLI output formats

`verbum <ref>` (one-shot mode) supports three output formats via `--format`:

| Format | When to use |
|---|---|
| `text` (default) | TTY-aware: colors when interactive, plain when piped |
| `json` | Structured, schema-stable. For scripting and LLM tool use |
| `markdown` | Paste-friendly for notes, READMEs, or LLM redisplay |

Detailed examples in `ui-sketches.md`. Implementation pattern in [ADR 0007](decisions/0007-output-formatters.md).

The schema-stable JSON output is the foundation for v11 (LLM/MCP integration) — once we ship a stable structured format, an MCP server is a thin transport adapter on top of the same use cases.

### CLI behavior decisions

These decisions are in force. The tests pin each one.

- **Color.** verbum decides color for each stream on its own (`src/cli/ansi.ts`). A non-empty `NO_COLOR` turns color off. If not, `FORCE_COLOR` decides: `0` or `false` turns color off, any other non-empty value turns it on. If not, color is on only when the stream is a TTY. This is the npm convention.
- **Loading spinner.** The spinner goes to stderr only, so stdout stays clean for a pipe (`src/cli/loading.ts`). verbum never writes a spinner to a stream that is not a TTY, also with `FORCE_COLOR` set: the cursor returns would corrupt a log or a captured output. On a TTY, `NO_COLOR` and `FORCE_COLOR=0` turn it off. The first frame shows at once, before the timer, so a fast command still shows it. The spinner gate is a copy of the color gate on purpose: the two can then change independently.
- **Verse of the day.** `verbum vod` picks from a pool of 365 references: `dayOfYear(date) % pool.length`, with the local date (`src/application/verse-pool.ts`). 365 entries give one verse for each day with no repeat in a year. The pool holds references only. verbum fetches the text through the same path as `verbum <reference>`, so the output is identical.
- **Footnotes.** verbum drops the footnote marks from the verse text and joins the text segments (`src/api/hello-ao-bible-repository.ts`). Footnotes come back with the footnotes UI at roadmap v6.

## Core flows

### Flow 1 — One-shot verse lookup (CLI)

1. User types `verbum john 3:16`
2. `ReferenceParser` resolves `"john"` → `JHN`, `"3:16"` → chapter 3 verse 16
3. App calls the `GetPassage` use case
4. `CachingBibleRepository` checks cache → on miss, fetches → writes to cache
5. App filters chapter response to verse 16
6. Output: formatted verse with reference + translation tag (colors when TTY, plain when piped)
7. Exit code `0`

**Variations:**

- `verbum jn 3:16` — alias resolves to the same book
- `verbum "1 cor 13:4-7"` — range query, prints all verses in range

### Flow 2 — Browse a book (TUI launched from CLI)

1. User types `verbum john` (no chapter)
2. Parser detects "book only" → routes to TUI
3. TUI opens at Chapter List view, scoped to John (21 chapters)
4. User navigates with `j/k` or types to filter; `Enter` opens Reading view

### Flow 3 — Read interactively (TUI sticky)

1. User runs `verbum` with no args
2. App reads `PreferencesStore` → finds last-read position (or first-run flow)
3. TUI opens at Reading view at that passage. Without a saved position it opens on the welcome screen, where the user types a reference.
4. User scrolls, navigates chapters/books, opens palette as needed
5. On quit (`q` or `Ctrl+C`), current position is written to `PreferencesStore`

### Flow 4 — Use the command palette

1. User presses `Ctrl+K` from any view (today: `/`)
2. Palette overlay (`INDEX`) opens; current view dims behind it
3. User types `john 3` → the References section lists "John 3" and "1 John 3", and the Books section lists the matching books
4. User picks a suggestion with `↑/↓` and `Enter`
5. Palette dismisses; selected action executes (jump to passage, open picker, etc.)

### Flow 5 — Switch translation (and favorite one)

1. User presses `Ctrl+K`, types "translation" → "Switch translation" surfaces
2. Selecting it opens the Translation Picker — favorites section at the top, then all translations grouped by language
3. User filters with the search bar (e.g. "niv") OR navigates to a favorite
4. `Enter` selects → active translation changes; current reference is re-fetched in the new translation
5. **Or** with a translation highlighted, press `Tab` to toggle favorite — the star marker appears/disappears, persists to `PreferencesStore`, picker stays open
6. Reading view updates in place

### Flow 6 — First run

> **Built today:** the first run opens on the welcome screen in the Berean Standard Bible. The user types a reference. There is no translation picker step; `t` opens the picker later.

1. User runs `verbum` for the first time — no preferences exist
2. App fetches `/api/available_translations.json`
3. Translation Picker opens with translations grouped by language
4. User selects → set as default, written to `PreferencesStore`
5. Drops into Reading view at Genesis 1

### Flow 7 — Reference parse error (CLI)

1. User types `verbum asdf`
2. `ReferenceParser` returns `ParseError`
3. Output: clear error message + suggested formats
4. Exit code `1`

```
Couldn't parse reference: "asdf"

Try:
  bible john 3:16
  bible "1 cor 13:4-7"
  bible psalm 23
```

## Edge cases

- **Network down on cold reference.** Show the error page: what happened and what to try (`verbum sync <translation>` to read offline). With a chapter on screen, that chapter stays and the HUD says the load failed.
- **The ends of a book.** `n` on the last chapter and `p` on the first one keep the chapter on screen and say so in the HUD. verbum does not request a chapter that the book does not have.
- **Verse range crosses chapter boundary.** Not supported in v1 — error with a suggestion to query each chapter separately.
- **Ambiguous book name** (e.g. "john"). Default to the gospel; expose `1jn`, `2jn`, `3jn` as explicit alternatives. The palette and shell completion both surface all four.
- **TUI quit during translation switch.** Position is saved as the new translation's reference, not the old.
- **First-run with no network.** Show error explaining we need network access for the initial translation list — there's nothing cached yet.
- **TTY detection for CLI output.** When stdout is a pipe, emit plain text and ASCII; when interactive, emit colors and pretty formatting.

## What this doc is *not*

- **Not the visual design.** Detailed mockups, colors, exact widget chrome → `ui-sketches.md` (separate doc), and [ADR 0012](decisions/0012-visual-identity-shell-and-ghost.md) for the identity.
- **Not a user manual.** That's the README at ship time.
- **Not the implementation plan.** This describes intent and behavior, not file structure or sequencing.
