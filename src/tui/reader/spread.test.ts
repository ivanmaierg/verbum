// Why: a wide terminal shows a double page, like an open book (Ivan, item
// 167: "Doble página"). The rules that are easy to get wrong are here: the
// threshold, the page breaks of a spread, the focus crossing from one page
// to the other, a whole spread per turn, and a resize across the threshold.

import { describe, it, expect } from "bun:test";
import {
  SPREAD_GUTTER,
  SPREAD_MIN_COLUMNS,
  pageLayoutFor,
  pagesByHeight,
  paginateFor,
  spreadEnabledFor,
  spreadPages,
  wrapWidthFor,
} from "@/tui/reader/reader-layout";
import { readerReducer, repaginated } from "@/tui/reader/reader-reducer";
import type { ReaderAction, ReaderState } from "@/tui/reader/reader-reducer";
import type { Passage, Verse } from "@/domain/passage";
import type { Reference } from "@/domain/reference";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";

// Verses of one row each: with 9 verse rows a page holds 5 verses
// (verse, blank, verse, blank, …).
const verses = (count: number): Verse[] => Array.from({ length: count }, (_, i) => ({ number: i + 1, text: `Verse ${i + 1}` }));
// A terminal of 15 rows has 9 verse rows (15 less 6 rows of chrome).
const ROWS = 15;

describe("pageLayoutFor (one page, or two when the terminal is wide enough)", () => {
  it("the threshold is two pages of 76 columns and a gutter of 4: 156 columns", () => {
    expect(SPREAD_GUTTER).toBe(4);
    expect(SPREAD_MIN_COLUMNS).toBe(156);
  });

  it("156 columns or more is a spread; the spread is always 156 columns wide", () => {
    expect(pageLayoutFor(156, true)).toEqual({ pages: 2, pageWidth: 76, gutter: 4, width: 156 });
    expect(pageLayoutFor(200, true)).toEqual({ pages: 2, pageWidth: 76, gutter: 4, width: 156 });
  });

  it("one column below the threshold is a single page, as before", () => {
    expect(pageLayoutFor(155, true)).toEqual({ pages: 1, pageWidth: 76, gutter: 0, width: 76 });
    expect(pageLayoutFor(80, true)).toEqual({ pages: 1, pageWidth: 76, gutter: 0, width: 76 });
    expect(pageLayoutFor(60, true)).toEqual({ pages: 1, pageWidth: 60, gutter: 0, width: 60 });
  });

  it("the switch keeps a single page at any width", () => {
    expect(pageLayoutFor(200, false)).toEqual({ pages: 1, pageWidth: 76, gutter: 0, width: 76 });
  });

  it("the line length of a page does not grow in a spread", () => {
    expect(wrapWidthFor(pageLayoutFor(200, true).pageWidth)).toBe(wrapWidthFor(pageLayoutFor(80, true).pageWidth));
  });
});

describe("spreadEnabledFor (VERBUM_SPREAD=off)", () => {
  it("is on by default, and off only for off, 0 or false", () => {
    expect(spreadEnabledFor({})).toBe(true);
    expect(spreadEnabledFor({ VERBUM_SPREAD: "" })).toBe(true);
    expect(spreadEnabledFor({ VERBUM_SPREAD: "on" })).toBe(true);
    expect(spreadEnabledFor({ VERBUM_SPREAD: "off" })).toBe(false);
    expect(spreadEnabledFor({ VERBUM_SPREAD: "OFF" })).toBe(false);
    expect(spreadEnabledFor({ VERBUM_SPREAD: "0" })).toBe(false);
    expect(spreadEnabledFor({ VERBUM_SPREAD: "false" })).toBe(false);
  });
});

describe("the page breaks of a spread", () => {
  const twelve = verses(12);
  const single = paginateFor(80, ROWS, true)(twelve);

  it("a single page breaks where it did before", () => {
    expect(single).toEqual([0, 5, 10]);
    expect(single).toEqual(pagesByHeight(twelve, wrapWidthFor(76), 9));
  });

  it("a spread starts at every second page: the right page continues the left one", () => {
    expect(paginateFor(200, ROWS, true)(twelve)).toEqual([0, 10]);
    expect(paginateFor(156, ROWS, true)(verses(30))).toEqual([0, 10, 20]);
  });

  it("below the threshold, or with the switch off, the paging is the single one", () => {
    expect(paginateFor(155, ROWS, true)(twelve)).toEqual(single);
    expect(paginateFor(200, ROWS, false)(twelve)).toEqual(single);
  });

  it("spreadPages gives the verses of the left page, then of the right page", () => {
    expect(spreadPages(twelve, 0, wrapWidthFor(76), 9, 2)).toEqual([
      { start: 0, end: 5 },
      { start: 5, end: 10 },
    ]);
  });

  it("at the end of a chapter the rest stays blank: a short right page, or an empty one", () => {
    expect(spreadPages(twelve, 10, wrapWidthFor(76), 9, 2)).toEqual([
      { start: 10, end: 12 },
      { start: 12, end: 12 },
    ]);
    expect(spreadPages(verses(7), 0, wrapWidthFor(76), 9, 2)).toEqual([
      { start: 0, end: 5 },
      { start: 5, end: 7 },
    ]);
  });

  it("a single page is one page", () => {
    expect(spreadPages(twelve, 5, wrapWidthFor(76), 9, 1)).toEqual([{ start: 5, end: 10 }]);
  });

  it("a wrapped verse counts its rows on the page it is on", () => {
    // 60 columns of text per page: this verse takes 3 rows.
    const long: Verse = { number: 1, text: Array.from({ length: 30 }, () => "word").join(" ") };
    const list = [long, ...verses(11).map((v) => ({ ...v, number: v.number + 1 }))];
    // Left: the long verse (3) + blank + 3 short verses with blanks (5) = 9 rows.
    expect(spreadPages(list, 0, wrapWidthFor(76), 9, 2)).toEqual([
      { start: 0, end: 4 },
      { start: 4, end: 9 },
    ]);
  });
});

