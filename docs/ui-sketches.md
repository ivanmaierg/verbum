# UI Sketches

Visual design for the TUI: the tokens, the screens as they are built, and the rules that keep every screen consistent. This doc complements [user-flow.md](user-flow.md), which says *what* views exist and *how* they connect.

The decision behind this design is [ADR 0012](decisions/0012-visual-identity-shell-and-ghost.md). The approved mock is [design/shell-ghost-mock.html](design/shell-ghost-mock.html): open it in a browser to see the six screens in Fresco and Incunable. Real captures of the binary, per phase, are in [design/captures/](design/captures/).

## The rule: Shell and Ghost

- **Shell** is structure and text. It has Renaissance forms: a frieze with spaced Roman capitals, Latin titles, double-line frames.
- **Ghost** is everything alive: the cursor, focus, selection, loading, network and cache state. It has one signal color.

Three things never change:

- verbum does **not** paint the background.
- verbum does **not** force a base text color. Verse text is the terminal's default foreground.
- **Verses must breathe.** Verse text is never decorated: no drop cap, no superscript numbers, no inverse on focus. The verse number is in the gutter, and a blank line is between verses.

## Style legend

Three themes share one token set:

- **terminal** (the default) takes every accent from the terminal's own 16 colors. verbum then looks like the user's terminal theme (Solarized, Gruvbox or a custom one).
- **Fresco** is verbum's palette for a dark terminal.
- **Incunable** is verbum's palette for a light terminal.

A fourth choice, **auto**, is Fresco or Incunable: verbum asks the terminal whether it is dark or light. `VERBUM_THEME=terminal|fresco|incunable|auto` chooses the theme, and it wins. If not, the saved choice applies. The palette commands `Theme terminal`, `Theme Fresco`, `Theme Incunable` and `Theme auto` switch the theme at once and save the choice in `preferences.json`.

| Token | terminal | Fresco | Incunable | Use | Example |
|---|---|---|---|---|---|
| `text` | terminal default | terminal default | terminal default | what a person reads | verse text, the typed query, list rows |
| `stone` | text, DIM | `#a08e72` | `#857052` | rules and frames | `═══`, `───`, `╔══╗`, the genre in the frieze |
| `dim` | text, DIM | `#978c7a` | `#6f634a` | hints and labels | key hints, section headers, the page behind an overlay |
| `gold` | slot 3 (yellow) | `#d9b24c` | `#7d5a0c` | identity | `VM` of the wordmark, `IOANNES · III`, `★`, verse numbers (dimmed) |
| `lapis` | slot 4 (blue) | `#8eaaf5` | `#2a4b9b` | the translation | `Berean Standard Bible`, `BSB`, a command to type |
| `rubric` | slot 1 (red) | `#e59a80` | `#a8321e` | red letter | the words of Jesus, only when the option is on |
| `signal` | slot 6 (cyan) | `#5fe8d2` | `#00665f` | the ghost | `☞`, the focused verse number, `JHN·03·016`, the selected row, `▸` |
| `amber` | slot 5 (magenta) | `#f2a93b` | `#8f5100` | warnings | `⚠`, `○ net`, a notice in the HUD |

In Fresco and Incunable, every text color is 4.2:1 or better on the backgrounds tested. The terminal theme has no hex value: the terminal's palette decides each color. The tokens are in `src/tui/theme/theme.ts`.

**The selected row.** Fresco and Incunable put the signal color behind text in the ground color the theme was measured on. The terminal theme uses reverse video over the signal slot: the terminal draws its signal color behind text in its own background color, on any palette.

**With fewer colors.** The terminal theme is the same at every color depth. In Fresco and Incunable, a 256-color terminal gets the nearest palette slot, and a 16-color terminal gets slots 0-15. With `NO_COLOR`, there is no color at all, in every theme: `stone` and `dim` are DIM, `gold`, `signal` and `amber` are BOLD, `rubric` is ITALIC, and the selected row is inverse video.

