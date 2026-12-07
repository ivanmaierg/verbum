// Why: the reader screen. The page sits between two lines of chrome: the
// frieze above (where you are: Latin book name, Roman chapter, genre,
// translation) and the HUD below (the live state: position, translation
// code, cache tier, key hints). The verse text is never decorated. The
// palette and the pickers open over the page, which is then dimmed.
//
// A terminal of 156 columns or more shows a double page, like an open book:
// two pages of 76 columns and a blank gutter of 4. The text goes down the
// left page, then down the right page. There is one frieze and one HUD,
// across both pages.

import type { Verse } from "@/domain/passage";
import type { ReaderState } from "@/tui/reader/reader-reducer";
import { CONTINUATION_INDENT, hintsFor, wordWrap } from "@/tui/reader/reader-text";
import { lineParts, wrapWords } from "@/tui/reader/red-letter";
import { bodyRowsFor, displayWidth, pageLayoutFor, spreadPages, wrapWidthFor } from "@/tui/reader/reader-layout";
import type { CurrentTranslation } from "@/tui/app/session";
import { friezeLayout, friezeTitle, hudLayout, positionCode, tierOf, type Glyphs } from "@/tui/chrome/chrome";
import { genreOf, spacedCapitals } from "@/tui/chrome/latin";
import {
  approachingHands,
  errorCopy,
  handsText,
  isLoadVisible,
  joinedHands,
  loadingDots,
  type Hands,
} from "@/tui/chrome/loading";
import { dimmedTheme, type Theme, type TokenStyle } from "@/tui/theme/theme";
import { blankRow, plain, text, type H, type ScreenSize } from "@/tui/app/view-kit";
import { keysOverlay, paletteOverlay, translationsOverlay, versePickerOverlay } from "@/tui/app/overlay-view";

// What the reader view draws with: the theme's colors and the glyph set.
export interface Look {
  readonly theme: Theme;
  readonly glyphs: Glyphs;
}

// The live state of a load (app.ts): the frames the current load has lasted,
// the frames the joined manicules still show after a load, and whether
// anything may move.
export interface Live {
  readonly loadTicks: number;
  readonly arrival: number;
  readonly motion: boolean;
}

type Loaded = Extract<ReaderState, { kind: "loaded" }>;
type Loading = Extract<ReaderState, { kind: "loading" }>;
type Failed = Extract<ReaderState, { kind: "network-error" }>;

// One piece of a row: a string in a token's style.
type Segment = readonly [style: TokenStyle | typeof plain, value: string];

const row = (h: H, segments: readonly Segment[]) =>
  text(h).children(...segments.map(([style, value]) => h.span.style(style).children(value)));

// ─── The page ─────────────────────────────────────────────────────────────────

// A verse row, as in the approved mock: four columns of margin, the manicule
// (only on the focused verse), a blank column, the number right-aligned in
// three columns, two blank columns, then the text.
const VERSE_MARGIN = "    ";

// One page of verses: a column of `width` columns.
const versePage = (
  h: H,
  look: Look,
  page: Loaded,
  range: { readonly start: number; readonly end: number },
  width: number,
  wrapWidth: number,
  dimmed: boolean,
  redLetter: boolean,
) => {
  const t = look.theme;
  const verses: readonly Verse[] = page.passage.verses.slice(range.start, range.end);
  return h.box.style({ flexDirection: "column", width, flexShrink: 0 }).children(
    ...verses.flatMap((v, i) => {
      const focused = !dimmed && range.start + i === page.cursorIndex;
      // Focus is the manicule and the verse number in the signal color. A
      // verse number is dimmed gold. The verse text is never decorated.
      const numberStyle = dimmed ? t.dim : focused ? t.signal : t.verseNumber;
      // The verse text is the terminal's own color. With the red letter
      // option (off by default), the words of Jesus are the rubric color.
      const marked = redLetter && !dimmed ? v.wordsOfJesus : undefined;
      const rows = wrapWords(v.text, wrapWidth).map((line, lineIdx) =>
        text(h).children(
          ...(lineIdx === 0
            ? [
                h.span.style(focused ? t.signal : plain).children(`${VERSE_MARGIN}${focused ? look.glyphs.manicule : " "} `),
                h.span.style(numberStyle).children(`${String(v.number).padStart(3)}  `),
              ]
            : [h.span.children(CONTINUATION_INDENT)]),
          ...lineParts(line, marked).map((part) => h.span.style(dimmed ? t.dim : part.jesus ? t.rubric : plain).children(part.text)),
        ),
      );
      // Blank row between verses (not after the last) — the vertical rhythm.
      return i < verses.length - 1 ? [...rows, blankRow(h)] : rows;
    }),
  );
};

