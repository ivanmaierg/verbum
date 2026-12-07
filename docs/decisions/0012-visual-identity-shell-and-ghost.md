# 0012 — Visual identity: Shell and Ghost

- Status: accepted
- Date: 2026-12-06
- Amended: 2026-12-07, the terminal theme becomes the default (see [The terminal theme](#the-terminal-theme))
- Amends: the visual philosophy in [ui-sketches.md](../ui-sketches.md) ("monochrome with one accent")

## Context

The TUI was monochrome with one accent hue (`#5BA0F2`). Real captures of the binary showed two kinds of problem:

- **Defects.** The text was emitted as `rgb(255,255,255)`, so a light terminal could not show it. The reading view ran off the terminal. The welcome book cut words. Escape did not close the palette. The translation picker opened on 'Auhelawa and shifted its border on other scripts.
- **No identity.** One hue marked everything that was not text: the wordmark, the cursor, a favorite, a title. Structure and state looked the same.

Ivan saw two design rounds as HTML mockups and approved the second. The approved mock is [docs/design/shell-ghost-mock.html](../design/shell-ghost-mock.html). It holds the exact character grid of six screens and the two palettes.

## Decision

### One rule

- **Shell** is structure and text. It has Renaissance forms: a frieze with spaced Roman capitals, Latin titles, double-line frames.
- **Ghost** is everything alive: the cursor, focus, selection, loading, network and cache state. It has one signal color. It is the successor of the single `accent` token.

### What verbum never does

- It does **not** paint the background.
- It does **not** force a base text color. Verse text uses the terminal's default foreground.
- It does **not** decorate verse text: no drop cap, no superscript numbers. The verse number is in the gutter, and a blank line is between verses ("verses must breathe").

Two narrow exceptions use a color behind text or a terminal background:

- The selected row of an overlay has the signal color behind its text. In Fresco and Incunable, the text uses the ground color that the theme was measured on. In the terminal theme, the row is reverse video over the signal slot, so the text is the terminal's own background color.
- An overlay must hide the page behind it. Its cells use the terminal's *default* background (`ESC[49m`), so they are opaque and still the terminal's own color.

### Themes

There are three themes. The rule above holds in each of them: only the color values change.

- **terminal** is the default (amended 2026-12-07). Every accent is one of the terminal's 16 colors. See [The terminal theme](#the-terminal-theme).
- **Fresco** is verbum's palette for a dark terminal.
- **Incunable** is verbum's palette for a light terminal.

A fourth choice, **auto**, was the default before 2026-12-07. It is Fresco or Incunable: verbum asks the terminal with OpenTUI's `waitForThemeMode` before the first frame. A terminal that does not answer gets Fresco.

How a reader chooses:

1. `VERBUM_THEME=terminal|fresco|incunable|auto` wins. A value that is not a theme is ignored.
2. If not, the choice saved in `preferences.json` applies (the optional `theme` key).
3. If not, the theme is `terminal`.

The palette commands `Theme terminal`, `Theme Fresco`, `Theme Incunable` and `Theme auto` switch the theme at once and save the choice. They add no key, so the keys view (CLAVES) does not change. verbum waits for the terminal's mode (at most 200 ms) unless `VERBUM_THEME` sets a theme that does not need it, because the saved choice or the palette can choose auto.

The hex palettes of Fresco and Incunable:

| Token | Fresco (dark) | Incunable (light) | Use |
|---|---|---|---|
| `text` | terminal default | terminal default | verse text, everything a person reads |
| `stone` | `#a08e72` | `#857052` | rules, frames, the genre in the frieze |
| `dim` | `#978c7a` | `#6f634a` | hints, labels, a page behind an overlay or a load |
| `gold` | `#d9b24c` | `#7d5a0c` | identity: the wordmark's end, the Latin title, a favorite star, verse numbers (dimmed) |
| `lapis` | `#8eaaf5` | `#2a4b9b` | the translation name and code, a command to type |
| `rubric` | `#e59a80` | `#a8321e` | red letter, only when the option is on |
| `signal` (ghost) | `#5fe8d2` | `#00665f` | cursor, focus, selection, position, live state |
| `amber` | `#f2a93b` | `#8f5100` | warnings, the network state |

Every text color is 4.2:1 or better on the backgrounds tested (`#1e1e1e` and `#17130f` for Fresco, `#ffffff` and `#efe6d2` for Incunable). `stone` draws rules, not text, and is 3:1 or better. A test checks these numbers (`src/tui/theme/theme.test.ts`).

### The terminal theme

Ivan asked whether the background and the rest should follow the user's system. The background and the text already did. The accents did not: they were fixed hex values. His answer to "should the accents come from the terminal's palette?" was "Por defecto" (by default). So verbum follows the user's setup: a person who chose Solarized, Gruvbox or a custom theme sees verbum in that theme's colors. Fresco and Incunable stay as choices.

| Token | Terminal theme | Why |
|---|---|---|
| `text` | the default foreground | as in every theme |
| `stone`, `dim` | the default foreground with DIM | as in the 16-color mode of Fresco and Incunable |
| `gold` | slot 3 (yellow) | the hue of gold leaf |
| `lapis` | slot 4 (blue) | the hue of lapis lazuli |
| `rubric` | slot 1 (red) | the hue of red ink; red is the rubric's only |
| `signal` | slot 6 (cyan) | the hue of the Fresco signal |
| `amber` | slot 5 (magenta) | the free hue that is not green |
| verse number | slot 3 with DIM | dimmed gold, as in every theme |
| selected row | reverse video over slot 6 | the signal slot behind text in the terminal's own background color |
| rain | slot 6, the tail with DIM | as in the 16-color mode |

The mapping started from the 16-color mode of Fresco and Incunable, and changed in three places:

- **Only the six hue slots (1-6).** The bright slots (8-15) are not dependable: Solarized puts grey tones there (slot 11 is its `base00`), so a gold on slot 11 turns grey. A theme author makes slots 1-6 readable on that theme's own background, dark or light, so one mapping serves both. The terminal theme does not need to know the terminal's mode.
- **Gold and amber apart.** The 16-color mode of Incunable put both on slot 3. Here each accent has its own slot, so no two accents share a color on a palette that keeps its hues in slots 1-6.
- **Amber on magenta.** Yellow is gold's. Red is the rubric's, and amber on red would show a warning in the color of the words of Jesus. Green (slot 2) reads as "success", and verbum has no such state. Magenta is the hue left.

No state depends on color alone. The glyphs carry it: `☞` for focus, `▸` for the selected row of the palette, `◆ ◇ ○` for the cache tier, `⚠` for a warning. The selected row of every overlay is reverse video, an attribute and not only a color.

The terminal theme is the same at every color depth: it emits slots 1-6, DIM and reverse video, never a hex value. Without colors it is the same as every theme without colors.

### Fewer colors

| Terminal | What verbum emits in Fresco and Incunable |
|---|---|
| `COLORTERM=truecolor` or `24bit` | the hex values |
| `TERM` with `256color` | the nearest slot of the 256-color palette |
| any other `TERM` | slots 0-15: bright colors in Fresco, normal colors in Incunable |
| `NO_COLOR` set, or `TERM=dumb` | no color escape, in every theme. Structure comes from attributes and glyphs: DIM for `stone` and `dim`, BOLD for `gold`, `signal` and `amber`, ITALIC for `rubric`, inverse video for the selected row. |

### Latin only in titles

The frieze shows the book's Latin name, the chapter as a Roman numeral and the genre. The overlays have Latin titles (`INDEX`, `TRANSLATIONES`, `CLAVES`). The wordmark is the inscription `VERBVM`.

Everything a person scans or types stays in English, with Arabic numerals: section names, rows, key hints, the position (`JHN·03·016`), messages. The UI language is English.

**Source of the book names.** The Nova Vulgata, editio typica altera, as published by the Holy See:

- <https://www.vatican.va/archive/bible/nova_vulgata/documents/nova-vulgata_vetus-testamentum_lt.html>
- <https://www.vatican.va/archive/bible/nova_vulgata/documents/nova-vulgata_novum-testamentum_lt.html>

The frieze uses a short form of each title (`src/tui/chrome/latin.ts`, with the full source title beside each entry):

- The words "Liber", "Prophetia", "Evangelium secundum" and "Epistula" are left out.
- A person's name is in the nominative: `IOANNES`, `ISAIAS`, `ESDRAS`.
- A numbered book keeps its genitive, because the numeral stands for the book or the letter: `I SAMVELIS`, `I REGVM`, `I PARALIPOMENON`, `I PETRI`.
- The catholic epistles keep the genitive, which tells them from the Gospels: `IACOBI`, `I IOANNIS`, `IVDAE`.
- `IVDICVM` keeps the genitive it is cited with. `PSALMI` and `PROVERBIA` are the usual nominative titles.
- A letter of Paul is named by its addressee: `AD ROMANOS`.
- Capitals are written as in an inscription: V for U.

A book with no Latin name in the table shows the name it is given.

**Genres:** `LEX` (Genesis to Deuteronomy), `HISTORIA` (Joshua to Esther), `SAPIENTIA` (Job to Song of Songs), `PROPHETAE` (Isaiah to Malachi, and Revelation), `EVANGELIVM`, `ACTVS`, `EPISTVLAE`.

### The screens

| Screen | Shell | Ghost |
|---|---|---|
| Reading | The frieze: Latin title (gold), genre (stone), translation (lapis). Verse numbers in dimmed gold. | The HUD on the last line: position, cache tier (`◆ mem`, `◇ disk`, `○ net`), key hints. Focus is the manicule `☞` and the verse number in signal. The verse text is not inverted. |
| Overlays | "Aediculae": a double-line stone frame, a gold Latin title in the top border, a matte of 3 blank columns at each side. | The prompt, the selected row, the keys of the footer. The page behind is dimmed. |
| Welcome | The inscription `VERBVM` (`VERB` in the text color, `VM` in gold), the `✦` rule, the incipit `I N · P R I N C I P I O · E R A T · V E R B V M`. | The reference prompt, and the Greek of John 1:1 falling at the sides. The rain only uses blank cells. |
| Loading | The chapter that was open stays on screen, dimmed. | Two manicules approach each other in the frieze. The HUD names what is coming in amber. |
| Error | The message keeps the text color. | `⚠` and the network state in amber. |

### Motion

- No animation delays reading. A chapter is drawn the moment it lands.
- The loading look shows only when the wait is longer than about 150 ms. A shorter load changes nothing on screen.
- The rain runs only on the welcome screen, which a start with a saved session does not show.
- `VERBUM_NO_MOTION=1` turns all motion off. A terminal that is not interactive has no motion.

### Glyphs

The glyphs `☞ ☜ ★ ✦ ⇥` can have an ambiguous width, and a console font may not have them. Each has a fallback: `VERBUM_GLYPHS=plain` uses `▶ ◀ * + Tab`, and rains the Latin of John 1:1, not the Greek. The Linux console and a dumb terminal get the plain set by default.

### Red letter

The words of Jesus in the rubric color are an option, **off by default**. `r` turns it on or off, and the choice is saved in `preferences.json` as an optional `redLetter` key.

## Alternatives considered

| Option | Why not |
|---|---|
| Keep "monochrome with one accent" and only fix the defects | The defects get fixed, but structure and live state still look the same, and there is no identity beyond a blue. |
| Paint the background ("Pintado" in the mock) | The same look in every terminal, but it overrides the user's theme and transparency. Ivan chose the terminal's own background. |
| One theme with mid-tone colors for both dark and light terminals | No single set of hues reaches 4.2:1 on both `#1e1e1e` and `#ffffff`. |
| Latin for the whole UI | A person scans and types the UI. Latin there costs speed. Latin in titles costs nothing. |
| Red letter on by default | It decorates verse text, which breaks "verses must breathe". It stays an opt-in. |
| A drop cap or superscript verse numbers | Decoration inside the verse. Rejected for the same reason. |
| Invert the focused verse | It makes the focused text harder to read. The manicule and the number mark it without touching the text. |
| Keep auto (Fresco or Incunable) as the default (2026-12-07) | verbum's hex accents then ignore the theme the user chose. Ivan wants the user's setup by default. auto stays a choice. |
| The 16-color mode of Fresco as the terminal theme (2026-12-07) | It uses the bright slots, which Solarized fills with grey tones, and the Incunable variant gives gold and amber one slot. |
| Amber on red, or on bright yellow (2026-12-07) | Red is the rubric's: a warning would share the color of the words of Jesus. Bright yellow is gold's neighbor and is grey in Solarized. |
| Black text on the signal slot for the selected row (2026-12-07) | Slot 0 is the background color in many light palettes. Reverse video uses the terminal's own background color, on any palette. |

## Consequences

- **Good:** a reader sees at a glance what is structure (Shell) and what is alive (Ghost). A light terminal works. `NO_COLOR` and terminals with few colors work. The tokens are in one file (`src/tui/theme/theme.ts`).
- **Good (2026-12-07):** by default verbum looks like the rest of the user's terminal. A light or dark terminal works without detection, because the theme author made slots 1-6 readable on that background.
- **Trade-off (2026-12-07):** in the terminal theme, verbum does not control contrast. A palette with a weak slot (a pale yellow on a light background) makes that token weak. Fresco and Incunable remain for a reader who wants measured contrast. DIM is not drawn by every terminal; there, `stone` and `dim` look like text, as in the 16-color mode.
- **Trade-off:** two hex palettes to keep within contrast. Under auto, a terminal that does not report its mode gets Fresco, which is wrong for a light terminal until the user chooses Incunable.
- **Trade-off:** auto reads the terminal's mode once at start. It does not follow a change of the terminal's mode while verbum runs. A palette `Theme` command changes the theme while verbum runs.
- **Trade-off:** inside tmux and GNU screen, verbum sets `OPENTUI_FORCE_WCWIDTH`. OpenTUI counted grapheme clusters there, which dropped characters from Devanagari names.
### The double page

A terminal of 156 columns or more shows two pages side by side, like an open book: two pages of 76 columns and a blank gutter of 4.

- The page does not grow. A line of text is as long as on a single page, because a long line is hard to read. The extra columns show more text, not wider text.
- The text goes down the left page, then down the right page. `↑` `↓` cross from one page to the other, and `[` `]` turn both.
- The Shell stays one: one frieze and one HUD across both pages. The gutter is blank. Nothing decorates it.
- The pages that a chapter does not fill stay blank. The next chapter is not pulled into view.
- Overlays keep their own width, centred. The welcome screen stays a single page.
- Below 156 columns nothing changes. `VERBUM_SPREAD=off` keeps a single page at any width.

- **The CLI is not part of this decision.** One-shot output (`verbum john 3:16`) and `--help` keep their own styling.

### Verified, and not verified

- Verified in tmux 3.6a at 60x20, 76x22, 80x24 and 96x32, in both themes, with `NO_COLOR`, and with a 16-color `TERM`. The captures of each phase are in [docs/design/captures/](../design/captures/).
- The double page was verified in tmux 3.6a at 200x50, 156x40, 155x40 and 80x24, in both themes, and with a live resize across the threshold.
- The glyphs `☞ ☜ ★ ✦ ⇥ ⚠ ◆ ◇ ○` are 1 column wide in tmux 3.6a.
- Theme detection was tested through tmux's answer to the background query (a light pane chose Incunable, a dark pane chose Fresco).
- The terminal theme was verified on the compiled binary in tmux 3.6a at 80x24 and 156x40: reading, welcome, palette, translations, keys, loading and error. The raw captures are in [docs/design/captures/b10-terminal-theme/](../design/captures/b10-terminal-theme/). They hold palette slot numbers, not colors: they emit only slots 3, 4, 5 and 6, DIM and reverse video, never a hex value. Render them with a terminal palette to see a real look.
- A tmux capture found a defect before release: OpenTUI swaps the foreground and the background of a cell with reverse video, so a selected row with no background went out as the signal slot on the signal slot, and its text vanished. The row now goes out as the signal slot on the default background, reversed. A test checks it (`tests/tui-screen.test.ts`).
- **Not verified:** iTerm2, Ghostty, kitty, WezTerm, Terminal.app, Windows Terminal, GNU screen, and a CJK locale (where Greek capitals and the dingbats can be 2 columns wide).

- **Revisit when:**
  - A terminal that people use shows the glyphs at 2 columns, or lacks them. Then change the default glyph set for it.
  - A palette token fails contrast on a common terminal theme.
  - A common terminal palette makes two accents of the terminal theme look the same, or makes one unreadable.
  - Ivan wants the theme to follow the terminal's mode while verbum runs.