**Glyphs.** `☞ ☜ ★ ✦ ⇥ ⚠ ◆ ◇ ○`. Each has a fallback: `VERBUM_GLYPHS=plain` gives `▶ ◀ * + Tab ! # = o`.

## Visual identity

The brand is **`verbum`**: Latin for "the Word" (John 1:1).

### The wordmark

The wordmark is the inscription **`VERBVM`**, rendered with `figlet` in the **ANSI Shadow** font. It has two tones: `VERB` in the terminal's text color and `VM` in gold. `bun run generate:banner` (script: `scripts/generate-banner.ts`) writes it to `src/cli/banner.ts` as two arrays of lines (`BANNER_TEXT_LINES`, `BANNER_GOLD_LINES`). Do not edit that file by hand. `figlet` is a `devDependency`: it does not ship at runtime.

```
██╗   ██╗███████╗██████╗ ██████╗ ██╗   ██╗███╗   ███╗
██║   ██║██╔════╝██╔══██╗██╔══██╗██║   ██║████╗ ████║
██║   ██║█████╗  ██████╔╝██████╔╝██║   ██║██╔████╔██║
╚██╗ ██╔╝██╔══╝  ██╔══██╗██╔══██╗╚██╗ ██╔╝██║╚██╔╝██║
 ╚████╔╝ ███████╗██║  ██║██████╔╝ ╚████╔╝ ██║ ╚═╝ ██║
  ╚═══╝  ╚══════╝╚═╝  ╚═╝╚═════╝   ╚═══╝  ╚═╝     ╚═╝
```

### The motif: `✦`

The `✦` stays as the identity's small mark. Today it is in the rule of the welcome screen: `──────────────  ✦  ──────────────`.

### Latin only in titles

Latin is for titles: the frieze (`IOANNES · III`, `E V A N G E L I V M`), the overlay titles (`INDEX`, `TRANSLATIONES`, `CLAVES`), the wordmark and the incipit. Everything a person scans or types is in English, with Arabic numerals.

- The book names are the Nova Vulgata titles in a short form, with V for U in capitals: `GENESIS`, `PSALMI`, `IOANNES`, `AD ROMANOS`, `I IOANNIS`, `APOCALYPSIS`. The table and its rules are in `src/tui/chrome/latin.ts`.
- The genres are `LEX`, `HISTORIA`, `SAPIENTIA`, `PROPHETAE`, `EVANGELIVM`, `ACTVS`, `EPISTVLAE`.
- A chapter is a Roman numeral in the frieze (`CXIX`) and an Arabic number everywhere else (`PSA·119·105`).

## Welcome screen

The first run, when there is no saved session. A start with a saved session opens the chapter, not this screen.

```
 Ν     Τ
 Α     Ο   ██╗   ██╗███████╗██████╗ ██████╗ ██╗   ██╗███╗   ███╗
 Ρ     Ν   ██║   ██║██╔════╝██╔══██╗██╔══██╗██║   ██║████╗ ████║
 Χ     Θ   ██║   ██║█████╗  ██████╔╝██████╔╝██║   ██║██╔████╔██║
 Η     Ε   ╚██╗ ██╔╝██╔══╝  ██╔══██╗██╔══██╗╚██╗ ██╔╝██║╚██╔╝██║
 Η     Ο    ╚████╔╝ ███████╗██║  ██║██████╔╝ ╚████╔╝ ██║ ╚═╝ ██║
       Ν     ╚═══╝  ╚══════╝╚═╝  ╚═╝╚═════╝   ╚═══╝  ╚═╝     ╚═╝    Θ
       Ε                                                  v0.1.0    Ε
       Ν                                                            Ο
                     ──────────────  ✦  ──────────────              Ν
     Ν                                                              Ε
     Ε        I N · P R I N C I P I O · E R A T · V E R B V M       Ν
     Ν                          Ioannes I, 1                            Λ
     Α                                                                  Ο
     Ρ                                                                Σ Γ
     Χ                           ▸ john 3▌                            Η Ο
                                                                      Ν Σ
                 ↵ open John 3   ·   / palette                        Π
                                                                      Ρ   Ν
   Ν                                                                  Ο   Θ
────────────────────────────────────────────────────────────────────────────
 VERBVM │ BSB │ ◆ ready                        type a reference, then Enter
```

