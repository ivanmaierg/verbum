// Why: the overlays of the reader (the palette INDEX, the translation picker
// TRANSLATIONES, the verse grid) as aediculae: a double-line stone frame with
// a gold Latin title, a 3-column matte, over the dimmed page. Everything a
// person scans or types inside stays in English.

import type { ReaderState, TranslationPickerSubState } from "@/tui/reader/reader-reducer";
import { paletteItemsOf } from "@/tui/reader/reader-reducer";
import { paletteSections, type PaletteItem } from "@/tui/reader/palette-items";
import { GRID_COLUMNS, numberGridRows } from "@/tui/reader/reader-text";
import { displayWidth, fitWidth, windowStart } from "@/tui/reader/reader-layout";
import { displayNameFor } from "@/domain/book-suggestions";
import { AppMessage } from "@/tui/app/messages";
import {
  MATTE,
  aediculaBox,
  bottomBorder,
  innerRule,
  listRows,
  pickerRowColumns,
  topBorder,
  twoColumns,
  windowRows,
  type AediculaBox,
} from "@/tui/chrome/aedicula";
import type { Glyphs } from "@/tui/chrome/chrome";
import { keysViewRows, maxKeysScroll } from "@/tui/app/keymap";
import type { Theme, TokenStyle } from "@/tui/theme/theme";
import { TEXT, opaque, plain, text, type H, type ScreenSize } from "@/tui/app/view-kit";

interface Look {
  readonly theme: Theme;
  readonly glyphs: Glyphs;
}

// One piece of a row: a string in a style.
type Segment = readonly [style: TokenStyle | typeof plain, value: string];

const MATTE_SPACES = " ".repeat(MATTE);
const widthOf = (segments: readonly Segment[]) => segments.reduce((n, [, value]) => n + displayWidth(value), 0);

// A row between the frame's borders: the segments, padded to the inner
// width. A selected row takes the selection style over its whole width.
const frameRow = (h: H, t: Theme, box: AediculaBox, segments: readonly Segment[], selected = false) =>
  text(h).children(
    MATTE_SPACES,
    h.span.style(t.stone).children("║"),
    ...segments.map(([style, value]) => h.span.style(selected ? t.selection : style).children(value)),
    h.span.style(selected ? t.selection : plain).children(" ".repeat(Math.max(0, box.inner - widthOf(segments)))),
    h.span.style(t.stone).children("║"),
    MATTE_SPACES,
  );

// The row with the input: the prompt, the input, the border. The input's
// cursor is the signal color (the ghost).
const inputRow = (
  h: H,
  look: Look,
  box: AediculaBox,
  value: string,
  placeholder: string,
  onInput: (value: string) => AppMessage,
  onEnter: AppMessage,
) => {
  const t = look.theme;
  return h.box.style({ flexDirection: "row", height: 1 }).children(
    text(h).children(MATTE_SPACES, h.span.style(t.stone).children("║"), "  ", h.span.style(t.signal).children("▸ ")),
    h.box.style({ width: Math.max(4, box.inner - 6) }).children(
      h.input
        .style({ textColor: TEXT, focusedTextColor: TEXT, cursorColor: t.signal.fg, placeholderColor: t.dim.fg })
        .placeholder(placeholder)
        .value(value)
        .focused(true)
        .on("input", ({ value: typed }) => onInput(typed))
        .on("enter", onEnter),
    ),
    text(h).children("  ", h.span.style(t.stone).children("║"), MATTE_SPACES),
  );
};

// The keys of the footer: each key in the signal color, its word in dim.
const footerSegments = (t: Theme, keys: ReadonlyArray<readonly [key: string, word: string]>): Segment[] => [
  [plain, "  "],
  ...keys.flatMap(([key, word], i): Segment[] => [
    [t.signal, key],
    [t.dim, ` ${word}${i < keys.length - 1 ? "   " : ""}`],
  ]),
];

