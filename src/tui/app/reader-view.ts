// Why: the reader screen. The page sits between two lines of chrome: the
// frieze above (where you are: Latin book name, Roman chapter, genre,
// translation) and the HUD below (the live state: position, translation
// code, cache tier, key hints). The verse text is never decorated.

import { SPINNER_FRAMES } from "@/cli/loading";
import type { Verse } from "@/domain/passage";
import type { ReaderState, TranslationPickerSubState } from "@/tui/reader/reader-reducer";
import { CONTINUATION_INDENT, GRID_COLUMNS, hintsFor, numberGridRows, pageWidthFor, wordWrap } from "@/tui/reader/reader-text";
import { bodyRowsFor, displayWidth, fitWidth, pageEndFrom, windowStart, wrapWidthFor } from "@/tui/reader/reader-layout";
import { AppMessage } from "@/tui/app/messages";
import type { CurrentTranslation, DimmedPage } from "@/tui/app/session";
import { friezeLayout, friezeTitle, hudLayout, positionCode, tierOf, type Glyphs } from "@/tui/chrome/chrome";
import { genreOf, spacedCapitals } from "@/tui/chrome/latin";
import type { Theme, TokenStyle } from "@/tui/theme/theme";
import { blankRow, dimText, input, plain, signalIf, text, type H, type ScreenSize } from "@/tui/app/view-kit";

// What the reader view draws with: the theme's colors and the glyph set.
export interface Look {
  readonly theme: Theme;
  readonly glyphs: Glyphs;
}

// ─── Pickers ──────────────────────────────────────────────────────────────────

// numberGrid — the chapter or verse picker. When the grid has more rows than
// `capacity`, it shows the rows around the selection.
const numberGrid = (h: H, look: Look, items: readonly number[], selectedIndex: number, capacity: number) => {
  const colWidth = String(items[items.length - 1] ?? 0).length + 1;
  const rows = numberGridRows(items);
  const first = windowStart(Math.floor(Math.max(selectedIndex, 0) / GRID_COLUMNS), rows.length, capacity);
  return h.box.style({ flexDirection: "column", marginTop: 1, marginLeft: 2 }).children(
    ...rows.slice(first, first + Math.max(1, capacity)).map((row, i) =>
      text(h).children(
        ...row.map((num, colIdx) => {
          const selected = (first + i) * GRID_COLUMNS + colIdx === selectedIndex;
          const label = String(num).padEnd(colWidth);
          return h.span
            .style(signalIf(look.theme, selected))
            .children(selected ? `${look.glyphs.manicule}${label}` : ` ${label}`);
        }),
      ),
    ),
  );
};

const paletteBody = (h: H, look: Look, state: Extract<ReaderState, { kind: "awaiting" }>, innerRows: number) => {
  const t = look.theme;
  return h.box.style({ flexDirection: "column", paddingTop: 1 }).children(
    dimText(h, t, "  Type a reference, press Enter"),
    blankRow(h),
    h.box.style({ width: 50, marginLeft: 2 }).children(
      input(h)
        .value(state.query)
        .focused(true)
        .on("input", ({ value }) =>
          AppMessage.DispatchedReaderAction({ action: { type: "QueryTyped", query: value } }),
        )
        .on("enter", AppMessage.DispatchedReaderAction({ action: { type: "QuerySubmitted" } })),
    ),
    state.parseError !== null &&
      text(h).children(h.span.style(t.amber).children(`  ${look.glyphs.warning}`), ` couldn't parse "${state.query}"`),
    state.phase === "chapter"
      ? // Above the grid: the top margin, the hint, a blank row, the input and the grid's margin.
        numberGrid(h, look, state.chapters, state.selectedIndex, innerRows - 5 - (state.parseError !== null ? 1 : 0))
      : state.suggestions.length > 0 &&
          h.box.style({ flexDirection: "column", marginTop: 1, marginLeft: 2 }).children(
            ...state.suggestions.map((s, i) => {
              const selected = i === state.selectedIndex;
              return text(h).children(
                h.span.style(signalIf(t, selected)).children(selected ? `${look.glyphs.manicule} ` : "  "),
                h.span.style(signalIf(t, selected)).children(s.displayName),
                "  ",
                h.span.style(t.dim).children(s.canonical),
              );
            }),
          ),
  );
};

// pickerColumns — the name and language columns of a picker row that is
// `inner` columns wide: marker and star (4), the name, a gap (2), the language.
export function pickerColumns(inner: number): { readonly name: number; readonly language: number } {
  const free = Math.max(0, inner - 4 - 2);
  const language = Math.min(20, Math.max(8, Math.floor(free * 0.3)));
  return { name: Math.max(0, free - language), language };
}