**Visual rules:**

- `VERB` is `text`, `VM` is `gold`. The version is `dim`. The rule is `stone` with a `gold` `✦`.
- The incipit `I N · P R I N C I P I O · E R A T · V E R B V M` is `stone`. `Ioannes I, 1` is `dim`.
- The prompt `▸` and the cursor `▌` are `signal`. What the reader typed is `text`.
- The keys (`↵`, `/`, `q`) are `signal`, their words `dim`. The hint names what Enter does: `open John 3`, `browse John`. `q quit` shows only while the prompt is empty. The sketch has a typed prompt, so it has no `q quit`: once something is typed, `q` is a letter.
- The HUD is the last row, as in the reading view.
- **The rain** is the Greek of John 1:1 (`ΕΝ ΑΡΧΗ ΗΝ Ο ΛΟΓΟΣ …`) in four columns at each side. The head of a drop is `signal`; its tail fades into the ground. **The rain only uses blank cells**: a drop skips a row where its column is inside the row's content or next to it.

**Keys:** the keys type the reference. Backspace removes. Enter opens it. `/`, Tab and the arrows open the palette, which keeps what was typed. `q` quits while the prompt is empty; once something is typed, `q` is a letter of the reference. Ctrl+C quits at any time.

**Motion:** the rain moves every 110 ms. `VERBUM_NO_MOTION=1` stops it.

## Reading view

