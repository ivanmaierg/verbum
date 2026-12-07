// Why: an overlay is an "aedicula" (ADR 0012): a double-line frame with a
// Latin title in its top border and a blank margin (the matte) of 3 columns
// at each side, over the dimmed view. Its geometry and its rows are pure, so
// they are tested without a terminal.

import { displayWidth, fitWidth } from "@/tui/reader/display-width";
import { pageLayoutFor } from "@/tui/reader/reader-layout";

// The blank columns at each side of the frame.
export const MATTE = 3;
// The frame is at most 58 columns wide (the approved mock).
export const FRAME_MAX_WIDTH = 58;

export interface AediculaBox {
  // The frame's width, borders included, and the columns between the borders.
  readonly frameWidth: number;
  readonly inner: number;
  // The whole overlay: the frame and its matte.
  readonly width: number;
  readonly left: number;
  readonly top: number;
  // The span of the page that the overlay's rows clear: the whole width of
  // the page, or of both pages, so no letter of a long verse shows beside
  // the frame.
  readonly rowLeft: number;
  readonly rowWidth: number;
  // The most rows the overlay may take, borders included.
  readonly maxHeight: number;
}

// aediculaBox — where the overlay sits on a terminal of this size: centred,
// 3 rows from the top (2 in a short terminal), and never taller than the
// terminal less 2 rows above and below. The frame keeps its own maximum
// width over a double page (`spread`: the switch of the double page).
export function aediculaBox(columns: number, rows: number, spread = false): AediculaBox {
  const frameWidth = Math.max(20, Math.min(FRAME_MAX_WIDTH, columns - 2 * MATTE));
  const width = frameWidth + 2 * MATTE;
  const pageWidth = pageLayoutFor(columns, spread).width;
  return {
    rowLeft: Math.max(0, Math.floor((columns - pageWidth) / 2)),
    rowWidth: pageWidth,
    frameWidth,
    inner: frameWidth - 2,
    width,
    left: Math.max(0, Math.floor((columns - width) / 2)),
    top: rows >= 22 ? 3 : 2,
    maxHeight: Math.max(8, rows - 4),
  };
}

// topBorder — "╔════ INDEX ════╗" as three strings, so the title can take its
// own color. The title is centred, with one space at each side.
export function topBorder(title: string, frameWidth: number): { left: string; title: string; right: string } {
  const label = ` ${title} `;
  const inner = frameWidth - 2;
  const before = Math.max(0, Math.floor((inner - displayWidth(label)) / 2));
  const after = Math.max(0, inner - before - displayWidth(label));
  return { left: "╔" + "═".repeat(before), title: label, right: "═".repeat(after) + "╗" };
}

export function bottomBorder(frameWidth: number): string {
  return "╚" + "═".repeat(frameWidth - 2) + "╝";
}

// innerRule — the thin rule inside the frame, 2 columns in from each border.
export function innerRule(inner: number): string {
  return "  " + "─".repeat(Math.max(0, inner - 4)) + "  ";
}

// pickerRowColumns — the columns of a translation row inside a frame with
// `inner` columns: a 2-column margin, the star (2), the code (8 and a gap),
// the name, a gap, the language, a 2-column margin. The name gets most of
// the row: "Berean Standard Bible (current)" fits at 60 columns.
export function pickerRowColumns(inner: number): { readonly code: number; readonly name: number; readonly language: number } {
  const code = inner >= 56 ? 8 : 7;
  const free = Math.max(0, inner - 4 - 2 - (code + 1));
  const language = Math.min(10, Math.max(6, Math.round(free * 0.2)));
  return { code, name: Math.max(0, free - language - 1), language };
}

// A row of the palette's list: a section header, an item, or a blank row.
export type ListRow<T> =
  | { readonly kind: "header"; readonly title: string }
  | { readonly kind: "item"; readonly index: number; readonly item: T }
  | { readonly kind: "blank" };

// listRows — the sections as rows: a header, its items, and a blank row
// between sections.
export function listRows<T>(
  sections: ReadonlyArray<{ readonly title: string; readonly items: ReadonlyArray<{ readonly index: number; readonly item: T }> }>,
): ListRow<T>[] {
  return sections.flatMap((section, i) => [
    ...(i > 0 ? [{ kind: "blank" } as const] : []),
    { kind: "header", title: section.title } as const,
    ...section.items.map((row) => ({ kind: "item", index: row.index, item: row.item }) as const),
  ]);
}

// windowRows — the rows that fit in `capacity`, keeping the selected item on
// screen: from the top while it fits, then the selected item is the last row.
export function windowRows<T>(rows: readonly ListRow<T>[], selectedIndex: number, capacity: number): ListRow<T>[] {
  if (capacity <= 0) return [];
  if (rows.length <= capacity) return [...rows];
  const at = rows.findIndex((r) => r.kind === "item" && r.index === selectedIndex);
  const first = Math.min(Math.max(0, at - capacity + 1), rows.length - capacity);
  return rows.slice(first, first + capacity);
}

// twoColumns — a label and a detail in `width` columns: the label padded to
// `labelWidth` (or to its own width and a 2-column gap, when it is longer),
// then the detail, both cut by display width. A label with no detail takes
// the whole row.
export function twoColumns(label: string, detail: string, labelWidth: number, width: number): { label: string; detail: string } {
  const wanted = detail === "" ? width : Math.max(labelWidth, displayWidth(label) + 2);
  const shownLabel = fitWidth(label, Math.min(wanted, width));
  const rest = Math.max(0, width - displayWidth(shownLabel));
  return { label: shownLabel, detail: fitWidth(detail, rest) };
}