// The translation picker (port of PR #16): a filter input and the matching
// translations. It shows the rows around the selection, and every row is
// padded and cut by display width, so a name in any script keeps its columns
// (defect A5).
const translationPicker = (
  h: H,
  look: Look,
  picker: TranslationPickerSubState,
  currentId: string,
  inner: number,
  innerRows: number,
) => {
  const t = look.theme;
  if (picker.status === "loading") return dimText(h, t, "  Loading translations…");
  if (picker.status === "error") {
    return text(h).children(
      h.span.style(t.amber).children(`  ${look.glyphs.warning}`),
      " could not load translations — Esc to dismiss",
    );
  }
  // The row starts after a 2-column margin and stops 2 columns before the edge.
  const columns = pickerColumns(inner - 4);
  // Above the list: the input and its margin.
  const capacity = Math.max(1, innerRows - 3);
  const first = windowStart(picker.selectedIndex, picker.visibleItems.length, capacity);
  return h.box.style({ flexDirection: "column" }).children(
    h.box.style({ width: Math.min(50, Math.max(10, inner - 4)), marginLeft: 2, marginTop: 1 }).children(
      input(h)
        .value(picker.query)
        .focused(true)
        .on("input", ({ value }) =>
          AppMessage.DispatchedReaderAction({ action: { type: "TranslationPickerQueryTyped", query: value } }),
        )
        .on("enter", AppMessage.DispatchedReaderAction({ action: { type: "TranslationPickerAccepted" } })),
    ),
    h.box.style({ flexDirection: "column", marginLeft: 2 }).children(
      ...picker.visibleItems.slice(first, first + capacity).map((item, i) => {
        const selected = first + i === picker.selectedIndex;
        // Favorites come first (the reducer orders them) and carry a gold star.
        const favorite = picker.favorites.includes(item.id);
        const name = item.id === currentId ? `${item.name} (current)` : item.name;
        return text(h).children(
          h.span.style(signalIf(t, selected)).children(selected ? `${look.glyphs.manicule} ` : "  "),
          h.span.style(t.gold).children(favorite ? `${look.glyphs.star} ` : "  "),
          h.span.style(signalIf(t, selected)).children(fitWidth(name, columns.name)),
          "  ",
          h.span.style(t.dim).children(fitWidth(item.languageEnglishName, columns.language)),
        );
      }),
    ),
  );
};

// ─── The page ─────────────────────────────────────────────────────────────────

// A verse row, as in the approved mock: four columns of margin, the manicule
// (only on the focused verse), a blank column, the number right-aligned in
// three columns, two blank columns, then the text.
const VERSE_MARGIN = "    ";

const loadedBody = (
  h: H,
  look: Look,
  pageVerses: readonly Verse[],
  cursorIndex: number,
  pageStartIndex: number,
  wrapWidth: number,
  // dimmed: the page is the previous chapter, kept on screen while the next
  // one loads (Ivan, 2026-12-06): everything in the dim token, no cursor.
  dimmed = false,
) => {
  const t = look.theme;
  return h.box.style({ flexDirection: "column", paddingTop: 1 }).children(
    ...pageVerses.flatMap((v, i) => {
      const focused = !dimmed && pageStartIndex + i === cursorIndex;
      // Focus is the manicule and the verse number in the signal color. A
      // verse number is dimmed gold. The verse text is never decorated.
      const numberStyle = dimmed ? t.dim : focused ? t.signal : t.verseNumber;
      const rows = wordWrap(v.text, wrapWidth).map((line, lineIdx) =>
        text(h).children(
          ...(lineIdx === 0
            ? [
                h.span.style(focused ? t.signal : plain).children(`${VERSE_MARGIN}${focused ? look.glyphs.manicule : " "} `),
                h.span.style(numberStyle).children(`${String(v.number).padStart(3)}  `),
              ]
            : [h.span.children(CONTINUATION_INDENT)]),
          h.span.style(dimmed ? t.dim : plain).children(line),
        ),
      );
      // Blank row between verses (not after the last) — the vertical rhythm.
      return i < pageVerses.length - 1 ? [...rows, blankRow(h)] : rows;
    }),
  );
};

const readerBody = (
  h: H,
  look: Look,
  state: ReaderState,
  frame: number,
  size: ScreenSize,
  dimmed: DimmedPage | null,
) => {
  const t = look.theme;
  const pageWidth = pageWidthFor(size.columns);
  const wrapWidth = wrapWidthFor(pageWidth);
  const bodyRows = bodyRowsFor(size.rows);
  // The rows between the frieze and the HUD: the verse rows and the blank
  // row above them.
  const innerRows = bodyRows + 1;
  const page = (verses: readonly Verse[], start: number) =>
    verses.slice(start, pageEndFrom(verses, start, wrapWidth, bodyRows));
  switch (state.kind) {
    case "awaiting":
      return paletteBody(h, look, state, innerRows);
    case "loading":
      if (dimmed !== null) {
        const { passage, cursorIndex, pageStartIndex } = dimmed;
        return loadedBody(h, look, page(passage.verses, pageStartIndex), cursorIndex, pageStartIndex, wrapWidth, true);
      }
      return h.box
        .style({ paddingTop: 1 })
        .children(dimText(h, t, `  ${SPINNER_FRAMES[frame % SPINNER_FRAMES.length]} loading…`));
    case "network-error":
      return h.box
        .style({ paddingTop: 1 })
        .children(
          text(h).children(
            h.span.style(t.amber).children(`  ${look.glyphs.warning}`),
            state.reason._tag === "ChapterNotFound" ? " last chapter reached" : " could not load — network unreachable",
          ),
        );
    case "loaded": {
      const { passage, cursorIndex, pageStartIndex, versePicker } = state;
      if (state.translationPicker !== null) {
        return translationPicker(h, look, state.translationPicker, state.translationId, pageWidth, innerRows);
      }
      if (versePicker !== null) {
        return numberGrid(
          h,
          look,
          Array.from({ length: passage.verses.length }, (_, i) => i + 1),
          versePicker.selectedIndex,
          innerRows - 1,
        );
      }
      return loadedBody(h, look, page(passage.verses, pageStartIndex), cursorIndex, pageStartIndex, wrapWidth);
    }
  }
};

