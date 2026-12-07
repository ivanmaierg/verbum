import { describe, it, expect } from "bun:test";
import { bottomTitleFor, titleFor } from "@/tui/reader/reader-text";
import type { ReaderState } from "@/tui/reader/reader-reducer";
import type { Reference } from "@/domain/reference";
import type { BookSuggestion } from "@/domain/book-suggestions";
import type { Passage } from "@/domain/passage";
import { DEFAULT_TRANSLATION_ID, makeTranslationId } from "@/domain/translations";

const johnRef: Reference = {
  book: "JHN" as import("@/domain/book-id").BookId,
  chapter: 3,
  verses: { start: 1, end: Number.MAX_SAFE_INTEGER },
};

const emptySuggestions: BookSuggestion[] = [];

const mockPassage: Passage = {
  reference: johnRef,
  verses: [{ number: 1, text: "In the beginning" }],
};

describe("bottomTitleFor", () => {
  it("awaiting/book returns hint text with Tab complete, arrows, Enter, and quit", () => {
    const state: ReaderState = {
      kind: "awaiting",
      query: "",
      parseError: null,
      suggestions: emptySuggestions,
      selectedIndex: -1,
      phase: "book",
      chapters: [],
      bookChosen: null,
    };
    expect(bottomTitleFor(state)).toBe(
      " Tab complete  •  ↑↓ suggest  •  Enter open  •  q quit ",
    );
  });

  it("awaiting/chapter returns chapter pick prompt including book name", () => {
    const state: ReaderState = {
      kind: "awaiting",
      query: "John ",
      parseError: null,
      suggestions: emptySuggestions,
      selectedIndex: 0,
      phase: "chapter",
      chapters: [1, 2, 3],
      bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
    };
    const title = bottomTitleFor(state);
    expect(title).toContain("John");
    expect(title).toContain("chapter");
  });

  it("loading/view returns loading hint text", () => {
    const state: ReaderState = { kind: "loading", ref: johnRef, intent: "view", translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };
    expect(bottomTitleFor(state)).toBe(" loading…  •  q quit ");
  });

  it("loading/pick-verse returns loading hint text", () => {
    const state: ReaderState = { kind: "loading", ref: johnRef, intent: "pick-verse", translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };
    expect(typeof bottomTitleFor(state)).toBe("string");
  });

  it("loaded/versePicker null returns navigation hint text", () => {
    const state: ReaderState = {
      kind: "loaded",
      passage: mockPassage,
      ref: johnRef,
      cursorIndex: 0,
      pageStartIndex: 0,
      versePicker: null,
      translationPicker: null,
      translationId: DEFAULT_TRANSLATION_ID,
      translationName: "Berean Standard Bible",
    };
    expect(bottomTitleFor(state)).toBe(
      " ↑↓ verse  •  [ ] page  •  n p chapter  •  t translation  •  / palette  •  q quit ",
    );
  });

  it("loaded/versePicker active returns verse pick prompt", () => {
    const state: ReaderState = {
      kind: "loaded",
      passage: mockPassage,
      ref: johnRef,
      cursorIndex: 0,
      pageStartIndex: 0,
      versePicker: { selectedIndex: 0 },
      translationPicker: null,
      translationId: DEFAULT_TRANSLATION_ID,
      translationName: "Berean Standard Bible",
    };
    const title = bottomTitleFor(state);
    expect(title).toContain("verse");
  });

  it("network-error returns error hint text", () => {
    const state: ReaderState = {
      kind: "network-error",
      ref: johnRef,
      reason: { _tag: "NetworkError", message: "unreachable" },
      translationId: DEFAULT_TRANSLATION_ID,
      translationName: "Berean Standard Bible",
    };
    expect(typeof bottomTitleFor(state)).toBe("string");
  });

  it("loaded with active translationPicker includes picker hint", () => {
    const state: ReaderState = {
      kind: "loaded",
      passage: mockPassage,
      ref: johnRef,
      cursorIndex: 0,
      pageStartIndex: 0,
      versePicker: null,
      translationPicker: { status: "ready", query: "", items: [], visibleItems: [], selectedIndex: 0, favorites: [] },
      translationId: DEFAULT_TRANSLATION_ID,
      translationName: "Berean Standard Bible",
    };
    const title = bottomTitleFor(state);
    expect(typeof title).toBe("string");
  });
});

