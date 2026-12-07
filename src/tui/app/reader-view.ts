// Why: the reader screen. The page sits between two lines of chrome: the
// frieze above (where you are: Latin book name, Roman chapter, genre,
// translation) and the HUD below (the live state: position, translation
// code, cache tier, key hints). The verse text is never decorated. The
// palette and the pickers open over the page, which is then dimmed.

import { SPINNER_FRAMES } from "@/cli/loading";
import type { Verse } from "@/domain/passage";
import type { ReaderState } from "@/tui/reader/reader-reducer";
import { CONTINUATION_INDENT, hintsFor, pageWidthFor, wordWrap } from "@/tui/reader/reader-text";
import { bodyRowsFor, displayWidth, pageEndFrom, wrapWidthFor } from "@/tui/reader/reader-layout";
import type { CurrentTranslation, DimmedPage } from "@/tui/app/session";
import { friezeLayout, friezeTitle, hudLayout, positionCode, tierOf, type Glyphs } from "@/tui/chrome/chrome";
import { genreOf, spacedCapitals } from "@/tui/chrome/latin";
import { dimmedTheme, type Theme, type TokenStyle } from "@/tui/theme/theme";
import { blankRow, dimText, plain, text, type H, type ScreenSize } from "@/tui/app/view-kit";
import { paletteOverlay, translationsOverlay, versePickerOverlay } from "@/tui/app/overlay-view";

// What the reader view draws with: the theme's colors and the glyph set.
export interface Look {
  readonly theme: Theme;
  readonly glyphs: Glyphs;
}

// The state whose page the chrome describes: the view behind the palette
// when there is one, the state itself otherwise.
type PageState = ReaderState;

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
  // dimmed: the page is behind an overlay, or it is the previous chapter kept
  // on screen while the next one loads (Ivan, 2026-12-06): everything in the
  // dim token, no cursor.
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

const pageBody = (
  h: H,
  look: Look,
  state: PageState,
  frame: number,
  size: ScreenSize,
  dimmedPage: DimmedPage | null,
  // behind: an overlay is open over the page.
  behind: boolean,
) => {
  const t = look.theme;
  const wrapWidth = wrapWidthFor(pageWidthFor(size.columns));
  const bodyRows = bodyRowsFor(size.rows);
  const page = (verses: readonly Verse[], start: number) =>
    verses.slice(start, pageEndFrom(verses, start, wrapWidth, bodyRows));
  const messageStyle = behind ? t.dim : plain;
  switch (state.kind) {
    case "awaiting":
      // The palette with nothing behind it (first run): an empty page.
      return h.box.style({ paddingTop: 1 }).children(blankRow(h));
    case "loading":
      if (dimmedPage !== null) {
        const { passage, cursorIndex, pageStartIndex } = dimmedPage;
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
            h.span
              .style(messageStyle)
              .children(
                state.reason._tag === "ChapterNotFound" ? " last chapter reached" : " could not load — network unreachable",
              ),
          ),
        );
    case "loaded":
      return loadedBody(
        h,
        look,
        page(state.passage.verses, state.pageStartIndex),
        state.cursorIndex,
        state.pageStartIndex,
        wrapWidth,
        behind,
      );
  }
};

// ─── Chrome ───────────────────────────────────────────────────────────────────

const rule = (h: H, t: Theme, glyph: string, width: number) => h.text.style(t.stone).children(glyph.repeat(width));

// The frieze: the Latin title in gold, the genre in spaced stone capitals,
// the translation name in lapis. A palette with no chapter behind it shows
// the wordmark's name.
const frieze = (h: H, t: Theme, state: PageState, translation: CurrentTranslation, width: number) => {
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
const hudState = (look: Look, state: PageState, translation: CurrentTranslation): Segment[] => {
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
        [t.amber, `${look.glyphs.network} net  ${state.reason._tag === "ChapterNotFound" ? "not found" : "unreachable"}`],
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

const hud = (h: H, look: Look, state: PageState, translation: CurrentTranslation, width: number) => {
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

// overlayFor — the overlay a state opens, or nothing: the palette (INDEX),
// the translation picker (TRANSLATIONES), or the verse grid.
const overlayFor = (h: H, look: Look, size: ScreenSize, state: ReaderState) => {
  if (state.kind === "awaiting") return paletteOverlay(h, look, size, state);
  if (state.kind !== "loaded") return [];
  if (state.translationPicker !== null) {
    return translationsOverlay(h, look, size, state.translationPicker, state.translationId);
  }
  if (state.versePicker !== null) return versePickerOverlay(h, look, size, state, state.versePicker.selectedIndex);
  return [];
};

// The page is at most 76 columns, centred. It fills the terminal height, so
// the HUD is always the last row (defect A2). When an overlay is open, the
// whole page (frieze, verses, HUD) is dimmed behind it.
export function readerView(
  h: H,
  look: Look,
  state: ReaderState,
  translation: CurrentTranslation,
  frame: number,
  size: ScreenSize,
  dimmedPage: DimmedPage | null = null,
) {
  const overlay = overlayFor(h, look, size, state);
  const behind = overlay.length > 0;
  // The page under the palette is the view it opened over, if there is one;
  // under a picker it is the chapter itself, without its picker.
  const pageState: PageState =
    state.kind === "awaiting" && state.returnTo !== undefined
      ? state.returnTo
      : state.kind === "loaded"
        ? { ...state, versePicker: null, translationPicker: null }
        : state;
  const pageLook: Look = behind ? { ...look, theme: dimmedTheme(look.theme) } : look;
  const t = pageLook.theme;
  const pageWidth = pageWidthFor(size.columns);
  return h.box.style({ flexDirection: "column", alignItems: "center", flexGrow: 1 }).children(
    h.box.style({ flexDirection: "column", width: pageWidth, flexGrow: 1 }).children(
      rule(h, t, "═", pageWidth),
      frieze(h, t, pageState, translation, pageWidth),
      rule(h, t, "─", pageWidth),
      h.box
        .style({ flexDirection: "column", flexGrow: 1, overflow: "hidden" })
        .children(pageBody(h, pageLook, pageState, frame, size, dimmedPage, behind)),
      rule(h, t, "─", pageWidth),
      hud(h, pageLook, pageState, translation, pageWidth),
    ),
    ...overlay,
  );
}