// ─── Chrome ───────────────────────────────────────────────────────────────────

const rule = (h: H, t: Theme, glyph: string, width: number) => h.text.style(t.stone).children(glyph.repeat(width));

// The frieze: the Latin title in gold, the genre in spaced stone capitals,
// the translation name in lapis. The palette has no chapter: it shows the
// wordmark's name.
const frieze = (h: H, t: Theme, state: ReaderState, translation: CurrentTranslation, width: number) => {
  const hasChapter = state.kind !== "awaiting";
  const title = hasChapter ? friezeTitle(state.ref.book, state.ref.chapter) : "VERBVM";
  const genre = hasChapter ? spacedCapitals(genreOf(state.ref.book) ?? "") : "";
  const name = hasChapter ? state.translationName : translation.name;
  const f = friezeLayout(title, genre, name, width);
  return text(h).children(
    h.span.style(t.gold).children(f.left),
    f.gapLeft,
    h.span.style(t.stone).children(f.center),
    f.gapRight,
    h.span.style(t.lapis).children(f.right),
  );
};

// One segment of the HUD's state: a string in a token's style.
type Segment = readonly [style: TokenStyle | typeof plain, value: string];

// The HUD's state segments: the position in the signal color, the translation
// code in lapis, the cache tier. The network tier and an error are amber.
const hudState = (look: Look, state: ReaderState, translation: CurrentTranslation): Segment[] => {
  const t = look.theme;
  const bar: Segment = [t.dim, " │ "];
  switch (state.kind) {
    case "awaiting":
      return [[t.signal, "VERBVM"], bar, [t.lapis, translation.id], bar, [t.signal, look.glyphs.memory], [t.dim, " ready"]];
    case "loading":
      return [
        [t.signal, positionCode(state.ref.book, state.ref.chapter, state.ref.verses.start)],
        bar,
        [t.lapis, state.translationId],
        bar,
        [t.amber, `${look.glyphs.network} net`],
      ];
    case "network-error":
      return [
        [t.signal, positionCode(state.ref.book, state.ref.chapter)],
        bar,
        [t.lapis, state.translationId],
        bar,
        [t.amber, state.reason._tag === "ChapterNotFound" ? `${look.glyphs.network} net  not found` : `${look.glyphs.network} net  unreachable`],
      ];
    case "loaded": {
      const verse = state.passage.verses[state.cursorIndex]?.number ?? state.ref.verses.start;
      const tier = tierOf(state.passage.source, look.glyphs);
      return [
        [t.signal, positionCode(state.ref.book, state.ref.chapter, verse)],
        bar,
        [t.lapis, state.translationId],
        ...(tier === undefined
          ? []
          : ([bar, [state.passage.source === "network" ? t.amber : t.signal, tier.glyph], [t.dim, ` ${tier.label}`]] as Segment[])),
      ];
    }
  }
};

const hud = (h: H, look: Look, state: ReaderState, translation: CurrentTranslation, width: number) => {
  const segments = hudState(look, state, translation);
  const leftWidth = 1 + segments.reduce((n, [, value]) => n + displayWidth(value), 0);
  const layout = hudLayout({ leftWidth, hints: hintsFor(state, look.glyphs), width });
  return text(h).children(
    " ",
    ...segments.map(([style, value]) => h.span.style(style).children(value)),
    layout.gap,
    h.span.style(look.theme.dim).children(layout.hints),
  );
};

// The page is at most 76 columns, centred. It fills the terminal height, so
// the HUD is always the last row (defect A2).
export function readerView(
  h: H,
  look: Look,
  state: ReaderState,
  translation: CurrentTranslation,
  frame: number,
  size: ScreenSize,
  dimmed: DimmedPage | null = null,
) {
  const t = look.theme;
  const pageWidth = pageWidthFor(size.columns);
  return h.box.style({ flexDirection: "column", alignItems: "center", flexGrow: 1 }).children(
    h.box.style({ flexDirection: "column", width: pageWidth, flexGrow: 1 }).children(
      rule(h, t, "═", pageWidth),
      frieze(h, t, state, translation, pageWidth),
      rule(h, t, "─", pageWidth),
      h.box
        .style({ flexDirection: "column", flexGrow: 1, overflow: "hidden" })
        .children(readerBody(h, look, state, frame, size, dimmed)),
      rule(h, t, "─", pageWidth),
      hud(h, look, state, translation, pageWidth),
    ),
  );
}
