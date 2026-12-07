# The design system of the demo site

The site looks like verbum's terminal. The same, not "inspired by": one monospace font, a grid of characters, the frieze on top, the HUD as the last line, and frames drawn with box-drawing lines.

The rules come from verbum's Shell and Ghost identity ([ADR 0012](../docs/decisions/0012-visual-identity-shell-and-ghost.md), [ui-sketches](../docs/ui-sketches.md)): structure and text are the Shell; everything alive uses the signal color.

Base: [shadcn/ui](https://ui.shadcn.com) conventions (CSS variables, components copied into the repository) and a theme that [tweakcn](https://tweakcn.com) can import. Nothing loads from shadcn, tweakcn or another third party at run time.

## The surface follows the visitor's system

verbum does not paint a background in a terminal, and it uses the terminal's default text color. The site does the same.

- **Surface and text**: the CSS system colors `Canvas` and `CanvasText`, with `color-scheme: light dark`. The site does not paint a Fresco or an Incunable background.
- **Light or dark**: `prefers-color-scheme`, in CSS only. A static page has the right colors from its first paint. No class, no inline script, no flash.
- **Font**: the system monospace (`ui-monospace`, then SF Mono, Menlo, Cascadia Mono, Consolas, DejaVu Sans Mono). No font file is hosted or downloaded.
- **Only the accents are fixed.** They are verbum's own values (a test compares them with `src/tui/theme/theme.ts`).

| Accent | Light (Incunable) | Dark (Fresco) | Role |
|---|---|---|---|
| `stone` | `#857052` | `#a08e72` | rules, frames |
| `dim` | `#6f634a` | `#978c7a` | hints, labels |
| `gold` | `#7d5a0c` | `#d9b24c` | identity: the wordmark, titles |
| `lapis` | `#2a4b9b` | `#8eaaf5` | translation name and code |
| `rubric` | `#a8321e` | `#e59a80` | errors |
| `signal` | `#00665f` | `#5fe8d2` | everything alive: focus, the active row, a running session, the time left |
| `amber` | `#8f5100` | `#f2a93b` | warnings |

**Contrast.** A test (`tests/design.test.ts`) computes the contrast of every text accent on the real `Canvas` of Chrome, Safari and Firefox, in light and dark. All are at 4.5:1 or better; rules are at 3:1 or better. No token needed a change.

| Browser | Canvas, light | Canvas, dark |
|---|---|---|
| Chrome | `#ffffff` | `#121212` |
| Safari | `#ffffff` | `#1e1e1e` |
| Firefox | `#ffffff` | `#1c1b22` |

**Other system settings.**

- `prefers-reduced-motion`: nothing on the page moves by itself; the terminal cursor does not blink; the page tells the session function, and verbum runs with `VERBUM_NO_MOTION` (no rain, no loading animation).
- `prefers-contrast: more`: rules and dimmed text take the text color.
- `forced-colors`: the system palette wins. The active row uses `Highlight` and `HighlightText`.
- No state depends on color alone: the active row has the `▸` mark, the focused row is underlined, and every state in the HUD has a word (`ready`, `starting`, `live`).

## The shadcn tokens

| shadcn token | Value |
|---|---|
| `background`, `card`, `popover`, `secondary`, `muted` | `Canvas` |
| `foreground`, `card-foreground`, `popover-foreground`, `secondary-foreground` | `CanvasText` |
| `primary` | `gold` |
| `primary-foreground`, `accent-foreground` | `Canvas` |
| `muted-foreground` | `dim` |
| `accent`, `ring` | `signal` |
| `destructive` | `rubric` |
| `border`, `input` | `stone` |
| `chart-1` … `chart-5` | gold, lapis, signal, rubric, amber (no chart exists today) |
| `radius` | `0` |
| `font-sans`, `font-serif`, `font-mono` | the system monospace stack |

The tokens are in `lib/tokens.ts`. `bun run theme` writes the two forms of the theme from it:

- `app/theme.css`: the CSS variables the site uses. `:root` holds the light accents; `@media (prefers-color-scheme: dark)` holds the dark ones.
- `theme/verbum.tweakcn.css`: the same theme for tweakcn.

## How to open the theme in tweakcn

1. Open <https://tweakcn.com/editor/theme>.
2. Choose **Import**.
3. Paste the content of `theme/verbum.tweakcn.css`.

tweakcn needs a concrete value for every token. So the tweakcn file carries the accents, and for `background` and `foreground` it carries placeholders: Chrome's `Canvas` and `CanvasText` (`#ffffff` and `#000000` in light, `#121212` and `#ffffff` in dark). In the site's own CSS those two stay as the keywords `Canvas` and `CanvasText`.

To bring a change back: copy the new accent values into `lib/tokens.ts`, then run `bun run theme`. Do not copy `background` or `foreground` back.

## The grid

- Sizes and spacing are in `ch` and in rows (`--row: 1.3em`). The screen is at most 100 columns wide.
- A rule is a row of `─` or `═`, cut at the width of the screen. A frame (an aedicula) is `╔ ═ ╗ ║ ╚ ╝` with a Latin title in gold. These characters are decoration: they are hidden from a screen reader, and the structure is real markup (`header`, `nav`, `section`, `footer`).
- A glyph that the system font may not have at one column (`☞ ▸ ● ◆ ○ ⚠`) sits in a cell of exactly `1ch`.
- No rounded corner, no shadow, no gradient, no icon set. A test checks the stylesheet.

## The parts

| Part | TUI counterpart | Markup |
|---|---|---|
| The frieze | the frieze of the reader | double rule, `VERBVM` in gold (`h1`), `D E M O N S T R A T I O` in stone, the version dimmed, a rule |
| The rows | the results of the palette | `nav` with buttons and links; the active row is inverted in the signal color |
| `SESSIO` | an overlay (aedicula) | a framed section; it holds a still of verbum, or the live terminal |
| `CLAVES` | the keys view | a framed definition list |
| The HUD | the HUD | the last line: the state in the signal color, the time left, a notice; the key hints dimmed |

Latin is only in titles (`VERBVM`, `DEMONSTRATIO`, `SESSIO`, `CLAVES`), as in the TUI.

## Components

Only one shadcn component is installed: **Button** (`components/ui/button.tsx`), restyled as a row. It keeps shadcn's shape (`cva` variants, `asChild` through Radix `Slot`), so a link gets the same look. Variants: `row` and `danger`.

The frames (`components/frame.tsx`) are plain markup with the tokens. shadcn's Card and Dialog cannot look like a terminal frame without fighting their structure, so they are not used.

## Keyboard first

| Key | What it does |
|---|---|
| `↑` `↓` | move between the rows |
| `Enter` | open the active row |
| `?` | show or hide the keys |
| `Esc` | close the keys; end the session |
| `q` | inside the terminal: quit verbum |

Keys typed in the terminal belong to verbum. So `Esc` ends the session only when the focus is outside the terminal (verbum uses `Esc` itself). The rows are real buttons and links: they work with a mouse, with touch and with a screen reader, and the focus is always visible.

## The page and the terminal are one surface

xterm.js needs concrete colors. The terminal component resolves the visitor's `Canvas`, `CanvasText` and the signal color with `getComputedStyle`, and uses them as the terminal's background, text and cursor. verbum reads the terminal background (as in a real terminal) and picks its accent set: Fresco on a dark surface, Incunable on a light one. The session function takes no color and no theme from the client.

The terminal uses the same font stack and the same character size as the page.

## Narrow screens

The TUI's own rule: fewer columns, and the same order of what is dropped.

- Under 66 columns of room the characters get smaller (down to 6.5 px), as a terminal with a smaller font.
- At a phone width the HUD drops the key hints first, then the frieze drops its title. The rows and the frame use the full width.
- verbum needs 60 columns. On a narrow screen the terminal uses a smaller character so that 64 columns fit.

## What cannot follow the visitor

- A website cannot read the theme of the visitor's terminal program (its colors, its font, its size). The site follows the operating system and the browser.
- `Canvas` and `CanvasText` are the browser's choice. In dark mode they differ between browsers (see the table above).
- The system font differs between systems, so the glyphs `☞ ★ ✦` can look different. They always take one column.

## Screenshots

In [`docs/demo-proof/`](../docs/demo-proof/):

| File | What |
|---|---|
| `10-page-desktop-dark.png`, `14-page-desktop-light.png` | the page at a desktop width |
| `13-page-phone-dark.png`, `12-page-phone-light.png` | the page at a phone width (390 px) |
| `15-keys-desktop-light.png` | the keys view |
| `11-session-desktop-dark.jpeg`, `17-session-desktop-light.png` | a live session at a desktop width |
| `16-session-phone-light.png` | a live session at a phone width |
| `01` to `06` | the terminal path with the first version of the page: both themes, the translation picker with `★` and `⇥`, the resize, the page after quit |
