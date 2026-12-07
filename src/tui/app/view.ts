// Why: the welcome and reader screens as pure Effect UI view functions of
// `h` (OpenTUI elements). Every view fits the terminal it is given: the
// frame fills the height, long lists show a window around the selection, and
// rows are padded and cut by display width.

import { RGBA, TextAttributes } from "@opentui/core";
import type { OpenTui } from "@effect/ui-opentui";
import { BANNER_ACCENT_LINES, BANNER_DIM_LINES, BANNER_WIDTH } from "@/cli/banner";
import { GENESIS_1_1_TEXT, JOHN_3_16_TEXT, WELCOME_VERSION } from "@/cli/welcome-content";
import { SPINNER_FRAMES } from "@/cli/loading";
import type { Verse } from "@/domain/passage";
import type { ReaderState, TranslationPickerSubState } from "@/tui/reader/reader-reducer";
import {
  CONTINUATION_INDENT,
  GRID_COLUMNS,
  bottomTitleFor,
  boxWidthFor,
  numberGridRows,
  titleFor,
  truncateWidth,
  wordWrap,
} from "@/tui/reader/reader-text";
import {
  bodyRowsFor,
  displayWidth,
  fitWidth,
  pageEndFrom,
  windowStart,
  wrapWidthFor,
} from "@/tui/reader/reader-layout";
import { AppMessage } from "@/tui/app/messages";
import type { DimmedPage } from "@/tui/app/session";
import type { Theme } from "@/tui/theme/theme";

type H = OpenTui.H<AppMessage>;

// The terminal size every view fits.
export type ScreenSize = { readonly columns: number; readonly rows: number };

// Base text is the terminal's own foreground, never a fixed color (defect A1:
// OpenTUI's default is white, which a light terminal cannot show). Every
// other color is a token of the theme (theme.ts).
const TEXT = RGBA.defaultForeground();
const plain = { fg: TEXT, attributes: TextAttributes.NONE };
// signalIf — the signal (ghost) color for what has the focus, plain otherwise.
const signalIf = (t: Theme, on: boolean) => (on ? t.signal : plain);

const text = (h: H) => h.text.style(plain);
const dimText = (h: H, t: Theme, s: string) => h.text.style(t.dim).children(s);
const blankRow = (h: H) => text(h).children(" ");

// screen — the root of every view. Behind the content it lays a backdrop of
// spaces in the terminal's default foreground: OpenTUI's empty cells carry a
// white rgb foreground, and a terminal without truecolor (or with NO_COLOR)
// must not receive an rgb escape, even for a blank cell.
export const screen = (
  h: H,
  size: ScreenSize,
  content: ReturnType<typeof welcomeView> | ReturnType<typeof readerView>,
) =>
  h.box.style({ flexDirection: "column", flexGrow: 1 }).children(
    h.text
      .style({ ...plain, position: "absolute", top: 0, left: 0, width: size.columns, height: size.rows, zIndex: -1 })
      .children(Array.from({ length: size.rows }, () => " ".repeat(size.columns)).join("\n")),
    content,
  );

// ─── Welcome ──────────────────────────────────────────────────────────────────

const TOP_EDGE = " ╱‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾╲╱‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾╲";
const REF_ROW = "│  ✦ Genesis 1:1                    │  ✦ John 3:16                      │";
const UNDERLINE = "│   ‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾ │ ‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾   │";
const BLANK_INNER = "│                                   │                                   │";
const BOTTOM_EDGE = " ╲__________________________________╲╱_________________________________╱";
const SHADOW = "  ╲░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░╲╱░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░╱";
const RIBBON = [
  "                                                                  ┃",
  "                                                                /",
  "                                                                ▼",
];
const WELCOME_HINTS = [
  "  any key to start  •  ↑↓ verse  •  [ ] page  •  n p chapter  •  / palette  •  q quit",
  "  any key to start  •  / palette  •  q quit",
  "  any key to start  •  q quit",
];

// The open book: two pages of 35 columns between three `│`. A verse is
// wrapped by words to PAGE_TEXT_WIDTH and padded to the page, so the right
// border stays in place (defect A3: slices by index cut "that H / e gave").
const PAGE_TEXT_WIDTH = 32;
const PAGE_PAD_WIDTH = 33;
export const BOOK_WIDTH = displayWidth(REF_ROW);
const BOOK_ROWS = 14; // edges, reference, verses, shadow and ribbon

export function bookVerseRows(left: string, right: string): Array<readonly [string, string]> {
  const l = wordWrap(left, PAGE_TEXT_WIDTH);
  const r = wordWrap(right, PAGE_TEXT_WIDTH);
  return Array.from({ length: Math.max(l.length, r.length) }, (_, i) => [
    fitWidth(l[i] ?? "", PAGE_PAD_WIDTH),
    fitWidth(r[i] ?? "", PAGE_PAD_WIDTH),
  ]);
}