// The verses on screen: one page, or the left page and the right page with
// the blank gutter between them. The right page continues where the left one
// ends. At the end of a chapter the rest stays blank: the next chapter is
// not pulled into view.
const versesBody = (h: H, look: Look, page: Loaded, size: ScreenSize, dimmed: boolean, redLetter: boolean) => {
  const layout = pageLayoutFor(size.columns, size.spread);
  const wrapWidth = wrapWidthFor(layout.pageWidth);
  const ranges = spreadPages(page.passage.verses, page.pageStartIndex, wrapWidth, bodyRowsFor(size.rows), layout.pages);
  return h.box
    .style({ flexDirection: "row", paddingTop: 1, columnGap: layout.gutter })
    .children(...ranges.map((range) => versePage(h, look, page, range, layout.pageWidth, wrapWidth, dimmed, redLetter)));
};

// The error page (a chapter that could not be opened, with no chapter behind
// it). Loud and actionable: the ⚠ is amber, the text keeps its color. On a
// double page the message is on the left page, where the reading starts.
const errorBody = (h: H, look: Look, state: Failed, size: ScreenSize, dimmed: boolean) => {
  const t = look.theme;
  const copy = errorCopy(state.reason, {
    book: state.ref.book,
    chapter: state.ref.chapter,
    translationId: state.translationId,
    translationName: state.translationName,
  });
  const width = pageLayoutFor(size.columns, size.spread).pageWidth;
  const base = dimmed ? t.dim : plain;
  // As in the mock: the title after the ⚠ at column 7, the body at column 10,
  // the tips at column 12.
  const bodyLines = wordWrap(copy.body, Math.max(20, width - 10 - 4));
  return h.box.style({ flexDirection: "column", paddingTop: 1 }).children(
    row(h, [[plain, " ".repeat(7)], [t.amber, look.glyphs.warning], [base, `  ${copy.title}`]]),
    blankRow(h),
    ...bodyLines.map((line) => row(h, [[base, " ".repeat(10) + line]])),
    blankRow(h),
    row(h, [[t.dim, " ".repeat(10) + "Try"]]),
    ...copy.tips.map((tip) =>
      row(h, [
        [plain, " ".repeat(12)],
        [t.stone, "•"],
        [base, " "],
        ...tip.map((part): Segment => [part.command === true ? t.lapis : base, part.text]),
      ]),
    ),
  );
};

const emptyBody = (h: H) => h.box.style({ paddingTop: 1 }).children(blankRow(h));

// ─── Chrome ───────────────────────────────────────────────────────────────────

const rule = (h: H, t: Theme, glyph: string, width: number) => h.text.style(t.stone).children(glyph.repeat(width));

// What the frieze names: a chapter in a translation, or nothing yet.
type Titled = { readonly book: string; readonly chapter: number; readonly translationName: string } | null;

// The frieze: the Latin title in gold, the translation name in lapis, and in
// the centre the genre in spaced stone capitals. While a load shows, the
// centre is the two manicules approaching; after it, the manicules joined.
const frieze = (
  h: H,
  look: Look,
  titled: Titled,
  translation: CurrentTranslation,
  width: number,
  hands: { readonly shape: Hands; readonly joined: boolean; readonly flash: boolean } | null,
) => {
  const t = look.theme;
  const title = titled === null ? "VERBVM" : friezeTitle(titled.book, titled.chapter);
  const name = titled === null ? translation.name : titled.translationName;
  if (hands === null) {
    const genre = titled === null ? "" : spacedCapitals(genreOf(titled.book) ?? "");
    const f = friezeLayout(title, genre, name, width);
    return row(h, [[t.gold, f.left], [plain, f.gapLeft], [t.stone, f.center], [plain, f.gapRight], [t.lapis, f.right]]);
  }
  const f = friezeLayout(title, handsText(hands.shape), name, width, "centre");
  // The line was dropped: the page is too narrow for the manicules.
  if (f.center === "") return row(h, [[t.gold, f.left], [plain, f.gapLeft], [t.lapis, f.right]]);
  const { shape } = hands;
  // Joined, the whole centre flashes between gold and the signal color.
  const ruleStyle = hands.joined ? (hands.flash ? t.gold : t.signal) : t.stone;
  const handStyle = hands.joined ? ruleStyle : t.signal;
  return row(h, [
    [t.gold, f.left],
    [plain, f.gapLeft],
    [ruleStyle, shape.ruleLeft],
    [handStyle, shape.left],
    [plain, shape.gap],
    [handStyle, shape.right],
    [ruleStyle, shape.ruleRight],
    [plain, f.gapRight],
    [t.lapis, f.right],
  ]);
};

