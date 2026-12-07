// Why: what fits on screen is a pure function of the terminal size. The
// reading view pages by the rows the body has (defect A2: pages of a fixed
// 15 verses ran off the terminal), long lists show a window around the
// selection, and the key hints drop what does not fit.

import type { Verse } from "@/domain/passage";
import { displayWidth } from "@/tui/reader/display-width";
import { PAGE_MAX_WIDTH, PREFIX_LEN, pageWidthFor, wordWrap } from "@/tui/reader/reader-text";

export { HINT_SEPARATOR, displayWidth, fitHints, fitWidth } from "@/tui/reader/display-width";

// Paginate — the index of the first verse of every page, in order. The first
// page starts at 0, so the list is never empty.
export type Paginate = (verses: readonly Verse[]) => readonly number[];

// wrapWidthFor — the columns a verse's text has on a page of `pageWidth`: the
// page without the verse prefix and a right margin (5 columns on a full page,
// 2 on a narrow one), at least 20.
export function wrapWidthFor(pageWidth: number): number {
  const rightMargin = pageWidth >= 72 ? 5 : 2;
  return Math.max(20, pageWidth - PREFIX_LEN - rightMargin);
}

// pageEndFrom — the index after the last verse that fits on a page that
// starts at `start`: verses are added while they fit in `bodyRows`, counting
// wrapped rows and one blank row between verses. A verse taller than the
// body still gets a page of its own (the view clips it).
export function pageEndFrom(verses: readonly Verse[], start: number, wrapWidth: number, bodyRows: number): number {
  let used = 0;
  let end = start;
  while (end < verses.length) {
    const height = wordWrap(verses[end]!.text, wrapWidth).length;
    const needed = used === 0 ? height : used + 1 + height;
    if (used > 0 && needed > bodyRows) break;
    used = needed;
    end++;
  }
  return end;
}

// pagesByHeight — the page starts when every page is filled from the first
// verse on (pageEndFrom).
export function pagesByHeight(verses: readonly Verse[], wrapWidth: number, bodyRows: number): number[] {
  const starts = [0];
  let end = pageEndFrom(verses, 0, wrapWidth, bodyRows);
  while (end < verses.length) {
    starts.push(end);
    end = pageEndFrom(verses, end, wrapWidth, bodyRows);
  }
  return starts;
}

// fixedPages — pages of the same verse count (the reducer's default).
export const fixedPages =
  (size: number): Paginate =>
  (verses) => {
    const starts = [0];
    for (let i = size; i < verses.length; i += size) starts.push(i);
    return starts;
  };

// The rows of the reading view that are not verses: the top rule, the frieze,
// its rule, a blank row, the HUD's rule and the HUD.
export const READING_CHROME_ROWS = 6;

// bodyRowsFor — the rows the verses have in a terminal of `rows` rows.
export function bodyRowsFor(rows: number): number {
  return Math.max(1, rows - READING_CHROME_ROWS);
}

// ─── The double page ──────────────────────────────────────────────────────────
// A wide terminal shows two pages side by side, like an open book. A page
// stays 76 columns: the line length of the text does not grow.

// The blank columns between the two pages.
export const SPREAD_GUTTER = 4;
// The narrowest terminal that shows two pages: two pages and the gutter.
export const SPREAD_MIN_COLUMNS = 2 * PAGE_MAX_WIDTH + SPREAD_GUTTER;

export interface PageLayout {
  // The pages on screen, side by side.
  readonly pages: 1 | 2;
  // The width of one page.
  readonly pageWidth: number;
  // The blank columns between the pages (0 with one page).
  readonly gutter: number;
  // The width of everything: the pages and the gutter. The frieze, the rules
  // and the HUD have this width.
  readonly width: number;
}

// spreadEnabledFor — the switch: VERBUM_SPREAD=off (or 0, or false) keeps a
// single page at any width.
export function spreadEnabledFor(env: Record<string, string | undefined>): boolean {
  const value = (env["VERBUM_SPREAD"] ?? "").trim().toLowerCase();
  return !(value === "off" || value === "0" || value === "false");
}

// pageLayoutFor — one page, or two when the terminal has 156 columns or more
// and the switch (`spread`) is on.
export function pageLayoutFor(columns: number, spread: boolean): PageLayout {
  if (spread && columns >= SPREAD_MIN_COLUMNS) {
    return { pages: 2, pageWidth: PAGE_MAX_WIDTH, gutter: SPREAD_GUTTER, width: SPREAD_MIN_COLUMNS };
  }
  const pageWidth = pageWidthFor(columns);
  return { pages: 1, pageWidth, gutter: 0, width: pageWidth };
}

// A page: the index of its first verse and the index after its last one.
export interface PageRange {
  readonly start: number;
  readonly end: number;
}

// spreadPages — the pages on screen when the first one starts at `start`,
// left to right. A page continues where the one before ends. At the end of a
// chapter a page is short, or empty (start === end): the rest stays blank.
export function spreadPages(verses: readonly Verse[], start: number, wrapWidth: number, bodyRows: number, pages: 1 | 2): PageRange[] {
  const ranges: PageRange[] = [];
  let from = start;
  for (let i = 0; i < pages; i++) {
    const end = pageEndFrom(verses, from, wrapWidth, bodyRows);
    ranges.push({ start: from, end });
    from = end;
  }
  return ranges;
}

// paginateFor — the paging of a terminal of this size: the index of the
// first verse of everything that is on screen at once. With two pages that
// is a spread, so its starts are every second page start. The reader then
// moves through a spread as it moves through a page: ↑ ↓ cross from one
// page to the other, and [ ] turn both.
export function paginateFor(columns: number, rows: number, spread: boolean): Paginate {
  const layout = pageLayoutFor(columns, spread);
  const wrapWidth = wrapWidthFor(layout.pageWidth);
  const bodyRows = bodyRowsFor(rows);
  return (verses) => pagesByHeight(verses, wrapWidth, bodyRows).filter((_, i) => i % layout.pages === 0);
}

// pageStartFor — the start of the page that holds verse `index`.
export function pageStartFor(starts: readonly number[], index: number): number {
  let start = 0;
  for (const s of starts) {
    if (s > index) break;
    start = s;
  }
  return start;
}

// pageEndFor — the index after the last verse of the page that starts at
// `pageStart`: the next page's start, or `total` on the last page.
export function pageEndFor(starts: readonly number[], pageStart: number, total: number): number {
  return starts.find((s) => s > pageStart) ?? total;
}

// windowStart — the first visible row of a list of `count` rows when only
// `capacity` fit: 0 while the selection fits, then the selection is the last
// visible row.
export function windowStart(selected: number, count: number, capacity: number): number {
  if (capacity <= 0 || count <= capacity) return 0;
  return Math.min(Math.max(0, selected - capacity + 1), count - capacity);
}
