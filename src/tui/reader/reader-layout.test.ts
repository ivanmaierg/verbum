import { describe, it, expect } from "bun:test";
import {
  displayWidth,
  fitHints,
  fitWidth,
  fixedPages,
  pageEndFor,
  pageStartFor,
  pagesByHeight,
  windowStart,
  wrapWidthFor,
} from "@/tui/reader/reader-layout";
import type { Verse } from "@/domain/passage";

const verse = (number: number, words: number): Verse => ({
  number,
  text: Array.from({ length: words }, () => "word").join(" "),
});

describe("pagesByHeight (pages fill the rows the body has)", () => {
  // "word word" is 9 columns: at wrap width 9, a verse of 2n words is n rows.
  it("puts as many verses on a page as fit, with one blank row between verses", () => {
    const verses = [verse(1, 2), verse(2, 2), verse(3, 2), verse(4, 2)];
    // 5 rows: verse, blank, verse, blank, verse.
    expect(pagesByHeight(verses, 9, 5)).toEqual([0, 3]);
    // 4 rows: a third verse needs a fifth row.
    expect(pagesByHeight(verses, 9, 4)).toEqual([0, 2]);
  });

  it("counts wrapped rows", () => {
    const verses = [verse(1, 6), verse(2, 2), verse(3, 2)];
    // verse 1 is 3 rows; 3 + 1 + 1 = 5 rows hold verses 1 and 2.
    expect(pagesByHeight(verses, 9, 5)).toEqual([0, 2]);
  });

  it("a verse taller than the body still gets a page of its own", () => {
    const verses = [verse(1, 2), verse(2, 40), verse(3, 2)];
    expect(pagesByHeight(verses, 9, 5)).toEqual([0, 1, 2]);
  });

  it("an empty chapter has one empty page", () => {
    expect(pagesByHeight([], 9, 5)).toEqual([0]);
  });
});

describe("page lookup", () => {
  const starts = [0, 3, 7];
  it("pageStartFor is the start of the page that holds the verse", () => {
    expect(pageStartFor(starts, 0)).toBe(0);
    expect(pageStartFor(starts, 2)).toBe(0);
    expect(pageStartFor(starts, 3)).toBe(3);
    expect(pageStartFor(starts, 9)).toBe(7);
  });
  it("pageEndFor is the first verse after the page (the total on the last page)", () => {
    expect(pageEndFor(starts, 0, 10)).toBe(3);
    expect(pageEndFor(starts, 3, 10)).toBe(7);
    expect(pageEndFor(starts, 7, 10)).toBe(10);
  });
  it("fixedPages is the old paging: pages of the same verse count", () => {
    expect(fixedPages(15)(Array.from({ length: 36 }, (_, i) => verse(i + 1, 1)))).toEqual([0, 15, 30]);
  });
});

describe("wrapWidthFor", () => {
  it("is the page width without the verse prefix and a right margin, at least 20", () => {
    expect(wrapWidthFor(76)).toBe(60); // 76 - 11 - 5, as in the approved mock
    expect(wrapWidthFor(60)).toBe(47); // 60 - 11 - 2
    expect(wrapWidthFor(10)).toBe(20);
  });
});

describe("windowStart (a long list shows the rows around the selection)", () => {
  it("starts at 0 while the selection fits", () => {
    expect(windowStart(0, 50, 10)).toBe(0);
    expect(windowStart(9, 50, 10)).toBe(0);
  });
  it("scrolls so the selection is the last visible row", () => {
    expect(windowStart(10, 50, 10)).toBe(1);
    expect(windowStart(49, 50, 10)).toBe(40);
  });
  it("never scrolls past the end, and handles a short list", () => {
    expect(windowStart(3, 5, 10)).toBe(0);
    expect(windowStart(-1, 5, 10)).toBe(0);
  });
});

describe("display width", () => {
  it("counts columns, not UTF-16 units", () => {
    expect(displayWidth("abc")).toBe(3);
    expect(displayWidth("聖書")).toBe(4); // wide characters take 2 columns
    expect(displayWidth("é")).toBe(1); // a combining accent takes none
  });

  it("fitWidth pads to the width", () => {
    expect(fitWidth("abc", 6)).toBe("abc   ");
    expect(displayWidth(fitWidth("聖書", 6))).toBe(6);
  });

  it("fitWidth truncates with an ellipsis and never splits a wide character", () => {
    expect(fitWidth("abcdefgh", 5)).toBe("abcd…");
    const cut = fitWidth("聖書聖書聖書", 6);
    expect(displayWidth(cut)).toBe(6);
    expect(cut.endsWith("…") || cut.endsWith("… ")).toBe(true);
  });

  it("fitWidth keeps a combining sequence whole", () => {
    const cut = fitWidth("प्म संदेश प्म संदेश", 8);
    expect(displayWidth(cut)).toBe(8);
  });
});

describe("fitHints (the key hints that fit the width)", () => {
  const hints = ["↑↓ verse", "[ ] page", "n p chapter", "/ palette", "q quit"];
  it("keeps every hint when they fit", () => {
    expect(fitHints(hints, 80)).toBe("↑↓ verse  •  [ ] page  •  n p chapter  •  / palette  •  q quit");
  });
  it("drops hints from the left until the rest fits", () => {
    expect(fitHints(hints, 40)).toBe("n p chapter  •  / palette  •  q quit");
    expect(fitHints(hints, 10)).toBe("q quit");
  });
  it("is empty when not even the last hint fits", () => {
    expect(fitHints(hints, 3)).toBe("");
  });
});