const bar = (t: Theme): Segment => [t.dim, " │ "];

// The HUD of a chapter on screen: the position in the signal color, the
// translation code in lapis, then the cache tier, or a notice in amber.
const loadedHud = (look: Look, state: Loaded, arrived: boolean, redLetter: boolean): Segment[] => {
  const t = look.theme;
  const verse = state.passage.verses[state.cursorIndex]?.number ?? state.ref.verses.start;
  const tier = tierOf(state.passage.source, look.glyphs);
  const position: Segment[] = [
    [t.signal, positionCode(state.ref.book, state.ref.chapter, verse)],
    bar(t),
    [t.lapis, state.translationId],
    // The red letter option shows in the HUD while it is on.
    ...(redLetter ? ([bar(t), [t.rubric, "red letter"]] as Segment[]) : []),
  ];
  if (state.notice !== undefined) return [...position, bar(t), [t.amber, `${look.glyphs.warning} ${state.notice}`]];
  if (tier === undefined) return arrived ? [...position, bar(t), [t.dim, "arrived"]] : position;
  return [
    ...position,
    bar(t),
    [state.passage.source === "network" ? t.amber : t.signal, tier.glyph],
    [t.dim, ` ${tier.label}${arrived ? "  arrived" : ""}`],
  ];
};

// The HUD while a chapter loads: the position it goes to. The network state
// (amber, with its dots) shows only when the load is visible.
const loadingHud = (look: Look, state: Loading, live: Live): Segment[] => {
  const t = look.theme;
  const position: Segment[] = [
    [t.signal, positionCode(state.ref.book, state.ref.chapter, state.ref.verses.start)],
    bar(t),
    [t.lapis, state.translationId],
  ];
  if (!isLoadVisible(live.loadTicks)) return position;
  return [...position, bar(t), [t.amber, `${look.glyphs.network} net ${loadingDots(live.loadTicks, live.motion)}`]];
};

const failedHud = (look: Look, state: Failed): Segment[] => {
  const t = look.theme;
  const copy = errorCopy(state.reason, {
    book: state.ref.book,
    chapter: state.ref.chapter,
    translationId: state.translationId,
    translationName: state.translationName,
  });
  return [
    [t.signal, positionCode(state.ref.book, state.ref.chapter)],
    bar(t),
    [t.lapis, state.translationId],
    bar(t),
    [t.amber, `${look.glyphs.network} net  ${copy.hud}`],
  ];
};

const idleHud = (look: Look, translation: CurrentTranslation): Segment[] => {
  const t = look.theme;
  return [[t.signal, "VERBVM"], bar(t), [t.lapis, translation.id], bar(t), [t.signal, look.glyphs.memory], [t.dim, " ready"]];
};