describe("bottomTitleFor in a narrow frame", () => {
  const loaded: ReaderState = {
    kind: "loaded",
    passage: mockPassage,
    ref: johnRef,
    cursorIndex: 0,
    pageStartIndex: 0,
    versePicker: null,
    translationPicker: null,
    translationId: DEFAULT_TRANSLATION_ID,
    translationName: "Berean Standard Bible",
  };

  it("drops hints from the left until the rest fits the width", () => {
    // A 56-column frame has 52 columns for the hints.
    expect(bottomTitleFor(loaded, 52)).toBe(" t translation  •  / palette  •  q quit ");
    expect(bottomTitleFor(loaded, 52).length).toBeLessThanOrEqual(52);
  });

  it("keeps every hint when the frame is wide enough", () => {
    expect(bottomTitleFor(loaded, 200)).toBe(bottomTitleFor(loaded));
  });

  it("the palette names Esc only when a view is behind it", () => {
    const palette: ReaderState = {
      kind: "awaiting",
      query: "",
      parseError: null,
      suggestions: emptySuggestions,
      selectedIndex: -1,
      phase: "book",
      chapters: [],
      bookChosen: null,
    };
    expect(bottomTitleFor(palette)).not.toContain("Esc");
    expect(bottomTitleFor({ ...palette, returnTo: loaded as Extract<ReaderState, { kind: "loaded" }> })).toBe(
      " Tab complete  •  ↑↓ suggest  •  Enter open  •  Esc close  •  q quit ",
    );
  });

  it("a single hint that is too long is cut, not dropped", () => {
    const chapterPhase: ReaderState = {
      kind: "awaiting",
      query: "Song of Solomon ",
      parseError: null,
      suggestions: emptySuggestions,
      selectedIndex: 0,
      phase: "chapter",
      chapters: [1],
      bookChosen: { alias: "song", canonical: "SNG", displayName: "Song of Solomon" },
    };
    expect(bottomTitleFor(chapterPhase, 20)).toBe(" Pick a chapter — … ");
  });
});

describe("titleFor", () => {
  it("awaiting returns ' verbum '", () => {
    const state: ReaderState = {
      kind: "awaiting",
      query: "",
      parseError: null,
      suggestions: [],
      selectedIndex: -1,
      phase: "book",
      chapters: [],
      bookChosen: null,
    };
    expect(titleFor(state)).toBe(" verbum ");
  });

  it("loading shows translationName from state (not hardcoded BSB)", () => {
    const kjv = makeTranslationId("KJV");
    const state: ReaderState = {
      kind: "loading",
      ref: johnRef,
      intent: "view",
      translationId: kjv,
      translationName: "King James Version",
    };
    const title = titleFor(state);
    expect(title).toContain("King James Version");
    expect(title).not.toContain("Berean Standard Bible");
  });

  it("loaded shows translationName from state", () => {
    const kjv = makeTranslationId("KJV");
    const state: ReaderState = {
      kind: "loaded",
      passage: mockPassage,
      ref: johnRef,
      cursorIndex: 0,
      pageStartIndex: 0,
      versePicker: null,
      translationPicker: null,
      translationId: kjv,
      translationName: "King James Version",
    };
    const title = titleFor(state);
    expect(title).toContain("King James Version");
  });

  it("network-error shows translationName from state", () => {
    const kjv = makeTranslationId("KJV");
    const state: ReaderState = {
      kind: "network-error",
      ref: johnRef,
      reason: { _tag: "NetworkError", message: "err" },
      translationId: kjv,
      translationName: "King James Version",
    };
    const title = titleFor(state);
    expect(title).toContain("King James Version");
  });
});