// aedicula — the frame around `body` rows, with its title and its footer,
// and the opaque backdrop that hides the page behind it: the page's whole
// width on the overlay's rows, so nothing shows beside the frame.
const aedicula = (
  h: H,
  look: Look,
  box: AediculaBox,
  title: string,
  body: ReadonlyArray<ReturnType<typeof frameRow> | ReturnType<typeof inputRow>>,
  footer: readonly Segment[],
) => {
  const t = look.theme;
  const top = topBorder(title, box.frameWidth);
  const rows = [
    text(h).children(
      MATTE_SPACES,
      h.span.style(t.stone).children(top.left),
      h.span.style(t.gold).children(top.title),
      h.span.style(t.stone).children(top.right),
      MATTE_SPACES,
    ),
    ...body,
    frameRow(h, t, box, [[t.stone, innerRule(box.inner)]]),
    frameRow(h, t, box, footer),
    text(h).children(MATTE_SPACES, h.span.style(t.stone).children(bottomBorder(box.frameWidth)), MATTE_SPACES),
  ];
  return [
    h.text
      .style({ ...opaque, position: "absolute", top: box.top, left: box.rowLeft, width: box.rowWidth, height: rows.length, zIndex: 9 })
      .children(Array.from({ length: rows.length }, () => " ".repeat(box.rowWidth)).join("\n")),
    h.box
      .style({ position: "absolute", top: box.top, left: box.left, width: box.width, flexDirection: "column", zIndex: 10 })
      .children(...rows),
  ];
};

// The rows the frame adds around a body: the top border, the rule above the
// footer, the footer and the bottom border.
const FRAME_ROWS = 4;

// A number grid (chapters or verses): 10 cells per row, the selected cell
// marked with the manicule in the signal color. Shows the rows around the
// selection when the grid is taller than `capacity`.
const gridRows = (h: H, look: Look, box: AediculaBox, items: readonly number[], selectedIndex: number, capacity: number) => {
  const t = look.theme;
  const cell = String(items[items.length - 1] ?? 0).length + 1;
  const rows = numberGridRows(items);
  const first = windowStart(Math.floor(Math.max(selectedIndex, 0) / GRID_COLUMNS), rows.length, capacity);
  return rows.slice(first, first + Math.max(1, capacity)).map((row, i) =>
    frameRow(h, t, box, [
      [plain, " "],
      ...row.map((n, col): Segment => {
        const selected = (first + i) * GRID_COLUMNS + col === selectedIndex;
        return [selected ? t.signal : plain, `${selected ? look.glyphs.manicule : " "}${String(n).padEnd(cell)}`];
      }),
    ]),
  );
};

// ─── INDEX: the palette ───────────────────────────────────────────────────────

const LABEL_WIDTH = 16;
// A command's detail column: one wider, so the details of the Theme commands
// line up ("Theme Incunable" is the longest label with a detail).
const COMMAND_LABEL_WIDTH = 17;

const paletteItemRow = (h: H, look: Look, box: AediculaBox, item: PaletteItem, selected: boolean) => {
  const t = look.theme;
  const labelWidth = item.kind === "command" ? COMMAND_LABEL_WIDTH : LABEL_WIDTH;
  const columns = twoColumns(item.label, item.detail, labelWidth, box.inner - 6);
  return frameRow(
    h,
    t,
    box,
    [
      [plain, selected ? "  ▸ " : "    "],
      [plain, columns.label],
      [t.dim, columns.detail],
    ],
    selected,
  );
};

