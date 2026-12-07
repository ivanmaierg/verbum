import { describe, it, expect } from "bun:test";
import { hintsFor, pageWidthFor, truncateWidth } from "@/tui/reader/reader-text";
import { GLYPHS } from "@/tui/chrome/chrome";
import type { ReaderState } from "@/tui/reader/reader-reducer";
import type { Reference } from "@/domain/reference";
import type { Passage } from "@/domain/passage";
import { DEFAULT_TRANSLATION_ID, makeTranslationId } from "@/domain/translations";

const johnRef: Reference = {
  book: "JHN" as import("@/domain/book-id").BookId,
  chapter: 3,
  verses: { start: 1, end: Number.MAX_SAFE_INTEGER },
};

const mockPassage: Passage = {
  reference: johnRef,
  verses: [{ number: 1, text: "In the beginning" }],
};

const translation = { translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };

const palette: Extract<ReaderState, { kind: "awaiting" }> = {
  kind: "awaiting",
  query: "",
  parseError: null,
  suggestions: [],
  selectedIndex: -1,
  phase: "book",
  chapters: [],
  bookChosen: null,
};

const loaded: Extract<ReaderState, { kind: "loaded" }> = {
  kind: "loaded",
  passage: mockPassage,
  ref: johnRef,
  cursorIndex: 0,
  pageStartIndex: 0,
  versePicker: null,
  translationPicker: null,
  ...translation,
};

describe("hintsFor (the key hints of a state, least needed first)", () => {
  it("reading: red letter, verse, page, chapter, translation, keys, palette, quit", () => {
    expect(hintsFor(loaded)).toEqual(["r red letter", "↑↓ verse", "[ ] page", "n p chapter", "t translation", "? keys", "/ palette", "q quit"]);
  });

  it("palette, book phase: complete, suggest, open, quit", () => {
    expect(hintsFor(palette)).toEqual(["Tab complete", "↑↓ suggest", "Enter open", "q quit"]);
  });

  // q is a letter once something is typed (keymap.ts).
  it("palette: no q quit once something is typed", () => {
    expect(hintsFor({ ...palette, query: "jo" })).toEqual(["Tab complete", "↑↓ suggest", "Enter open"]);
  });

  it("the palette names Esc only when a view is behind it", () => {
    expect(hintsFor(palette).join(" ")).not.toContain("Esc");
    expect(hintsFor({ ...palette, returnTo: loaded })).toEqual([
      "Tab complete",
      "↑↓ suggest",
      "Enter open",
      "Esc close",
      "q quit",
    ]);
  });

  it("palette, chapter phase: names the book whose chapter is picked", () => {
    const chapterPhase: ReaderState = {
      ...palette,
      query: "John ",
      selectedIndex: 0,
      phase: "chapter",
      chapters: [1, 2, 3],
      bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
    };
    expect(hintsFor(chapterPhase)).toEqual(["Pick a chapter — John"]);
  });

  it("loading: names the chapter that is coming", () => {
    expect(hintsFor({ kind: "loading", ref: johnRef, intent: "view", ...translation })).toEqual(["loading chapter 3"]);
  });

  it("loading another translation of the chapter on screen: names the translation", () => {
    expect(
      hintsFor({
        kind: "loading",
        ref: johnRef,
        intent: "view",
        translationId: makeTranslationId("KJV"),
        translationName: "King James Version",
        returnTo: loaded,
      }),
    ).toEqual(["loading King James Version"]);
  });

  it("verse picker: rows, cells, accept, cancel", () => {
    expect(hintsFor({ ...loaded, versePicker: { selectedIndex: 0 } })).toEqual([
      "Pick a verse",
      "↑↓ row",
      "←→ cell",
      "Tab accept",
      "Esc cancel",
    ]);
  });

  it("translation picker: the favorite hint uses the glyph set's star", () => {
    const picking: ReaderState = {
      ...loaded,
      translationPicker: { status: "ready", query: "", items: [], visibleItems: [], selectedIndex: 0, favorites: [] },
    };
    expect(hintsFor(picking)).toEqual(["type to filter", "↑↓ navigate", "Tab ★ favorite", "Enter select", "Esc dismiss"]);
    expect(hintsFor(picking, GLYPHS.plain)).toContain("Tab * favorite");
  });

  it("error: the palette and quit", () => {
    const failed: ReaderState = {
      kind: "network-error",
      ref: johnRef,
      reason: { _tag: "NetworkError", message: "unreachable" },
      ...translation,
    };
    expect(hintsFor(failed)).toEqual(["/ palette", "q quit"]);
  });
});

describe("pageWidthFor", () => {
  it("is the terminal width, at most the 76 columns of the design", () => {
    expect(pageWidthFor(60)).toBe(60);
    expect(pageWidthFor(76)).toBe(76);
    expect(pageWidthFor(120)).toBe(76);
  });
});

describe("truncateWidth", () => {
  it("keeps a text that fits", () => {
    expect(truncateWidth("Berean Standard Bible", 30)).toBe("Berean Standard Bible");
  });
  it("cuts a longer text and ends it with an ellipsis, inside the width", () => {
    expect(truncateWidth("Berean Standard Bible", 10)).toBe("Berean St…");
    expect(truncateWidth("聖書聖書聖書", 5)).toBe("聖書…");
  });
  it("is empty when there is no room", () => {
    expect(truncateWidth("abc", 0)).toBe("");
  });
});