The default and most-used view. The page is at most 76 columns wide, centred, with no side borders. A terminal of 156 columns or more shows two pages ([the double page](#the-double-page)).

```
════════════════════════════════════════════════════════════════════════════
 IOANNES · III              E V A N G E L I V M       Berean Standard Bible
────────────────────────────────────────────────────────────────────────────

       14  Just as Moses lifted up the snake in the wilderness, so the
           Son of Man must be lifted up,

       15  that everyone who believes in Him may have eternal life.

    ☞  16  For God so loved the world that He gave His one and only
           Son, that everyone who believes in Him shall not perish but
           have eternal life.

       17  For God did not send His Son into the world to condemn the
           world, but to save the world through Him.

────────────────────────────────────────────────────────────────────────────
 JHN·03·016 │ BSB │ ◆ mem     n p chapter  t translation  / palette  q quit
```

**The frieze** (Shell) says where the reader is:

- Left: the Latin book name and the Roman chapter, in `gold`.
- Centre: the genre in spaced capitals, in `stone`. In a narrow terminal the genre is dropped first.
- Right: the translation name, in `lapis`.
- A double rule above it and a single rule below it, in `stone`.

**The HUD** (Ghost) is always the last line:

- The position `JHN·03·016` (book, chapter, verse) in `signal`.
- The translation code in `lapis`.
- The cache tier: `◆ mem`, `◇ disk` (both `signal`), `○ net` (`amber`). It says where this copy of the chapter came from.
- `red letter` in `rubric`, while that option is on.
- A notice in `amber`, when there is one: `⚠ last chapter reached`.
- The key hints in `dim`, at the right. Hints that do not fit are dropped from the left.

**The verses:**

- A verse row is: 4 columns of margin, the manicule, a blank column, the number right-aligned in 3 columns, 2 blank columns, then the text at column 11.
- The verse number is dimmed `gold`.
- **Focus** is the manicule `☞` and the verse number, both in `signal`. The verse text is not inverted and not recolored.
- A blank line is between verses.
- A page holds the verses that fit the terminal's rows. `[` and `]` move by that page.

### The double page

A terminal of 156 columns or more shows two pages side by side, like an open book. Here each page is cut to fit this document.

```
════════════════════════════════════════════════════════ ⋯ ═════════════════════════════════════════════════════════
 IOANNES · III                               E V A N G E L I V M                               Berean Standard Bible
──────────────────────────────────────────────────────── ⋯ ─────────────────────────────────────────────────────────

    ☞   1  Now there was a man of the Pharisees named …          12  If I have told you about earthly things and …
           leader of the Jews.                                       believe, how will you believe if I tell you …
                                                                     things?
        2  He came to Jesus at night and said, “Rabbi, …
           are a teacher who has come from God. For no …         13  No one has ascended into heaven except the …
           perform the signs You are doing if God were …             from heaven— the Son of Man.

──────────────────────────────────────────────────────── ⋯ ─────────────────────────────────────────────────────────
 JHN·03·001 │ BSB │ ◆ mem                    r red letter  ↑↓ verse  [ ] page  n p chapter  ? keys  / palette  q quit
```

- **Threshold:** two pages of 76 columns and a gutter of 4, so 156 columns. One column less is a single page. A wider terminal centres the 156 columns.
- **Text flow:** down the left page, then down the right page. The right page continues where the left one ends. A page keeps its 76 columns, so a line of text is no longer than on a single page.
- **Movement:** `↑` `↓` move through the verses and cross from one page to the other. `[` `]` turn both pages. `n` `p` change the chapter. The manicule is on the page that holds the focused verse.
- **Chrome:** one frieze and one HUD, across both pages. The gutter is blank: no rule, no glyph.
- **Chapter end:** the pages that the chapter does not fill stay blank. The next chapter is not pulled into view.
- **Overlays** stay centred with their own maximum width (58 columns), over the gutter. The rows they take are cleared across both pages.
- **Loading:** both pages are dimmed, and the manicules approach in the one frieze.
- **Error page:** the chrome is across both pages. The message is on the left page, where the reading starts.
- **Welcome:** a single page of 76 columns, centred. The inscription and the prompt are one block; two pages have nothing to add.
- **Resize:** when the terminal crosses the threshold, the view switches between one page and two at once. The focused verse stays on screen.
- **Switch:** `VERBUM_SPREAD=off` keeps a single page at any width.

## Overlays (aediculae)

An overlay is an "aedicula": a double-line `stone` frame, a `gold` Latin title in the top border, a matte of 3 blank columns at each side, and its key hints inside. The page behind it (frieze, verses, HUD) is dimmed. The overlay clears the page's whole width on its rows.

The frame is at most 58 columns wide. It starts 3 rows from the top (2 in a short terminal) and is never taller than the terminal less 2 rows above and below. Lists show the rows that fit, around the selection.

### INDEX: the command palette

```
════════════════════════════════════════════════════════════════════════════
 IOANNES · III              E V A N G E L I V M       Berean Standard Bible
────────────────────────────────────────────────────────────────────────────
         ╔════════════════════════ INDEX ═════════════════════════╗
         ║  ▸ john 3                                              ║
         ║  ────────────────────────────────────────────────────  ║
         ║  References                                            ║
         ║  ▸ John 3          chapter 3 of 21                     ║
         ║    1 John 3        chapter 3 of 5                      ║
         ║                                                        ║
         ║  Books                                                 ║
         ║    John            21 chapters                         ║
         ║    1 John          5 chapters                          ║
         ║                                                        ║
         ║  Commands                                              ║
         ║    Switch translation                                  ║
         ║  ────────────────────────────────────────────────────  ║
         ║  ⇥ complete   ↑↓ move   ↵ open   esc cancel            ║
         ╚════════════════════════════════════════════════════════╝
────────────────────────────────────────────────────────────────────────────
 JHN·03·016 │ BSB │ ◆ mem     n p chapter  t translation  / palette  q quit
```

**Sections.** An empty section is hidden.

| Section | Rows | Enter |
|---|---|---|
| References | The query as typed, when it parses, then the same chapter and verse in the other books that match | Opens the reference |
| Books | The matching books, with their chapter count | Opens the book's chapter grid (below) |
| Commands | `Switch translation`, `Red letter`, `Theme terminal`, `Theme Fresco`, `Theme Incunable`, `Theme auto`, `Show keybindings`, `Quit` | Runs the command |

- `Show keybindings` opens the keys view (`CLAVES`, below).
- A `Theme` command switches the theme at once and saves the choice. Its detail says what the theme is for: `the terminal's colors`, `for a dark terminal`, `for a light terminal`, `Fresco or Incunable`.
- The selected row is the `signal` color behind the text (reverse video in the terminal theme). The top row is selected as the reader types. An empty query selects nothing.
- Tab completes the selected row: a book opens its chapter grid, a reference becomes the query.
- Section headers are `dim`. The keys of the footer are `signal`, their words `dim`.
- A query that does not parse shows `⚠ couldn't parse "…"` under the prompt (`⚠` in `amber`). The palette stays open.
- **`q`** quits while the input is empty. Once something is typed, `q` is a letter, so a query can hold one, and the HUD behind drops `q quit`. In the chapter grid the input holds the book name, so `q` is always a letter there. Ctrl+C quits at any time.
- **A reference or a chapter opened from the palette** loads as `n` and `p` do: the chapter the palette opened over stays on screen (see Loading).

**The chapter grid** is the palette's second step, and **the verse grid** its third. Both are number grids in the same frame, 10 cells per row. The selected cell has the manicule, in `signal`.

```
         ╔════════════════════════ INDEX ═════════════════════════╗
         ║  ▸ Psalms                                              ║
         ║  ────────────────────────────────────────────────────  ║
         ║  Pick a chapter — Psalms                               ║
         ║  1    2    3    4    5    6    7    8    9    10       ║
         ║  11   12   13   14   15   16   17   18   19   20       ║
         ║ ☞21   22   23   24   25   26   27   28   29   30       ║
         ║  ────────────────────────────────────────────────────  ║
         ║  ←↑↓→ move   ↵ open   esc back                         ║
         ╚════════════════════════════════════════════════════════╝
```

### TRANSLATIONES: the translation picker

```
         ╔════════════════════ TRANSLATIONES ═════════════════════╗
         ║                                                        ║
         ║  ▸ type to filter                                      ║
         ║  ────────────────────────────────────────────────────  ║
         ║  ★ eng_kja  King James Version + Apocrypha   English   ║
         ║    BSB      Berean Standard Bible (current)  English   ║
         ║    kud_wbt  Yaubada Yana Walo Yemidi Vauvau… 'Auhela…  ║
         ║    aau_wbt  God so Sokior-ok Iwon            Abau      ║
         ║  ────────────────────────────────────────────────────  ║
         ║  ⇥ favorite   ↵ switch   esc close                     ║
         ╚════════════════════════════════════════════════════════╝
```

- **Order:** the favorites, then the translation being read, then the rest by language. With 1000+ translations from helloao.org, favorites turn the picker from "endless scroll" into "two keys".
- **A row:** the favorite star in `gold`, the translation code in `lapis`, the name in `text`, the language in `dim`. The translation being read has `(current)`.
- Every column is padded and cut by display width, so a name in any script keeps the frame's border in place.
- **Keys:** type to filter. `↑ ↓` move. `Enter` switches. `Tab` toggles the favorite (not `f`: the filter takes every letter). `Esc` closes. `q` is a letter here, also in an empty filter (a filter can start with it); Ctrl+C quits.

### CLAVES: the keys

```
════════════════════════════════════════════════════════════════════════════
 IOANNES · III              E V A N G E L I V M       Berean Standard Bible
────────────────────────────────────────────────────────────────────────────
         ╔════════════════════════ CLAVES ════════════════════════╗
         ║  Reading                                               ║
         ║    ↑ ↓           move one verse                        ║
         ║    [ ]           previous and next page                ║
         ║    n p           next and previous chapter             ║
         ║    t             pick a translation                    ║
         ║    r             red letter on or off                  ║
         ║    /             open the palette                      ║
         ║    ?             show the keys                         ║
         ║    q             quit                                  ║
         ║                                                        ║
         ║  Palette                                               ║
         ║    type          a reference, a book or a command      ║
         ║    ↑ ↓           move through the rows                 ║
         ║    Tab           complete the selected row             ║
         ║  ────────────────────────────────────────────────────  ║
         ║  ↑↓ scroll   esc close   rows 1-14 of 50               ║
         ╚════════════════════════════════════════════════════════╝
 JHN·03·016 │ BSB │ ◆ mem          t translation  ? keys  / palette  q quit
```

- **Opens** with `?` where there is no text input (reading, the verse grid), and with the palette's `Show keybindings` command. **Escape** closes it and returns to the view behind.
- **Groups:** Reading, Palette, Chapter grid, Verse grid, Translation picker, Welcome, This list. The group names are `dim`.
- **A row:** the key in `signal`, its description in `text`. `type` stands for the characters a text prompt takes.
- **`q`** has the row `quit` where nothing is typed (Reading, Verse grid, This list) and `quit, when nothing is typed` in the Palette and Welcome groups. The Chapter grid and Translation picker groups have no `q` row: `q` is a letter there.
- **It scrolls.** The list is taller than the frame, so `↑ ↓` scroll it one row at a time, and the footer says which rows are on screen (`rows 1-14 of 50`). No row is cut: every label and description fits the frame at 60 columns.
- **It cannot drift from the real keys.** The view lists the keymap (`src/tui/app/keymap.ts`), and the key handler (`messageForKey`) handles a key only through the same keymap. A test fails when a handled key is not a row of the keymap, and when a row's key is not handled.
- While it is open, no other overlay is drawn and the other keys do nothing.

## Loading

While a chapter that is not cached loads (after `n`, `p`, a translation switch, or a reference or a chapter opened from the palette):

```
════════════════════════════════════════════════════════════════════════════
 IOANNES · III           ──☞                    ☜──   Berean Standard Bible
────────────────────────────────────────────────────────────────────────────
       (the chapter that was open, dimmed)
────────────────────────────────────────────────────────────────────────────
 JHN·04·001 │ BSB │ ○ net ··                              loading chapter 4
```

- **A load shorter than about 150 ms changes nothing on screen.** The chapter that was open stays as it is until the new one is drawn.
- **A longer load** dims the chapter. Two manicules approach each other in the frieze (`signal`, with `stone` rules). The HUD names what is coming: the position of the target, `○ net` with its dots in `amber`, and `loading chapter 4`.
- **The chapter is drawn the moment it lands.** After a visible load, the joined manicules `────────────☞☜────────────` stay in the frieze for about 300 ms, and the HUD says `arrived`.
- `VERBUM_NO_MOTION=1`: the manicules stand still, and there is no arrival.

## Error states

Errors are loud and actionable. Never silent.

### A chapter that cannot be opened, with a chapter on screen

The chapter on screen stays. The HUD says what happened, in `amber`, until the next key:

```
 JHN·21·025 │ BSB │ ⚠ last chapter reached                / palette  q quit
 JHN·03·016 │ BSB │ ⚠ John 4 is not in Berean Standard Bible       q quit
 JHN·03·016 │ BSB │ ⚠ could not load John 4: network unreachable   q quit
```

`n` on the last chapter of a book and `p` on the first one never request a chapter that the book does not have.

### A first reference that cannot be opened (the error page)

```
════════════════════════════════════════════════════════════════════════════
 IOANNES · III              E V A N G E L I V M       Berean Standard Bible
────────────────────────────────────────────────────────────────────────────

       ⚠  Could not load this chapter.

          The Bible API is unreachable, and this chapter is not in the
          local cache yet.

          Try
            • Check your network
            • Switch to a chapter or translation you already read
            • Run verbum sync BSB to read offline

────────────────────────────────────────────────────────────────────────────
 JHN·03 │ BSB │ ○ net  unreachable                        / palette  q quit
```

- `⚠` and the network state are `amber`. **The text keeps its color.** `Try` is `dim`, the bullets `stone`, a command to type `lapis`.
- The page has a copy for each failure: no network, a chapter the translation does not have, a translation that is not listed, an answer verbum cannot read.

## Red letter (an option, off by default)

With the option on, the words of Jesus are the `rubric` color. The narrator's words in the same verse keep the text color. `r` turns the option on or off; the palette has a `Red letter` command. The choice is saved.

```
        3  Jesus replied, “Truly, truly, I tell you, no one can see the      <- from “Truly on: rubric
           kingdom of God unless he is born again. ”
```

Without the option, every verse is the terminal's text color. Which words are marked comes from the translation (BSB marks them).

## Views that are not built yet

The Book List and the Chapter List below are sketches from before the identity (ADR 0012). They are **not built**. Today the palette's Books section and its chapter grid do this work. When these views are built, they follow the identity: a frieze and a HUD, no side borders, tokens and not a single accent.

### Book List view

All 66 books, grouped by Old / New Testament. Two-column layout uses width efficiently. Filter input lives at the top.

```
┌─ Books ─ Berean Standard Bible ──────────────────────────────────┐
│  Filter:                                                         │
│                                                                  │
│  Old Testament (39)                                              │
│  ▶ Genesis        50 chapters       Exodus         40 chapters   │
│    Leviticus      27 chapters       Numbers        36 chapters   │
│    Deuteronomy    34 chapters       Joshua         24 chapters   │
│    Judges         21 chapters       Ruth            4 chapters   │
│    1 Samuel       31 chapters       2 Samuel       24 chapters   │
│    1 Kings        22 chapters       2 Kings        25 chapters   │
│    ...                                                           │
│                                                                  │
│  New Testament (27)                                              │
│    Matthew        28 chapters       Mark           16 chapters   │
│    Luke           24 chapters       John           21 chapters   │
│    Acts           28 chapters       Romans         16 chapters   │
│    ...                                                           │
│                                                                  │
├──────────────────────────────────────────────────────────────────┤
│  type to filter  •  j/k move  •  Enter open  •  Esc back  •  q   │
└──────────────────────────────────────────────────────────────────┘
```

When filtering, non-matching items disappear and the matches collapse into a single section:

```
┌─ Books ─ Berean Standard Bible ──────────────────────────────────┐
│  Filter: joh_                                                    │
│                                                                  │
│  Matches (4)                                                     │
│  ▶ John          21 chapters                                     │
│    1 John         5 chapters                                     │
│    2 John         1 chapter                                      │
│    3 John         1 chapter                                      │
│                                                                  │
├──────────────────────────────────────────────────────────────────┤
│  type to filter  •  j/k move  •  Enter open  •  Esc clear        │
└──────────────────────────────────────────────────────────────────┘
```

### Chapter List view

For one book, all chapters laid out as a numeric grid. Quick to scan, easy to jump.

```
┌─ John ─ 21 chapters ─ Berean Standard Bible ─────────────────────┐
│                                                                  │
│   ▶ 1     2     3     4     5     6     7     8     9    10     │
│    11    12    13    14    15    16    17    18    19    20     │
│    21                                                            │
│                                                                  │
├──────────────────────────────────────────────────────────────────┤
│  hjkl move  •  Enter open  •  Esc back to books  •  q quit       │
└──────────────────────────────────────────────────────────────────┘
```

Each chapter cell is a fixed width (5 chars). The selected chapter is marked like the selected cell of the palette's grid.

## CLI output formats

Three output modes, selectable with `--format`. The default is TTY-aware (`text`).

The one-shot CLI keeps its own styling: ADR 0012 covers the TUI. The token names in this section (`accent`, `muted`, `primary`) are the CLI's, not the TUI's.

### Default — TTY interactive

```
$ verbum john 3:16

  John 3:16 — Berean Standard Bible

  16 For God so loved the world that He gave His one and only
     Son, that everyone who believes in Him shall not perish
     but have eternal life.
```

Reference header in `accent` bold. Verse number in `muted`. Verse text in `primary`. Soft-wrapped at terminal width.

### Default — piped (auto-detected non-TTY)

```
$ verbum john 3:16 | cat
John 3:16 (BSB)
16 For God so loved the world that He gave His one and only Son, that everyone who believes in Him shall not perish but have eternal life.
```

No colors, no soft-wrapping (single line per verse), single newline between header and content. Stable and grep-friendly.

### `--format markdown`

```
$ verbum john 3:16 --format markdown
> **John 3:16** — *Berean Standard Bible*
>
> <sup>16</sup> For God so loved the world that He gave His one and only Son, that everyone who believes in Him shall not perish but have eternal life.
```

Paste-friendly into notes, README files, or messages. Verse numbers as `<sup>` so they render small in any markdown viewer.

### `--format json`

```
$ verbum john 3:16 --format json
{
  "translation": {
    "id": "BSB",
    "name": "Berean Standard Bible",
    "language": "eng"
  },
  "reference": {
    "book": "JHN",
    "bookName": "John",
    "chapter": 3,
    "verses": [16]
  },
  "verses": [
    {
      "number": 16,
      "text": "For God so loved the world that He gave His one and only Son, that everyone who believes in Him shall not perish but have eternal life."
    }
  ]
}
```

Schema-stable across versions. Each verse is a discrete object — an LLM can quote them individually without parsing prose. This is the foundation v11 (MCP server mode) builds on.

## Layout rules

| Element | Rule |
|---|---|
| Page width | at most 76 columns, centred; a narrower terminal gives it every column |
| Double page | at 156 columns or more: two pages of 76 columns and a blank gutter of 4, centred; `VERBUM_SPREAD=off` keeps one page |
| Frieze, rules and HUD | as wide as the page, or as both pages and the gutter |
| Frieze | 3 rows: a double rule, the frieze line, a single rule |
| HUD | 2 rows: a single rule and the HUD line, **always the last rows** |
| Verse rows | the rows between them, less one blank row at the top |
| Verse prefix | 11 columns: margin (4), manicule (1), blank (1), number (3), blank (2) |
| Right margin of the text | 5 columns on a full page, 2 on a narrow one |
| Reading page | as many verses as fit the verse rows (wrapped rows and one blank row between verses); `[` `]` move by that page, or by both pages of a double page |
| Key hints | hints that do not fit are dropped from the left; a single hint that does not fit is cut |
| Overlay | a frame of at most 58 columns, a matte of 3 columns at each side, 3 rows from the top (2 below 22 rows), at most the terminal's rows less 4 |
| Minimum terminal size | 60 columns × 20 rows (below that, verbum says so and does not start) |
| Widths | every pad and cut uses display width, not string length |

## Typography

| Element | Style |
|---|---|
| Verse text | `text` (the terminal's default foreground), never decorated |
| Verse number | dimmed `gold`, right-aligned in 3 columns |
| Focused verse | the manicule `☞` and the number in `signal`; the text is unchanged |
| Words of Jesus | `rubric`, only with the red letter option on |
| Frieze title | `gold`, Latin capitals with V for U, Roman chapter |
| Frieze genre | `stone`, spaced capitals |
| Translation name and code | `lapis` |
| Rules and frames | `stone` |
| Position in the HUD | `signal` |
| Cache tier | `signal` glyph (`amber` for the network), `dim` label |
| Key hints | `dim`; in an overlay's footer the key is `signal` and its word `dim` |
| Section headers | `dim` |
| Selected row of an overlay | the `signal` color behind the text |
| Warning (`⚠`), a notice, the network state | `amber`; the message text keeps its color |
| The page behind an overlay or a visible load | every token `dim` |

## What this doc is *not*

- **Not the decision record.** The reasons, the alternatives and what was verified are in [ADR 0012](decisions/0012-visual-identity-shell-and-ghost.md).
- **Not implementation.** The code is in `src/tui/theme/` (tokens), `src/tui/chrome/` (pure layout and the Latin data) and `src/tui/app/` (the views).
- **Not the user manual.** That is the README.
