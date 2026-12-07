# verbum

> Read the Bible from your terminal. A TUI + CLI scripture reader, in one binary.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Bun](https://img.shields.io/badge/Bun-1.3.14+-black?logo=bun)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Architecture](https://img.shields.io/badge/architecture-hexagonal-7C3AED)](docs/architecture.md)
[![Status](https://img.shields.io/badge/status-v1%20in%20progress-orange)](#)

A TUI + CLI Bible reader. Built on **Hexagonal (Ports & Adapters)** with a **Screaming** top-level structure, so the API, the TUI, or the runtime can be swapped without touching the domain.

> **Status:** v1 in progress. The CLI and the TUI reader work on Effect 4 and Effect UI: passages, chapters, `--format`, verse of the day, translations, an offline cache with `verbum sync`, and reopening where you left off. The port record is in [docs/plans/effect-opentui-port.md](docs/plans/effect-opentui-port.md).

## Two modes, one binary

```bash
verbum                            # launch the full TUI
verbum john 3:16                  # one-shot CLI — print passage and exit
verbum john 3                     # a whole chapter
verbum 1 john 4:8                 # a numbered book, with or without the space (1john 4:8)
verbum john 3:16 --format json    # text (default), json or markdown
verbum vod                        # verse of the day (also takes --format)
verbum sync BSB                   # download a whole translation for offline reading
verbum cache clear                # delete the cached chapters (only the files verbum wrote)
verbum --help                     # usage; --version, --completions zsh, …
```

Chapters are cached on disk after the first read (the platform cache directory, or `$VERBUM_CACHE_DIR`), so repeat reads work offline. What verbum creates is private to your user: the cache and config folders (0700), the preferences file and the debug log of `$VERBUM_DEBUG_LOG` (0600). A folder or file that already exists keeps its mode.

verbum reads the [Free Use Bible API](https://bible.helloao.org/docs/) (`https://bible.helloao.org/api`). To use another copy of that API (a mirror or a caching proxy), set `VERBUM_API_BASE_URL` to its base URL. Only an `https` URL without credentials, query or fragment is accepted; with any other value verbum sends no request and reports the problem. Every request has a `User-Agent` of the form `verbum/<version> (+<project URL>)`, a time limit of 15 seconds (60 for the translation list) and a response limit of 8 MB, and does not follow redirects.

In the TUI: the first run opens on the welcome screen. Type a reference (`john 3`) and press Enter; `↑ ↓` move between verses, `[ ]` turn pages, `n p` go to the next or previous chapter (already loaded in the background), `t` picks a translation (type to filter, Enter to switch), `r` turns the red letter option on or off (the words of Jesus in a second color; off by default, and saved), `/` opens the palette, `?` shows every key (the same list is the palette's `Show keybindings` command), `q` quits (in the palette and on the welcome prompt only while nothing is typed: after that, `q` is a letter; `Ctrl+C` quits at any time). The next start reopens where you left off (chapter, verse and translation, saved in the platform config directory or `$VERBUM_CONFIG_DIR`). While a chapter that is not cached yet loads (after `n`, `p`, a translation switch, or a reference opened from the palette), the current page stays on screen. A wait longer than about 150 ms dims the page and shows two pointing hands that approach each other above it. A chapter that cannot be loaded leaves the current page in place, with a notice on the last line; `n` on the last chapter of a book says `last chapter reached`. The line above the page (the frieze) names the book in Latin, the chapter as a Roman numeral, the genre and the translation. The last line (the HUD) shows the position (`JHN·03·016`), the translation code, where this copy of the chapter came from (`◆ mem`, `◇ disk`, `○ net`) and the keys.

By default the TUI takes its colors from your terminal: every accent is one of the terminal's 16 colors, so verbum follows your terminal theme (Solarized, Gruvbox or your own). It never paints the background, and verse text uses the terminal's own text color. verbum also has two palettes of its own: **Fresco** for a dark terminal and **Incunable** for a light one, and **auto** picks one of them from what the terminal reports. The palette commands `Theme terminal`, `Theme Fresco`, `Theme Incunable` and `Theme auto` switch the theme, and verbum remembers the choice. `VERBUM_THEME=terminal|fresco|incunable|auto` chooses a theme for one run and wins over the saved choice. `NO_COLOR=1` turns colors off. `VERBUM_GLYPHS=plain` replaces the pointing hand, the star and the other dingbats with common glyphs, for a font that lacks them. `VERBUM_NO_MOTION=1` stops every animation (the Greek text of John 1:1 that falls at the sides of the welcome screen). A terminal of 156 columns or more shows a double page, like an open book: the text goes down the left page, then down the right page, and `[` `]` turn both pages. `VERBUM_SPREAD=off` keeps a single page at any width. In the palette, `Esc` returns to the chapter.

Exit codes: `0` success, `1` the passage could not be fetched (network, missing verse or chapter), `2` usage error (bad reference or bad flag).

Both modes call the same use cases. Only the presentation layer differs.

## Stack

| Layer        | Tech                                                |
|--------------|-----------------------------------------------------|
| Runtime      | Bun 1.3.14+                                         |
| Language     | TypeScript                                          |
| TUI          | Effect UI on `@effect/ui-opentui` (OpenTUI 0.9)     |
| Effects      | Effect 4 (services, Layers, typed errors, Schema)   |
| Validation   | Effect Schema (decoding at the API boundary only)   |
| Data         | [Free Use Bible API](https://bible.helloao.org)     |
| Distribution | `bun build --compile` → standalone binary           |

## Architecture in one diagram

```
┌──────────────────────────────────────────────────────┐
│ CLIENTS (drivers)                                    │
│   TUI (Effect UI/OpenTUI)  •  CLI (effect/cli)       │
└─────────────────────┬────────────────────────────────┘
                      ▼
┌──────────────────────────────────────────────────────┐
│ CORE API — the Verbum service (src/core)             │
│   readPassage • readChapter • sync • lastSession … │
└─────────────────────┬────────────────────────────────┘
                      ▼
┌──────────────────────────────────────────────────────┐
│ APPLICATION (use cases + ports)                      │
│   getPassage  •  getChapter  •  verse of the day     │
└─────────────────────┬────────────────────────────────┘
                      ▼
┌──────────────────────────────────────────────────────┐
│ DOMAIN (the heart) — pure, zero IO, zero deps        │
│   Reference, Passage, Book, Verse, Translation       │
└──────────────────────────────────────────────────────┘
                      ▲ implements ports
┌─────────────────────┴────────────────────────────────┐
│ INFRASTRUCTURE (driven adapters)                     │
│   helloao HTTP • disk + memory cache • preferences   │
└──────────────────────────────────────────────────────┘
```

Arrows point inward. The domain knows nothing about HTTP, OpenTUI, or the filesystem. Full breakdown in [docs/architecture.md](docs/architecture.md).

## Roadmap at a glance

The domain from v1 is meant to keep compiling all the way to v11. New versions **add** ports, adapters, or use cases — they don't rewrite the heart.

| Version | Feature                                                                                |
|---------|----------------------------------------------------------------------------------------|
| v1      | Minimal reader: passages, translations, favorites, last-position memory, format flags  |
| v2      | Bookmarks + reading history                                                            |
| v3      | Reading plans                                                                          |
| v4      | Local full-text search (SQLite FTS5)                                                   |
| v5      | Side-by-side translation comparison                                                    |
| v6      | Cross-references + footnotes                                                           |
| v7      | Personal notes + highlights                                                            |
| v8      | Export/share (markdown, plain, image)                                                  |
| v9      | Audio playback                                                                         |
| v10     | Sync across machines                                                                   |
| v11     | MCP server — expose use cases as LLM tools                                             |

Full details, principles, and the test the roadmap must pass: [docs/roadmap.md](docs/roadmap.md).

## Documentation

| Doc                                        | Purpose                                                                |
|--------------------------------------------|------------------------------------------------------------------------|
| [architecture.md](docs/architecture.md)    | Layers, ports, domain model, tech stack                                |
| [roadmap.md](docs/roadmap.md)              | v1 through v11: what each version adds                                 |
| [user-flow.md](docs/user-flow.md)          | How users move through the app — journeys, intents, modes              |
| [ui-sketches.md](docs/ui-sketches.md)      | ASCII mockups, style legend, layout rules, CLI output formats          |
| [house-rules.md](docs/house-rules.md)      | The 12 enforceable code-review rules that keep the architecture clean  |
| [decisions/](docs/decisions/)              | Architecture Decision Records — the *why* behind every major choice    |

## Reading order

1. **architecture.md** — the shape of the system.
2. **user-flow.md** — how users move through it.
3. **roadmap.md** — where it's going.
4. **house-rules.md** — skim before writing TypeScript.
5. **decisions/** — open when you ask "why was it built this way?".

## Credits

The MIT licence covers verbum's code. The texts and the parts below come from others:

- **Bible text** comes from the [Free Use Bible API](https://bible.helloao.org) by AO Lab. Each translation keeps its own licence and notice. The default, the Berean Standard Bible (BSB), is in the public domain. The captures in `docs/design/` and the test fixtures hold short passages of the BSB, the King James Version (public domain, except under the Crown's letters patent in the United Kingdom) and the World English Bible (public domain).
- **Greek and Latin**: the Greek text of John 1:1 on the welcome screen and the Latin book names are ancient texts.
- **The wordmark** `VERBVM` is drawn with the FIGlet font "ANSI Shadow" through [figlet.js](https://github.com/patorjk/figlet.js) (MIT). `src/cli/banner.ts` holds the drawn letters, not the font.
- **The demo site** uses [xterm.js](https://xtermjs.org) (MIT) and a Button from [shadcn/ui](https://ui.shadcn.com) (MIT), restyled.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md): the setup, the git hooks and what they check. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