describe("movement in a spread", () => {
  const ref: Reference = { book: "JHN" as import("@/domain/book-id").BookId, chapter: 3, verses: { start: 1, end: 1 } };
  const passage: Passage = { reference: ref, verses: verses(30) };
  const loaded = (cursorIndex: number, pageStartIndex: number): ReaderState => ({
    kind: "loaded",
    passage,
    ref,
    cursorIndex,
    pageStartIndex,
    versePicker: null,
    translationPicker: null,
    translationId: DEFAULT_TRANSLATION_ID,
    translationName: "Berean Standard Bible",
  });
  const spread = paginateFor(200, ROWS, true);
  const run = (state: ReaderState, ...actions: ReaderAction[]) => actions.reduce((s, a) => readerReducer(s, a, spread), state);

  it("↓ on the last verse of the left page goes to the first verse of the right page, in the same spread", () => {
    expect(run(loaded(4, 0), { type: "CursorMovedDown" })).toEqual(loaded(5, 0));
  });

  it("↑ on the first verse of the right page goes back to the left page", () => {
    expect(run(loaded(5, 0), { type: "CursorMovedUp" })).toEqual(loaded(4, 0));
  });

  it("↓ on the last verse of the right page opens the next spread", () => {
    expect(run(loaded(9, 0), { type: "CursorMovedDown" })).toEqual(loaded(10, 10));
  });

  it("↑ on the first verse of a spread opens the one before, at its last verse", () => {
    expect(run(loaded(10, 10), { type: "CursorMovedUp" })).toEqual(loaded(9, 0));
  });

  it("] and [ turn a whole spread", () => {
    expect(run(loaded(2, 0), { type: "PageAdvanced" })).toEqual(loaded(10, 10));
    expect(run(loaded(10, 10), { type: "PageAdvanced" })).toEqual(loaded(20, 20));
    expect(run(loaded(20, 20), { type: "PageAdvanced" })).toEqual(loaded(20, 20));
    expect(run(loaded(23, 20), { type: "PageRetreated" })).toEqual(loaded(10, 10));
  });

  it("a chapter opens on the spread that holds the verse asked for", () => {
    const loading: ReaderState = { kind: "loading", ref: { ...ref, verses: { start: 17, end: 17 } }, intent: "view", translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };
    expect(run(loading, { type: "PassageFetched", passage })).toMatchObject({ cursorIndex: 16, pageStartIndex: 10 });
  });
});

describe("a resize across the threshold keeps the focused verse on screen", () => {
  const ref: Reference = { book: "JHN" as import("@/domain/book-id").BookId, chapter: 3, verses: { start: 1, end: 1 } };
  const passage: Passage = { reference: ref, verses: verses(30) };
  const loaded = (cursorIndex: number, pageStartIndex: number): ReaderState => ({
    kind: "loaded",
    passage,
    ref,
    cursorIndex,
    pageStartIndex,
    versePicker: null,
    translationPicker: null,
    translationId: DEFAULT_TRANSLATION_ID,
    translationName: "Berean Standard Bible",
  });

  it("two pages to one: the page is the one that holds the verse (it was the right page)", () => {
    // Verse 8 (index 7) is on the right page of the first spread.
    expect(repaginated(loaded(7, 0), paginateFor(155, ROWS, true))).toEqual(loaded(7, 5));
  });

  it("one page to two: the spread is the one that holds the verse", () => {
    // Index 17 is on the single page that starts at 15; its spread starts at 10.
    expect(repaginated(loaded(17, 15), paginateFor(156, ROWS, true))).toEqual(loaded(17, 10));
  });

  it("the verse is inside the page or the spread after the resize", () => {
    for (const cursor of [0, 4, 5, 9, 10, 17, 29]) {
      for (const columns of [80, 155, 156, 200]) {
        const paginate = paginateFor(columns, ROWS, true);
        const next = repaginated(loaded(cursor, 0), paginate);
        if (next.kind !== "loaded") throw new Error("expected loaded");
        const pages = spreadPages(passage.verses, next.pageStartIndex, wrapWidthFor(76), 9, pageLayoutFor(columns, true).pages);
        expect(cursor).toBeGreaterThanOrEqual(pages[0]!.start);
        expect(cursor).toBeLessThan(pages[pages.length - 1]!.end);
      }
    }
  });
});