export const paletteOverlay = (h: H, look: Look, size: ScreenSize, state: Extract<ReaderState, { kind: "awaiting" }>) => {
  const t = look.theme;
  const box = aediculaBox(size.columns, size.rows, size.spread);
  const prompt = inputRow(
    h,
    look,
    box,
    state.query,
    "type a reference, then Enter",
    (query) => AppMessage.DispatchedReaderAction({ action: { type: "QueryTyped", query } }),
    AppMessage.DispatchedReaderAction({ action: { type: "QuerySubmitted" } }),
  );
  const rule = frameRow(h, t, box, [[t.stone, innerRule(box.inner)]]);
  const error =
    state.parseError === null
      ? []
      : [
          frameRow(h, t, box, [
            [plain, "  "],
            [t.amber, look.glyphs.warning],
            [plain, fitWidth(` couldn't parse "${state.query}"`, box.inner - 5)],
          ]),
        ];
  // The body rows that are not the list or the grid: the prompt and its rule.
  const capacity = box.maxHeight - FRAME_ROWS - 2 - error.length;

  if (state.phase === "chapter") {
    const book = state.bookChosen?.displayName ?? "";
    return aedicula(
      h,
      look,
      box,
      "INDEX",
      [
        prompt,
        rule,
        ...error,
        frameRow(h, t, box, [[t.dim, fitWidth(`  Pick a chapter — ${book}`, box.inner)]]),
        ...gridRows(h, look, box, state.chapters, state.selectedIndex, capacity - 1),
      ],
      footerSegments(t, [
        ["←↑↓→", "move"],
        ["↵", "open"],
        ["esc", "back"],
      ]),
    );
  }

  const items = paletteItemsOf(state);
  const rows = windowRows(listRows(paletteSections(items)), state.selectedIndex, capacity);
  const list =
    rows.length === 0
      ? [frameRow(h, t, box, [[t.dim, "  no match"]])]
      : rows.map((row) =>
          row.kind === "blank"
            ? frameRow(h, t, box, [])
            : row.kind === "header"
              ? frameRow(h, t, box, [[t.dim, `  ${row.title}`]])
              : paletteItemRow(h, look, box, row.item, row.index === state.selectedIndex),
        );
  return aedicula(
    h,
    look,
    box,
    "INDEX",
    [prompt, rule, ...error, ...list],
    footerSegments(t, [
      [look.glyphs.tab, "complete"],
      ["↑↓", "move"],
      ["↵", "open"],
      // Escape returns to the view the palette opened over, when there is one.
      ...(state.returnTo !== undefined ? ([["esc", "cancel"]] as const) : []),
    ]),
  );
};

// The verse grid, after a chapter was picked in the palette.
export const versePickerOverlay = (
  h: H,
  look: Look,
  size: ScreenSize,
  state: Extract<ReaderState, { kind: "loaded" }>,
  selectedIndex: number,
) => {
  const t = look.theme;
  const box = aediculaBox(size.columns, size.rows, size.spread);
  const title = `  Pick a verse — ${displayNameFor(state.ref.book)} ${state.ref.chapter}`;
  return aedicula(
    h,
    look,
    box,
    "INDEX",
    [
      frameRow(h, t, box, [[t.dim, fitWidth(title, box.inner)]]),
      ...gridRows(
        h,
        look,
        box,
        Array.from({ length: state.passage.verses.length }, (_, i) => i + 1),
        selectedIndex,
        box.maxHeight - FRAME_ROWS - 1,
      ),
    ],
    footerSegments(t, [
      ["←↑↓→", "move"],
      ["↵", "open"],
      ["esc", "cancel"],
    ]),
  );
};

// ─── TRANSLATIONES: the translation picker ────────────────────────────────────