const verseRow = (h: H, t: Theme, left: string, right: string) =>
  text(h).children(
    h.span.style(t.stone).children("│  "),
    left,
    h.span.style(t.stone).children("│  "),
    right,
    h.span.style(t.stone).children("│"),
  );

export function welcomeView(h: H, t: Theme, size: ScreenSize) {
  // The wordmark, its version and the hint take 10 rows; the book is shown
  // only in a terminal that has room for it.
  const showBook = size.columns >= BOOK_WIDTH && size.rows >= 10 + BOOK_ROWS;
  const hint = WELCOME_HINTS.find((line) => displayWidth(line) <= size.columns) ?? "";
  return h.box.style({ flexDirection: "column" }).children(
    ...BANNER_DIM_LINES.map((dimLine, i) =>
      text(h).children(
        h.span.style(t.dim).children(dimLine),
        h.span.style(t.gold).children(BANNER_ACCENT_LINES[i] ?? ""),
      ),
    ),
    dimText(h, t, WELCOME_VERSION.padStart(BANNER_WIDTH)),
    blankRow(h),
    ...(showBook
      ? [
          h.text.style(t.stone).children(TOP_EDGE),
          h.text.style(t.stone).children(REF_ROW),
          h.text.style(t.stone).children(UNDERLINE),
          ...bookVerseRows(GENESIS_1_1_TEXT, JOHN_3_16_TEXT).map(([l, r]) => verseRow(h, t, l, r)),
          h.text.style(t.stone).children(BLANK_INNER),
          h.text.style(t.stone).children(BOTTOM_EDGE),
          h.text.style(t.stone).children(SHADOW),
          ...RIBBON.map((line) => h.text.style(t.stone).children(line)),
          blankRow(h),
        ]
      : []),
    dimText(h, t, hint),
  );
}

// ─── Reader ───────────────────────────────────────────────────────────────────

// numberGrid — the chapter or verse picker. When the grid has more rows than
// `capacity`, it shows the rows around the selection.
const numberGrid = (h: H, t: Theme, items: readonly number[], selectedIndex: number, capacity: number) => {
  const colWidth = String(items[items.length - 1] ?? 0).length + 1;
  const rows = numberGridRows(items);
  const first = windowStart(Math.floor(Math.max(selectedIndex, 0) / GRID_COLUMNS), rows.length, capacity);
  return h.box.style({ flexDirection: "column", marginTop: 1, marginLeft: 2 }).children(
    ...rows.slice(first, first + Math.max(1, capacity)).map((row, i) =>
      text(h).children(
        ...row.map((num, colIdx) => {
          const selected = (first + i) * GRID_COLUMNS + colIdx === selectedIndex;
          const label = String(num).padEnd(colWidth);
          return h.span.style(signalIf(t, selected)).children(selected ? `▶${label}` : ` ${label}`);
        }),
      ),
    ),
  );
};

const input = (h: H) => h.input.style({ textColor: TEXT, focusedTextColor: TEXT, cursorColor: TEXT });

const paletteBody = (h: H, t: Theme, state: Extract<ReaderState, { kind: "awaiting" }>, innerRows: number) =>
  h.box.style({ flexDirection: "column" }).children(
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
    state.parseError !== null && text(h).children(`  ⚠ couldn't parse "${state.query}"`),
    state.phase === "chapter"
      ? // Above the grid: the hint, a blank row, the input and the grid's margin.
        numberGrid(h, t, state.chapters, state.selectedIndex, innerRows - 4 - (state.parseError !== null ? 1 : 0))
      : state.suggestions.length > 0 &&
          h.box.style({ flexDirection: "column", marginTop: 1, marginLeft: 2 }).children(
            ...state.suggestions.map((s, i) => {
              const selected = i === state.selectedIndex;
              return text(h).children(
                h.span.style(signalIf(t, selected)).children(selected ? "▶ " : "  "),
                h.span.style(signalIf(t, selected)).children(s.displayName),
                "  ",
                h.span.style(t.dim).children(s.canonical),
              );
            }),
          ),
  );

// pickerColumns — the name and language columns of a picker row that is
// `inner` columns wide: marker and star (4), the name, a gap (2), the language.
export function pickerColumns(inner: number): { readonly name: number; readonly language: number } {
  const free = Math.max(0, inner - 4 - 2);
  const language = Math.min(20, Math.max(8, Math.floor(free * 0.3)));
  return { name: Math.max(0, free - language), language };
}