const hud = (h: H, look: Look, segments: readonly Segment[], hints: readonly string[], width: number) => {
  const leftWidth = 1 + segments.reduce((n, [, value]) => n + displayWidth(value), 0);
  const layout = hudLayout({ leftWidth, hints, width });
  return row(h, [[plain, " "], ...segments, [plain, layout.gap], [look.theme.dim, layout.hints]]);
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

// pageParts — the frieze, the body and the HUD of a state.
//   - A chapter, or the error page, is drawn as it is.
//   - A load keeps the chapter it left on screen, untouched, until the load
//     has lasted about 150 ms. Then the chapter is dimmed, the manicules
//     approach in the frieze, and the HUD names the chapter that is coming.
//   - `behind`: an overlay is open, so everything is dimmed.
const pageParts = (
  h: H,
  look: Look,
  state: ReaderState,
  translation: CurrentTranslation,
  size: ScreenSize,
  live: Live,
  behind: boolean,
  redLetter: boolean,
) => {
  const width = pageLayoutFor(size.columns, size.spread).width;
  const dimLook: Look = { ...look, theme: dimmedTheme(look.theme) };
  const drawn = behind ? dimLook : look;
  switch (state.kind) {
    case "awaiting":
      return {
        frieze: frieze(h, drawn, null, translation, width, null),
        body: emptyBody(h),
        hud: hud(h, drawn, idleHud(drawn, translation), hintsFor(state, look.glyphs), width),
      };
    case "network-error":
      return {
        frieze: frieze(h, drawn, { book: state.ref.book, chapter: state.ref.chapter, translationName: state.translationName }, translation, width, null),
        body: errorBody(h, drawn, state, size, behind),
        hud: hud(h, drawn, failedHud(drawn, state), hintsFor(state, look.glyphs), width),
      };
    case "loaded": {
      // After a load that was visible, the joined manicules stay in the
      // frieze for a moment. The page itself is already readable.
      const arrived = live.arrival > 0 && !behind;
      return {
        frieze: frieze(
          h,
          drawn,
          { book: state.ref.book, chapter: state.ref.chapter, translationName: state.translationName },
          translation,
          width,
          arrived ? { shape: joinedHands(look.glyphs), joined: true, flash: live.arrival % 2 === 0 } : null,
        ),
        body: versesBody(h, drawn, state, size, behind, redLetter),
        hud: hud(h, drawn, loadedHud(drawn, state, arrived, redLetter), hintsFor(state, look.glyphs), width),
      };
    }
    case "loading": {
      const visible = isLoadVisible(live.loadTicks);
      const left = state.returnTo;
      // Not visible yet: the chapter that was on screen stays as it is.
      if (left !== undefined && !visible) {
        return {
          frieze: frieze(h, look, { book: left.ref.book, chapter: left.ref.chapter, translationName: left.translationName }, translation, width, null),
          body: versesBody(h, look, left, size, false, redLetter),
          hud: hud(h, look, loadedHud(look, left, false, redLetter), hintsFor(left, look.glyphs), width),
        };
      }
      const hands = visible ? { shape: approachingHands(live.loadTicks, look.glyphs, live.motion), joined: false, flash: false } : null;
      // The frieze still names the chapter on screen (dimmed, with the
      // manicules); a first reference has no page yet, so it names its target.
      const titled = left ?? state;
      const friezeLook: Look = left !== undefined ? { ...dimLook, theme: { ...dimLook.theme, signal: look.theme.signal, stone: look.theme.stone } } : look;
      return {
        frieze: frieze(h, friezeLook, { book: titled.ref.book, chapter: titled.ref.chapter, translationName: titled.translationName }, translation, width, hands),
        body: left !== undefined ? versesBody(h, dimLook, left, size, true, false) : emptyBody(h),
        hud: hud(h, look, loadingHud(look, state, live), visible ? hintsFor(state, look.glyphs) : [], width),
      };
    }
  }
};

// The page is at most 76 columns, centred; a double page is 156. It fills
// the terminal height, so the HUD is always the last row (defect A2). When
// an overlay is open, the whole page (frieze, verses, HUD) is dimmed behind
// it.
export function readerView(
  h: H,
  look: Look,
  state: ReaderState,
  translation: CurrentTranslation,
  size: ScreenSize,
  live: Live,
  // The red letter option: the words of Jesus in the rubric color.
  redLetter = false,
  // The keys view (CLAVES) is open at this scroll position. It is over
  // every other overlay, which is then not drawn (its text input would
  // take the keys).
  keysScroll: number | null = null,
) {
  const overlay = keysScroll === null ? overlayFor(h, look, size, state) : keysOverlay(h, look, size, keysScroll);
  const behind = overlay.length > 0;
  // The page under the palette is the view it opened over, if there is one;
  // under a picker it is the chapter itself, without its picker.
  const pageState: ReaderState =
    state.kind === "awaiting" && state.returnTo !== undefined
      ? state.returnTo
      : state.kind === "loaded"
        ? { ...state, versePicker: null, translationPicker: null }
        : state;
  const parts = pageParts(h, look, pageState, translation, size, live, behind, redLetter);
  const t = behind ? dimmedTheme(look.theme) : look.theme;
  const pageWidth = pageLayoutFor(size.columns, size.spread).width;
  return h.box.style({ flexDirection: "column", alignItems: "center", flexGrow: 1 }).children(
    h.box.style({ flexDirection: "column", width: pageWidth, flexGrow: 1 }).children(
      rule(h, t, "═", pageWidth),
      parts.frieze,
      rule(h, t, "─", pageWidth),
      h.box.style({ flexDirection: "column", flexGrow: 1, overflow: "hidden" }).children(parts.body),
      rule(h, t, "─", pageWidth),
      parts.hud,
    ),
    ...overlay,
  );
}