export const translationsOverlay = (
  h: H,
  look: Look,
  size: ScreenSize,
  picker: TranslationPickerSubState,
  currentId: string,
) => {
  const t = look.theme;
  const box = aediculaBox(size.columns, size.rows, size.spread);
  const footer = footerSegments(t, [
    [look.glyphs.tab, "favorite"],
    ["↵", "switch"],
    ["esc", "close"],
  ]);
  const message = (segments: Segment[]) => aedicula(h, look, box, "TRANSLATIONES", [frameRow(h, t, box, []), frameRow(h, t, box, segments)], footer);
  if (picker.status === "loading") return message([[t.dim, "  Loading translations…"]]);
  if (picker.status === "error") {
    return message([
      [plain, "  "],
      [t.amber, look.glyphs.warning],
      [plain, " could not load translations"],
    ]);
  }
  const columns = pickerRowColumns(box.inner);
  // The body rows that are not the list: a blank row, the prompt and its rule.
  const capacity = Math.max(1, box.maxHeight - FRAME_ROWS - 3);
  const first = windowStart(picker.selectedIndex, picker.visibleItems.length, capacity);
  const list = picker.visibleItems.slice(first, first + capacity).map((item, i) => {
    const selected = first + i === picker.selectedIndex;
    // Favorites come first (the reducer orders them) and carry a gold star.
    const favorite = picker.favorites.includes(item.id);
    const name = item.id === currentId ? `${item.name} (current)` : item.name;
    return frameRow(
      h,
      t,
      box,
      [
        [plain, "  "],
        [t.gold, favorite ? `${look.glyphs.star} ` : "  "],
        [t.lapis, fitWidth(item.id, columns.code) + " "],
        [plain, fitWidth(name, columns.name) + " "],
        [t.dim, fitWidth(item.languageEnglishName, columns.language)],
      ],
      selected,
    );
  });
  return aedicula(
    h,
    look,
    box,
    "TRANSLATIONES",
    [
      frameRow(h, t, box, []),
      inputRow(
        h,
        look,
        box,
        picker.query,
        "type to filter",
        (query) => AppMessage.DispatchedReaderAction({ action: { type: "TranslationPickerQueryTyped", query } }),
        AppMessage.DispatchedReaderAction({ action: { type: "TranslationPickerAccepted" } }),
      ),
      frameRow(h, t, box, [[t.stone, innerRule(box.inner)]]),
      ...(list.length === 0 ? [frameRow(h, t, box, [[t.dim, "  no match"]])] : list),
    ],
    footer,
  );
};

// ─── CLAVES: the keys ─────────────────────────────────────────────────────────

// The columns of a key's label; the description follows.
const KEY_LABEL_WIDTH = 14;

// keysCapacity — the rows of the list that fit in the frame on a terminal of
// this size.
export function keysCapacity(columns: number, rows: number): number {
  return Math.max(1, aediculaBox(columns, rows).maxHeight - FRAME_ROWS);
}

// The keys view lists the keymap (keymap.ts): every key that works, grouped
// by where it works. The key is the signal color, its description the text
// color, the group names dim. When the list is taller than the frame, ↑ ↓
// scroll it, and the footer says which rows are on screen.
export const keysOverlay = (h: H, look: Look, size: ScreenSize, scroll: number) => {
  const t = look.theme;
  const box = aediculaBox(size.columns, size.rows, size.spread);
  const rows = keysViewRows();
  const capacity = keysCapacity(size.columns, size.rows);
  const first = Math.min(Math.max(0, scroll), maxKeysScroll(capacity));
  const shown = rows.slice(first, first + capacity);
  const body = shown.map((row) =>
    row.kind === "blank"
      ? frameRow(h, t, box, [])
      : row.kind === "header"
        ? frameRow(h, t, box, [[t.dim, `  ${row.title}`]])
        : frameRow(h, t, box, [
            [plain, "    "],
            [t.signal, fitWidth(row.label, KEY_LABEL_WIDTH)],
            [plain, fitWidth(row.description, Math.max(0, box.inner - 4 - KEY_LABEL_WIDTH - 2))],
          ]),
  );
  const scrolls = rows.length > capacity;
  const footer: Segment[] = [
    ...footerSegments(t, [...(scrolls ? ([["↑↓", "scroll"]] as const) : []), ["esc", "close"]]),
    ...(scrolls ? ([[t.dim, `   rows ${first + 1}-${first + shown.length} of ${rows.length}`]] as Segment[]) : []),
  ];
  return aedicula(h, look, box, "CLAVES", body, footer);
};