// The translation picker (port of PR #16): a filter input and the matching
// translations. It shows the rows around the selection, and every row is
// padded and cut by display width, so a name in any script keeps the frame's
// right border in place (defect A5).
const translationPicker = (
  h: H,
  t: Theme,
  picker: TranslationPickerSubState,
  currentId: string,
  inner: number,
  innerRows: number,
) => {
  if (picker.status === "loading") return dimText(h, t, "  Loading translations…");
  if (picker.status === "error") return text(h).children("  ⚠ could not load translations — Esc to dismiss");
  // The row starts after a 2-column margin and stops 2 columns before the border.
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
          h.span.style(signalIf(t, selected)).children(selected ? "▶ " : "  "),
          h.span.style(t.gold).children(favorite ? "★ " : "  "),
          h.span.style(signalIf(t, selected)).children(fitWidth(name, columns.name)),
          "  ",
          h.span.style(t.dim).children(fitWidth(item.languageEnglishName, columns.language)),
        );
      }),
    ),
  );
};

const loadedBody = (
  h: H,
  t: Theme,
  pageVerses: readonly Verse[],
  cursorIndex: number,
  pageStartIndex: number,
  wrapWidth: number,
  // dimmed: the page is the previous chapter, kept on screen while the next
  // one loads (Ivan, 2026-12-06): everything in the dim token, no cursor.
  dimmed = false,
) => {
  return h.box.style({ flexDirection: "column", paddingTop: 1, paddingBottom: 1 }).children(
    ...pageVerses.flatMap((v, i) => {
      const focused = pageStartIndex + i === cursorIndex;
      const rows = wordWrap(v.text, wrapWidth).map((line, lineIdx) =>
        text(h).children(
          ...(lineIdx === 0
            ? [
                // Focus is the marker and the verse number in the signal
                // color. The verse text is never decorated.
                h.span.style(focused && !dimmed ? t.signal : t.dim).children(focused ? "▶" : " "),
                h.span
                  .style(focused && !dimmed ? t.signal : t.dim)
                  .children(`${String(v.number).padStart(3)} `),
              ]
            : [h.span.children(CONTINUATION_INDENT)]),
          h.span.style(dimmed ? t.dim : plain).children(line),
        ),
      );
      // Blank row between verses (not after the last) — the sketch's vertical rhythm.
      return i < pageVerses.length - 1 ? [...rows, blankRow(h)] : rows;
    }),
  );
};

const readerBody = (
  h: H,
  t: Theme,
  state: ReaderState,
  frame: number,
  size: ScreenSize,
  dimmed: DimmedPage | null,
) => {
  const boxWidth = boxWidthFor(size.columns);
  const wrapWidth = wrapWidthFor(boxWidth);
  const bodyRows = bodyRowsFor(size.rows);
  // The rows inside the frame: the body rows and its blank row above and below.
  const innerRows = bodyRows + 2;
  const page = (verses: readonly Verse[], start: number) =>
    verses.slice(start, pageEndFrom(verses, start, wrapWidth, bodyRows));
  switch (state.kind) {
    case "awaiting":
      return paletteBody(h, t, state, innerRows);
    case "loading":
      if (dimmed !== null) {
        const { passage, cursorIndex, pageStartIndex } = dimmed;
        return loadedBody(h, t, page(passage.verses, pageStartIndex), cursorIndex, pageStartIndex, wrapWidth, true);
      }
      return dimText(h, t, `  ${SPINNER_FRAMES[frame % SPINNER_FRAMES.length]} loading…`);
    case "network-error":
      return text(h).children(
        state.reason._tag === "ChapterNotFound"
          ? "  ⚠ last chapter reached"
          : "  ⚠ could not load — network unreachable",
      );
    case "loaded": {
      const { passage, cursorIndex, pageStartIndex, versePicker } = state;
      if (state.translationPicker !== null) {
        return translationPicker(h, t, state.translationPicker, state.translationId, boxWidth - 2, innerRows);
      }
      if (versePicker !== null) {
        return numberGrid(
          h,
          t,
          Array.from({ length: passage.verses.length }, (_, i) => i + 1),
          versePicker.selectedIndex,
          innerRows - 1,
        );
      }
      return loadedBody(h, t, page(passage.verses, pageStartIndex), cursorIndex, pageStartIndex, wrapWidth);
    }
  }
};

// The frame fills the terminal height below a one-row margin, so its bottom
// border, which carries the key hints, is always the last row (defect A2).
export function readerView(
  h: H,
  t: Theme,
  state: ReaderState,
  frame: number,
  size: ScreenSize,
  dimmed: DimmedPage | null = null,
) {
  const boxWidth = boxWidthFor(size.columns);
  // The border's corners and one dash on each side stay free of the titles.
  const titleWidth = boxWidth - 4;
  return h.box
    .style({ flexDirection: "column", alignItems: "center", flexGrow: 1, paddingTop: 1 })
    .children(
      h.box
        .style({
          border: true,
          borderStyle: "single",
          // Frames are stone; without colors, the terminal's own foreground.
          borderColor: t.stone.fg,
          title: truncateWidth(titleFor(state), titleWidth),
          bottomTitle: bottomTitleFor(state, titleWidth),
          width: boxWidth,
          flexGrow: 1,
          overflow: "hidden",
        })
        .children(readerBody(h, t, state, frame, size, dimmed)),
    );
}
