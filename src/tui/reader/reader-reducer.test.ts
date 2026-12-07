import { describe, it, expect } from "bun:test";
import { readerReducer, initialReaderState, VERSES_PER_PAGE } from "@/tui/reader/reader-reducer";
import type { ReaderState, ReaderAction } from "@/tui/reader/reader-reducer";
import type { BookSuggestion } from "@/domain/book-suggestions";
import type { Passage } from "@/domain/passage";
import type { RepoError } from "@/domain/errors";
import type { Reference } from "@/domain/reference";
import { chaptersForBook } from "@/domain/book-chapters";
import { DEFAULT_TRANSLATION_ID, makeTranslationId } from "@/domain/translations";
import { withTranslation } from "@/tui/reader/reader-reducer";
import type { Translation } from "@/domain/translations";

const johnRef: Reference = {
  book: "JHN" as import("@/domain/book-id").BookId,
  chapter: 3,
  verses: { start: 1, end: Number.MAX_SAFE_INTEGER },
};

const mockPassage: Passage = {
  reference: johnRef,
  verses: [{ number: 16, text: "For God so loved the world..." }],
};

const networkError: RepoError = { _tag: "NetworkError", message: "unreachable" };

function makePassage(count: number): Passage {
  return {
    reference: johnRef,
    verses: Array.from({ length: count }, (_, i) => ({
      number: i + 1,
      text: `Verse ${i + 1}`,
    })),
  };
}

const BSB_TRANSLATION_ID = DEFAULT_TRANSLATION_ID;
const BSB_TRANSLATION_NAME = "Berean Standard Bible";

function makeLoaded(
  passage: Passage,
  cursorIndex: number,
  pageStartIndex: number,
): ReaderState {
  return {
    kind: "loaded",
    passage,
    ref: johnRef,
    cursorIndex,
    pageStartIndex,
    versePicker: null,
    translationPicker: null,
    translationId: BSB_TRANSLATION_ID,
    translationName: BSB_TRANSLATION_NAME,
  };
}

function makeLoading(): ReaderState {
  return { kind: "loading", ref: johnRef, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
}

function dispatch(state: ReaderState, action: ReaderAction): ReaderState {
  return readerReducer(state, action);
}

describe("withTranslation helper", () => {
  it("propagates translationId and translationName from src to base", () => {
    const base = makeLoaded(mockPassage, 0, 0);
    if (base.kind !== "loaded") throw new Error("expected loaded");
    const kjv = makeTranslationId("KJV");
    const result = withTranslation(base, { translationId: kjv, translationName: "King James Version" });
    expect(String(result.translationId)).toBe("KJV");
    expect(result.translationName).toBe("King James Version");
    expect(result.kind).toBe("loaded");
  });
});

describe("readerReducer", () => {
  describe("initial state", () => {
    it("starts in awaiting with empty query, no parseError, empty suggestions, and selectedIndex -1", () => {
      expect(initialReaderState).toEqual({
        kind: "awaiting",
        query: "",
        parseError: null,
        suggestions: [],
        selectedIndex: -1,
        phase: "book",
        chapters: [],
        bookChosen: null,
      });
    });
  });

  describe("VERSES_PER_PAGE", () => {
    it("equals 15", () => {
      expect(VERSES_PER_PAGE).toBe(15);
    });
  });

  describe("QueryTyped", () => {
    it("updates query, clears parseError, recomputes suggestions, and auto-selects top match when awaiting", () => {
      const state: ReaderState = {
        kind: "awaiting",
        query: "",
        parseError: { _tag: "EmptyInput" },
        suggestions: [],
        selectedIndex: 2,
        phase: "book",
        chapters: [],
        bookChosen: null,
      };
      const next = dispatch(state, { type: "QueryTyped", query: "joh" });
      expect(next.kind).toBe("awaiting");
      if (next.kind !== "awaiting") return;
      expect(next.query).toBe("joh");
      expect(next.parseError).toBeNull();
      expect(next.selectedIndex).toBe(0);
      expect(next.suggestions.length).toBeGreaterThan(0);
    });

    it("sets selectedIndex to -1 when query produces no suggestions", () => {
      const state: ReaderState = {
        kind: "awaiting",
        query: "",
        parseError: null,
        suggestions: [],
        selectedIndex: 0,
        phase: "book",
        chapters: [],
        bookChosen: null,
      };
      const next = dispatch(state, { type: "QueryTyped", query: "zzzzz" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.suggestions).toEqual([]);
      expect(next.selectedIndex).toBe(-1);
    });

    it("populates suggestions matching the query", () => {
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
      const next = dispatch(state, { type: "QueryTyped", query: "joh" });
      if (next.kind !== "awaiting") return;
      const displayNames = next.suggestions.map((s) => s.displayName);
      expect(displayNames).toContain("John");
    });

    it("is a no-op when not awaiting", () => {
      const state: ReaderState = { kind: "loading", ref: johnRef, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "QueryTyped", query: "genesis 1" });
      expect(next).toBe(state);
    });
  });

  describe("QuerySubmitted", () => {
    it("transitions awaiting → loading when query parses ok", () => {
      const state: ReaderState = { kind: "awaiting", query: "john 3", parseError: null, suggestions: [], selectedIndex: -1, phase: "book", chapters: [], bookChosen: null };
      const next = dispatch(state, { type: "QuerySubmitted" });
      expect(next.kind).toBe("loading");
      if (next.kind !== "loading") return;
      expect(next.ref.book as string).toBe("JHN");
      expect(next.ref.chapter).toBe(3);
    });

    it("stays awaiting with parseError when query is malformed", () => {
      const state: ReaderState = { kind: "awaiting", query: "jhn 3x", parseError: null, suggestions: [], selectedIndex: -1, phase: "book", chapters: [], bookChosen: null };
      const next = dispatch(state, { type: "QuerySubmitted" });
      expect(next.kind).toBe("awaiting");
      if (next.kind !== "awaiting") return;
      expect(next.parseError).not.toBeNull();
      expect(next.parseError?._tag).toBe("MalformedChapterVerse");
    });

    it("stays awaiting with parseError for empty query", () => {
      const state: ReaderState = { kind: "awaiting", query: "", parseError: null, suggestions: [], selectedIndex: -1, phase: "book", chapters: [], bookChosen: null };
      const next = dispatch(state, { type: "QuerySubmitted" });
      expect(next.kind).toBe("awaiting");
      if (next.kind !== "awaiting") return;
      expect(next.parseError?._tag).toBe("EmptyInput");
    });

    it("is a no-op when not awaiting", () => {
      const state: ReaderState = { kind: "loading", ref: johnRef, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "QuerySubmitted" });
      expect(next).toBe(state);
    });
  });

  describe("PassageFetched", () => {
    it("defaults cursorIndex to 0 when the ref's target verse is not in the passage", () => {
      const state: ReaderState = { kind: "loading", ref: johnRef, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "PassageFetched", passage: mockPassage });
      expect(next).toEqual({
        kind: "loaded",
        passage: mockPassage,
        ref: johnRef,
        cursorIndex: 0,
        pageStartIndex: 0,
        versePicker: null,
        translationPicker: null,
        translationId: BSB_TRANSLATION_ID,
        translationName: BSB_TRANSLATION_NAME,
      });
    });

    it("positions cursor on the verse matching ref.verses.start (page 2)", () => {
      const passage = makePassage(VERSES_PER_PAGE * 3);
      const targetVerse = VERSES_PER_PAGE + 1;
      const ref: Reference = { ...johnRef, verses: { start: targetVerse, end: targetVerse } };
      const state: ReaderState = { kind: "loading", ref, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "PassageFetched", passage });
      if (next.kind !== "loaded") throw new Error("expected loaded state");
      expect(next.cursorIndex).toBe(targetVerse - 1);
      expect(next.pageStartIndex).toBe(VERSES_PER_PAGE);
    });

    it("places page boundary correctly on the third page", () => {
      const passage = makePassage(VERSES_PER_PAGE * 3);
      const targetVerse = VERSES_PER_PAGE * 2 + 1;
      const ref: Reference = { ...johnRef, verses: { start: targetVerse, end: targetVerse } };
      const state: ReaderState = { kind: "loading", ref, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "PassageFetched", passage });
      if (next.kind !== "loaded") throw new Error("expected loaded state");
      expect(next.cursorIndex).toBe(targetVerse - 1);
      expect(next.pageStartIndex).toBe(VERSES_PER_PAGE * 2);
    });

    it("is a no-op when not loading", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const next = dispatch(state, { type: "PassageFetched", passage: mockPassage });
      expect(next).toBe(state);
    });
  });

  describe("FetchFailed", () => {
    it("transitions loading → network-error", () => {
      const state: ReaderState = { kind: "loading", ref: johnRef, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "FetchFailed", ref: johnRef, reason: networkError });
      expect(next).toEqual({ kind: "network-error", ref: johnRef, reason: networkError, translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME });
    });

    it("is a no-op when not loading", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const next = dispatch(state, { type: "FetchFailed", ref: johnRef, reason: networkError });
      expect(next).toBe(state);
    });
  });

  describe("ChapterAdvanced", () => {
    it("transitions loaded → loading with chapter + 1 and resets ref.verses to {1, 1}", () => {
      // Why: ref.verses comes from the user's original input (e.g. john 3:16). On chapter
      // advance the cursor should land at the top of the new chapter, not at verse 16.
      const stateWithVerse16 = makeLoaded(mockPassage, 0, 0);
      const refWithVerse16 = { ...johnRef, verses: { start: 16, end: 16 } };
      const adjusted = { ...stateWithVerse16, ref: refWithVerse16 } as ReaderState;
      const next = dispatch(adjusted, { type: "ChapterAdvanced" });
      expect(next.kind).toBe("loading");
      if (next.kind !== "loading") return;
      expect(next.ref.chapter).toBe(4);
      expect(next.ref.verses).toEqual({ start: 1, end: 1 });
    });

    it("is a no-op from awaiting", () => {
      const next = dispatch(initialReaderState, { type: "ChapterAdvanced" });
      expect(next).toBe(initialReaderState);
    });

    it("is a no-op from loading", () => {
      const state: ReaderState = { kind: "loading", ref: johnRef, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "ChapterAdvanced" });
      expect(next).toBe(state);
    });

    it("is a no-op from network-error", () => {
      const state: ReaderState = { kind: "network-error", ref: johnRef, reason: networkError, translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "ChapterAdvanced" });
      expect(next).toBe(state);
    });

    it("loaded → loading carries no cursorIndex or pageStartIndex", () => {
      const state = makeLoaded(mockPassage, 2, 0);
      const next = dispatch(state, { type: "ChapterAdvanced" });
      expect(next.kind).toBe("loading");
      expect((next as any).cursorIndex).toBeUndefined();
      expect((next as any).pageStartIndex).toBeUndefined();
    });
  });

  describe("ChapterRetreated", () => {
    it("transitions loaded → loading with chapter - 1 when chapter > 1", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const adjustedState = { ...state, ref: { ...johnRef, chapter: 5 } } as ReaderState;
      const next = dispatch(adjustedState, { type: "ChapterRetreated" });
      expect(next.kind).toBe("loading");
      if (next.kind !== "loading") return;
      expect(next.ref.chapter).toBe(4);
    });

    it("stays on chapter 1 and says so (the floor)", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const adjustedState = { ...state, ref: { ...johnRef, chapter: 1 } } as ReaderState;
      const next = dispatch(adjustedState, { type: "ChapterRetreated" });
      expect(next).toMatchObject({ kind: "loaded", ref: { chapter: 1 }, notice: "first chapter reached" });
    });

    it("is a no-op from awaiting", () => {
      const next = dispatch(initialReaderState, { type: "ChapterRetreated" });
      expect(next).toBe(initialReaderState);
    });

    it("is a no-op from loading", () => {
      const state: ReaderState = { kind: "loading", ref: johnRef, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "ChapterRetreated" });
      expect(next).toBe(state);
    });
  });

  describe("PaletteReopened", () => {
    it("transitions loaded → awaiting with cleared query, empty suggestions, selectedIndex -1", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const next = dispatch(state, { type: "PaletteReopened" });
      expect(next).toEqual({
        kind: "awaiting",
        query: "",
        parseError: null,
        suggestions: [],
        selectedIndex: -1,
        phase: "book",
        chapters: [],
        bookChosen: null,
        returnTo: state as Extract<ReaderState, { kind: "loaded" }>,
      });
    });

    it("transitions network-error → awaiting with cleared query, empty suggestions, selectedIndex -1", () => {
      const state: ReaderState = { kind: "network-error", ref: johnRef, reason: networkError, translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "PaletteReopened" });
      expect(next).toEqual({
        kind: "awaiting",
        query: "",
        parseError: null,
        suggestions: [],
        selectedIndex: -1,
        phase: "book",
        chapters: [],
        bookChosen: null,
        returnTo: state,
      });
    });

    it("is a no-op from awaiting", () => {
      const next = dispatch(initialReaderState, { type: "PaletteReopened" });
      expect(next).toBe(initialReaderState);
    });

    it("is a no-op from loading", () => {
      const state: ReaderState = { kind: "loading", ref: johnRef, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "PaletteReopened" });
      expect(next).toBe(state);
    });
  });

  describe("new actions are no-ops outside loaded", () => {
    const newActions: ReaderAction[] = [
      { type: "CursorMovedUp" },
      { type: "CursorMovedDown" },
      { type: "PageAdvanced" },
      { type: "PageRetreated" },
    ];

    const nonLoadedStates: ReaderState[] = [
      { kind: "awaiting", query: "", parseError: null, suggestions: [], selectedIndex: -1, phase: "book", chapters: [], bookChosen: null },
      { kind: "loading", ref: johnRef, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME },
      { kind: "network-error", ref: johnRef, reason: networkError, translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME },
    ];

    for (const action of newActions) {
      for (const state of nonLoadedStates) {
        it(`${action.type} is a no-op when state.kind === "${state.kind}"`, () => {
          expect(dispatch(state, action)).toBe(state);
        });
      }
    }
  });

  describe("CursorMovedDown", () => {
    it("increments cursorIndex within page", () => {
      const p = makePassage(10);
      const state = makeLoaded(p, 0, 0);
      const next = dispatch(state, { type: "CursorMovedDown" });
      expect(next).toEqual(makeLoaded(p, 1, 0));
    });

    it("advances page and resets cursor at page boundary", () => {
      const p = makePassage(VERSES_PER_PAGE * 2);
      const state = makeLoaded(p, VERSES_PER_PAGE - 1, 0);
      const next = dispatch(state, { type: "CursorMovedDown" });
      expect(next).toEqual(makeLoaded(p, VERSES_PER_PAGE, VERSES_PER_PAGE));
    });

    it("clamps at last verse of last page", () => {
      const total = VERSES_PER_PAGE + 2;
      const p = makePassage(total);
      const state = makeLoaded(p, total - 1, VERSES_PER_PAGE);
      const next = dispatch(state, { type: "CursorMovedDown" });
      expect(next).toBe(state);
    });
  });

  describe("CursorMovedUp", () => {
    it("decrements cursorIndex within page", () => {
      const p = makePassage(10);
      const state = makeLoaded(p, 3, 0);
      const next = dispatch(state, { type: "CursorMovedUp" });
      expect(next).toEqual(makeLoaded(p, 2, 0));
    });

    it("retreats page and sets cursor to last verse of retreated page", () => {
      const p = makePassage(VERSES_PER_PAGE * 2);
      const state = makeLoaded(p, VERSES_PER_PAGE, VERSES_PER_PAGE);
      const next = dispatch(state, { type: "CursorMovedUp" });
      expect(next).toEqual(makeLoaded(p, VERSES_PER_PAGE - 1, 0));
    });

    it("clamps at first verse of first page", () => {
      const p = makePassage(10);
      const state = makeLoaded(p, 0, 0);
      const next = dispatch(state, { type: "CursorMovedUp" });
      expect(next).toBe(state);
    });
  });

  describe("PageAdvanced", () => {
    it("advances to next page and sets cursorIndex to pageStartIndex", () => {
      const p = makePassage(VERSES_PER_PAGE * 2);
      const state = makeLoaded(p, 3, 0);
      const next = dispatch(state, { type: "PageAdvanced" });
      expect(next).toEqual(makeLoaded(p, VERSES_PER_PAGE, VERSES_PER_PAGE));
    });

    it("clamps at last page", () => {
      const total = VERSES_PER_PAGE + 2;
      const p = makePassage(total);
      const state = makeLoaded(p, total - 1, VERSES_PER_PAGE);
      const next = dispatch(state, { type: "PageAdvanced" });
      expect(next).toBe(state);
    });
  });

  describe("PageRetreated", () => {
    it("retreats to previous page and sets cursorIndex to new pageStartIndex", () => {
      const p = makePassage(VERSES_PER_PAGE * 2);
      const state = makeLoaded(p, VERSES_PER_PAGE + 2, VERSES_PER_PAGE);
      const next = dispatch(state, { type: "PageRetreated" });
      expect(next).toEqual(makeLoaded(p, 0, 0));
    });

    it("clamps at first page", () => {
      const p = makePassage(10);
      const state = makeLoaded(p, 2, 0);
      const next = dispatch(state, { type: "PageRetreated" });
      expect(next).toBe(state);
    });
  });

  const mockSuggestions: BookSuggestion[] = [
    { alias: "john", canonical: "JHN", displayName: "John" },
    { alias: "1john", canonical: "1JN", displayName: "1 John" },
    { alias: "2john", canonical: "2JN", displayName: "2 John" },
    { alias: "3john", canonical: "3JN", displayName: "3 John" },
  ];

  function makeAwaiting(overrides: Partial<{
    query: string;
    parseError: null | { _tag: string };
    suggestions: BookSuggestion[];
    selectedIndex: number;
    phase: "book" | "chapter";
    chapters: number[];
    bookChosen: BookSuggestion | null;
  }> = {}): ReaderState {
    return {
      kind: "awaiting",
      query: "",
      parseError: null,
      suggestions: [],
      selectedIndex: -1,
      phase: "book",
      chapters: [],
      bookChosen: null,
      ...overrides,
    } as ReaderState;
  }

  describe("SuggestionMovedDown", () => {
    it("increments selectedIndex from -1 to 0", () => {
      const state = makeAwaiting({ suggestions: mockSuggestions, selectedIndex: -1 });
      const next = dispatch(state, { type: "SuggestionMovedDown" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(0);
    });

    // The list is the four books and three commands: Red letter, Show
    // keybindings and Quit (palette-items.ts).
    it("clamps at the last row of the list", () => {
      const state = makeAwaiting({ suggestions: mockSuggestions, selectedIndex: 6 });
      const next = dispatch(state, { type: "SuggestionMovedDown" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(6);
    });

    it("is a no-op when the list is empty", () => {
      const state = makeAwaiting({ query: "zzzz", suggestions: [], selectedIndex: -1 });
      const next = dispatch(state, { type: "SuggestionMovedDown" });
      expect(next).toBe(state);
    });
  });

  describe("SuggestionMovedUp", () => {
    it("decrements selectedIndex from 2 to 1", () => {
      const state = makeAwaiting({ suggestions: mockSuggestions, selectedIndex: 2 });
      const next = dispatch(state, { type: "SuggestionMovedUp" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(1);
    });

    it("clamps at 0 (does not return to -1)", () => {
      const state = makeAwaiting({ suggestions: mockSuggestions, selectedIndex: 0 });
      const next = dispatch(state, { type: "SuggestionMovedUp" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(0);
    });

    it("is a no-op when the list is empty", () => {
      const state = makeAwaiting({ query: "zzzz", suggestions: [], selectedIndex: -1 });
      const next = dispatch(state, { type: "SuggestionMovedUp" });
      expect(next).toBe(state);
    });
  });

  describe("SuggestionAccepted (book phase)", () => {
    it("transitions to chapter phase with bookChosen, chapters, selectedIndex 0", () => {
      const state = makeAwaiting({ suggestions: mockSuggestions, selectedIndex: 0, phase: "book" });
      const next = dispatch(state, { type: "SuggestionAccepted" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.phase).toBe("chapter");
      expect(next.bookChosen?.canonical).toBe("JHN");
      expect(next.chapters).toEqual(Array.from({ length: chaptersForBook("JHN") }, (_, i) => i + 1));
      expect(next.selectedIndex).toBe(0);
      expect(next.suggestions).toEqual([]);
      expect(next.query).toBe("John ");
    });

    it("is a no-op when selectedIndex is -1", () => {
      const state = makeAwaiting({ suggestions: mockSuggestions, selectedIndex: -1, phase: "book" });
      const next = dispatch(state, { type: "SuggestionAccepted" });
      expect(next).toBe(state);
    });
  });

  describe("SuggestionAccepted (chapter phase)", () => {
    it("transitions to loading/pick-verse with correct ref", () => {
      const chapters = Array.from({ length: 21 }, (_, i) => i + 1);
      const state = makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters,
        selectedIndex: 2,
      });
      const next = dispatch(state, { type: "SuggestionAccepted" });
      expect(next.kind).toBe("loading");
      if (next.kind !== "loading") return;
      expect(next.ref.chapter).toBe(3);
      expect(next.intent).toBe("pick-verse");
    });

    it("is a no-op when bookChosen is null", () => {
      const state = makeAwaiting({ phase: "chapter", bookChosen: null, chapters: [1, 2, 3], selectedIndex: 0 });
      const next = dispatch(state, { type: "SuggestionAccepted" });
      expect(next).toBe(state);
    });
  });

  describe("QueryTyped (chapter phase override)", () => {
    it("resets to book phase when the new query no longer starts with the chosen book name", () => {
      const state = makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: [1, 2, 3],
        selectedIndex: 1,
      });
      const next = dispatch(state, { type: "QueryTyped", query: "j" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.phase).toBe("book");
      expect(next.bookChosen).toBeNull();
      expect(next.chapters).toEqual([]);
      expect(next.suggestions.length).toBeGreaterThan(0);
    });

    it("preserves chapter phase when the new query still has the chosen book prefix", () => {
      // Why: OpenTUI's controlled <input> synthesizes onInput when value changes
      // programmatically (e.g. after SuggestionAccepted rewrites query to "John ").
      // Without this preservation the user would be kicked out of chapter mode
      // immediately on every book pick.
      const state = makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: [1, 2, 3, 4, 5],
        selectedIndex: 0,
        query: "John ",
      });
      const next = dispatch(state, { type: "QueryTyped", query: "John " });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.phase).toBe("chapter");
      expect(next.bookChosen).not.toBeNull();
      expect(next.chapters).toEqual([1, 2, 3, 4, 5]);
      expect(next.selectedIndex).toBe(0);
    });

    it("preserves chapter phase case-insensitively", () => {
      const state = makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: [1, 2, 3],
        selectedIndex: 0,
        query: "JOHN ",
      });
      const next = dispatch(state, { type: "QueryTyped", query: "JOHN 3" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.phase).toBe("chapter");
    });

    it("preserves chapter phase when the trailing space is deleted (query equals book name exactly)", () => {
      // Bug: backspacing the trailing space after picking "John" used to drop
      // the user out of chapter phase, hiding the chapter grid. Deleting the
      // space alone is not a signal that the user wants to re-search books.
      const state = makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: Array.from({ length: 21 }, (_, i) => i + 1),
        selectedIndex: 0,
        query: "John ",
      });
      const next = dispatch(state, { type: "QueryTyped", query: "John" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.phase).toBe("chapter");
      expect(next.bookChosen).not.toBeNull();
      expect(next.chapters.length).toBe(21);
    });

    it("highlights the chapter when digits follow the book name without a space", () => {
      // Bug follow-up: after deleting the trailing space, typing a digit
      // produces "John1" (no space). The chapter grid should still highlight
      // chapter 1, matching the "John 1" behavior.
      const state = makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: Array.from({ length: 21 }, (_, i) => i + 1),
        selectedIndex: 0,
        query: "John",
      });
      const next = dispatch(state, { type: "QueryTyped", query: "John1" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.phase).toBe("chapter");
      expect(next.selectedIndex).toBe(0);
    });

    it("highlights chapter 10 for 'John10' (multi-digit, no space)", () => {
      const state = makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: Array.from({ length: 21 }, (_, i) => i + 1),
        selectedIndex: 0,
        query: "John",
      });
      const next = dispatch(state, { type: "QueryTyped", query: "John10" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.phase).toBe("chapter");
      expect(next.selectedIndex).toBe(9);
    });
  });

  describe("PassageFetched (intent branches)", () => {
    it("opens versePicker when intent is pick-verse", () => {
      const passage = makePassage(21);
      const state: ReaderState = { kind: "loading", ref: johnRef, intent: "pick-verse", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "PassageFetched", passage });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.versePicker).toEqual({ selectedIndex: 0 });
    });

    it("sets versePicker null when intent is view", () => {
      const passage = makePassage(21);
      const state: ReaderState = { kind: "loading", ref: johnRef, intent: "view", translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "PassageFetched", passage });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.versePicker).toBeNull();
    });
  });

  describe("VersePickerMovedDown", () => {
    it("increments selectedIndex by 10 (SCENARIO-09, normal)", () => {
      const passage = makePassage(21);
      const state = { ...makeLoaded(passage, 0, 0), versePicker: { selectedIndex: 5 } } as ReaderState;
      const next = dispatch(state, { type: "VersePickerMovedDown" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.versePicker?.selectedIndex).toBe(15);
    });

    it("clamps at passage.verses.length - 1 (SCENARIO-09, clamped)", () => {
      const passage = makePassage(21);
      const state = { ...makeLoaded(passage, 0, 0), versePicker: { selectedIndex: 15 } } as ReaderState;
      const next = dispatch(state, { type: "VersePickerMovedDown" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.versePicker?.selectedIndex).toBe(20);
    });

    it("is a no-op when versePicker is null", () => {
      const state = makeLoaded(makePassage(10), 0, 0);
      const next = dispatch(state, { type: "VersePickerMovedDown" });
      expect(next).toBe(state);
    });
  });

  describe("VersePickerMovedUp", () => {
    it("decrements selectedIndex by 10, clamped to 0 (SCENARIO-10)", () => {
      const passage = makePassage(21);
      const state = { ...makeLoaded(passage, 0, 0), versePicker: { selectedIndex: 3 } } as ReaderState;
      const next = dispatch(state, { type: "VersePickerMovedUp" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.versePicker?.selectedIndex).toBe(0);
    });

    it("is a no-op when versePicker is null", () => {
      const state = makeLoaded(makePassage(10), 0, 0);
      const next = dispatch(state, { type: "VersePickerMovedUp" });
      expect(next).toBe(state);
    });
  });

  describe("VersePickerMovedRight", () => {
    it("increments by 1, clamped to verses.length - 1 (SCENARIO-11)", () => {
      const passage = makePassage(5);
      const state = { ...makeLoaded(passage, 0, 0), versePicker: { selectedIndex: 4 } } as ReaderState;
      const next = dispatch(state, { type: "VersePickerMovedRight" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.versePicker?.selectedIndex).toBe(4);
    });

    it("is a no-op when versePicker is null", () => {
      const state = makeLoaded(makePassage(5), 0, 0);
      const next = dispatch(state, { type: "VersePickerMovedRight" });
      expect(next).toBe(state);
    });
  });

  describe("VersePickerMovedLeft", () => {
    it("decrements by 1, clamped to 0 (SCENARIO-12)", () => {
      const passage = makePassage(5);
      const state = { ...makeLoaded(passage, 0, 0), versePicker: { selectedIndex: 0 } } as ReaderState;
      const next = dispatch(state, { type: "VersePickerMovedLeft" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.versePicker?.selectedIndex).toBe(0);
    });

    it("is a no-op when versePicker is null", () => {
      const state = makeLoaded(makePassage(5), 0, 0);
      const next = dispatch(state, { type: "VersePickerMovedLeft" });
      expect(next).toBe(state);
    });
  });

  describe("VersePickerAccepted", () => {
    it("lands cursor at selectedIndex and closes overlay (SCENARIO-13)", () => {
      const passage = makePassage(21);
      const state = { ...makeLoaded(passage, 0, 0), versePicker: { selectedIndex: 15 } } as ReaderState;
      const next = dispatch(state, { type: "VersePickerAccepted" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.versePicker).toBeNull();
      expect(next.cursorIndex).toBe(15);
      expect(next.pageStartIndex).toBe(Math.floor(15 / VERSES_PER_PAGE) * VERSES_PER_PAGE);
    });

    it("is a no-op when versePicker is null", () => {
      const state = makeLoaded(makePassage(21), 0, 0);
      const next = dispatch(state, { type: "VersePickerAccepted" });
      expect(next).toBe(state);
    });
  });

  describe("VersePickerCancelled", () => {
    it("closes overlay, leaves cursorIndex at 0 (SCENARIO-14)", () => {
      const passage = makePassage(21);
      const state = { ...makeLoaded(passage, 0, 0), versePicker: { selectedIndex: 10 } } as ReaderState;
      const next = dispatch(state, { type: "VersePickerCancelled" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.versePicker).toBeNull();
      expect(next.cursorIndex).toBe(0);
    });

    it("is a no-op when versePicker is null", () => {
      const state = makeLoaded(makePassage(21), 0, 0);
      const next = dispatch(state, { type: "VersePickerCancelled" });
      expect(next).toBe(state);
    });
  });

  describe("PickerBackedOut", () => {
    it("returns from chapter to book phase, restores suggestBooks (SCENARIO-15)", () => {
      const state = makeAwaiting({
        phase: "chapter",
        query: "john ",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: [1, 2, 3],
        selectedIndex: 1,
      });
      const next = dispatch(state, { type: "PickerBackedOut" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.phase).toBe("book");
      expect(next.bookChosen).toBeNull();
      expect(next.chapters).toEqual([]);
      expect(next.selectedIndex).toBe(-1);
      expect(next.suggestions.length).toBeGreaterThan(0);
    });

    it("is a no-op when phase is book (SCENARIO-16)", () => {
      const state = makeAwaiting({ phase: "book" });
      const next = dispatch(state, { type: "PickerBackedOut" });
      expect(next).toBe(state);
    });
  });

  describe("QueryTyped (chapter phase digit suffix)", () => {
    function chapterState(query: string, selectedIndex = 0): ReaderState {
      return makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: Array.from({ length: 21 }, (_, i) => i + 1),
        selectedIndex,
        query: "John ",
      });
    }

    it("sets selectedIndex from a single trailing digit", () => {
      const next = dispatch(chapterState("John "), { type: "QueryTyped", query: "John 3" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.phase).toBe("chapter");
      expect(next.selectedIndex).toBe(2);
    });

    it("sets selectedIndex from a two-digit suffix (multi-digit support)", () => {
      const next = dispatch(chapterState("John "), { type: "QueryTyped", query: "John 21" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(20);
    });

    it("keeps the previous selectedIndex when the digit is out of range", () => {
      const next = dispatch(chapterState("John ", 4), { type: "QueryTyped", query: "John 99" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(4);
    });

    it("ignores the digit when n is 0 (chapters are 1-indexed)", () => {
      const next = dispatch(chapterState("John ", 7), { type: "QueryTyped", query: "John 0" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(7);
    });
  });

  describe("QuerySubmitted (chapter phase)", () => {
    function chapterState(query: string, selectedIndex = 2): ReaderState {
      return makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: Array.from({ length: 21 }, (_, i) => i + 1),
        selectedIndex,
        query,
      });
    }

    it("picks the highlighted chapter with pick-verse intent when query has no colon", () => {
      const next = dispatch(chapterState("John 3", 2), { type: "QuerySubmitted" });
      expect(next.kind).toBe("loading");
      if (next.kind !== "loading") return;
      expect(next.ref.chapter).toBe(3);
      expect(next.intent).toBe("pick-verse");
    });

    it("uses parseReference (view intent) when the query contains a colon", () => {
      const next = dispatch(chapterState("John 3:16", 2), { type: "QuerySubmitted" });
      expect(next.kind).toBe("loading");
      if (next.kind !== "loading") return;
      expect(next.ref.chapter).toBe(3);
      expect(next.ref.verses).toEqual({ start: 16, end: 16 });
      expect(next.intent).toBe("view");
    });

    it("is a no-op when selectedIndex is -1 and no colon present", () => {
      const state = chapterState("John ", -1);
      const next = dispatch(state, { type: "QuerySubmitted" });
      expect(next).toBe(state);
    });
  });

  describe("QuerySubmitted (book phase fallback to suggestion)", () => {
    it("regression: typing 'john' then Enter enters chapter phase for John", () => {
      let state: ReaderState = initialReaderState;
      state = dispatch(state, { type: "QueryTyped", query: "john" });
      if (state.kind !== "awaiting") throw new Error("expected awaiting");
      expect(state.selectedIndex).toBe(0);
      expect(state.suggestions[0]?.displayName).toBe("John");

      const next = dispatch(state, { type: "QuerySubmitted" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting after enter");
      expect(next.phase).toBe("chapter");
      expect(next.bookChosen?.canonical).toBe("JHN");
      expect(next.query).toBe("John ");
      expect(next.selectedIndex).toBe(0);
    });

    it("case-insensitively: typing 'JOHN' then Enter picks John", () => {
      let state: ReaderState = initialReaderState;
      state = dispatch(state, { type: "QueryTyped", query: "JOHN" });
      const next = dispatch(state, { type: "QuerySubmitted" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.phase).toBe("chapter");
      expect(next.bookChosen?.canonical).toBe("JHN");
    });

    it("falls through to parseError when neither parse succeeds nor a suggestion is available", () => {
      const state: ReaderState = makeAwaiting({ query: "zzz", suggestions: [], selectedIndex: -1 });
      const next = dispatch(state, { type: "QuerySubmitted" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.parseError).not.toBeNull();
    });
  });

  describe("ChapterGridMovedDown", () => {
    function chapterState(selectedIndex: number, total = 21): ReaderState {
      return makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: Array.from({ length: total }, (_, i) => i + 1),
        selectedIndex,
        query: "John ",
      });
    }

    it("adds 10 (one row) to selectedIndex", () => {
      const next = dispatch(chapterState(2), { type: "ChapterGridMovedDown" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(12);
    });

    it("clamps at chapters.length - 1", () => {
      const next = dispatch(chapterState(18, 21), { type: "ChapterGridMovedDown" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(20);
    });

    it("is a no-op when not in chapter phase", () => {
      const state = makeAwaiting({ phase: "book" });
      const next = dispatch(state, { type: "ChapterGridMovedDown" });
      expect(next).toBe(state);
    });

    it("is a no-op when chapters is empty", () => {
      const state = makeAwaiting({ phase: "chapter", chapters: [], selectedIndex: 0 });
      const next = dispatch(state, { type: "ChapterGridMovedDown" });
      expect(next).toBe(state);
    });
  });

  describe("ChapterGridMovedUp", () => {
    function chapterState(selectedIndex: number): ReaderState {
      return makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: Array.from({ length: 21 }, (_, i) => i + 1),
        selectedIndex,
        query: "John ",
      });
    }

    it("subtracts 10 (one row) from selectedIndex", () => {
      const next = dispatch(chapterState(15), { type: "ChapterGridMovedUp" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(5);
    });

    it("clamps at 0", () => {
      const next = dispatch(chapterState(5), { type: "ChapterGridMovedUp" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(0);
    });
  });

  describe("ChapterGridMovedRight", () => {
    function chapterState(selectedIndex: number): ReaderState {
      return makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: Array.from({ length: 21 }, (_, i) => i + 1),
        selectedIndex,
        query: "John ",
      });
    }

    it("adds 1 to selectedIndex", () => {
      const next = dispatch(chapterState(0), { type: "ChapterGridMovedRight" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(1);
    });

    it("clamps at chapters.length - 1", () => {
      const next = dispatch(chapterState(20), { type: "ChapterGridMovedRight" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(20);
    });
  });

  describe("ChapterGridMovedLeft", () => {
    function chapterState(selectedIndex: number): ReaderState {
      return makeAwaiting({
        phase: "chapter",
        bookChosen: { alias: "john", canonical: "JHN", displayName: "John" },
        chapters: Array.from({ length: 21 }, (_, i) => i + 1),
        selectedIndex,
        query: "John ",
      });
    }

    it("subtracts 1 from selectedIndex", () => {
      const next = dispatch(chapterState(3), { type: "ChapterGridMovedLeft" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(2);
    });

    it("clamps at 0", () => {
      const next = dispatch(chapterState(0), { type: "ChapterGridMovedLeft" });
      if (next.kind !== "awaiting") throw new Error("expected awaiting");
      expect(next.selectedIndex).toBe(0);
    });
  });

  const fakeTranslations: Translation[] = [
    { id: makeTranslationId("KJV"), name: "King James Version", language: "en", languageEnglishName: "English", textDirection: "ltr" },
    { id: makeTranslationId("LSG"), name: "Louis Segond", language: "fr", languageEnglishName: "French", textDirection: "ltr" },
    { id: makeTranslationId("BSB"), name: "Berean Standard Bible", language: "en", languageEnglishName: "English", textDirection: "ltr" },
  ];

  function makeLoadedWithPicker(): ReaderState {
    return {
      kind: "loaded",
      passage: mockPassage,
      ref: johnRef,
      cursorIndex: 0,
      pageStartIndex: 0,
      versePicker: null,
      translationPicker: { status: "loading", query: "", items: [], visibleItems: [], selectedIndex: 0, favorites: [] },
      translationId: BSB_TRANSLATION_ID,
      translationName: BSB_TRANSLATION_NAME,
    };
  }

  function makeLoadedReady(items = fakeTranslations): ReaderState {
    return {
      kind: "loaded",
      passage: mockPassage,
      ref: johnRef,
      cursorIndex: 0,
      pageStartIndex: 0,
      versePicker: null,
      translationPicker: { status: "ready", query: "", items, visibleItems: items.slice(0, 50), selectedIndex: 0, favorites: [] },
      translationId: BSB_TRANSLATION_ID,
      translationName: BSB_TRANSLATION_NAME,
    };
  }

  describe("TranslationPickerOpened", () => {
    it("sets translationPicker to loading state when loaded + no picker", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const next = dispatch(state, { type: "TranslationPickerOpened" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.translationPicker).toEqual({ status: "loading", query: "", items: [], visibleItems: [], selectedIndex: 0, favorites: [] });
    });

    it("is a no-op in awaiting", () => {
      const next = dispatch(initialReaderState, { type: "TranslationPickerOpened" });
      expect(next).toBe(initialReaderState);
    });

    it("is a no-op in loading", () => {
      const state: ReaderState = makeLoading();
      const next = dispatch(state, { type: "TranslationPickerOpened" });
      expect(next).toBe(state);
    });

    it("is a no-op in network-error", () => {
      const state: ReaderState = { kind: "network-error", ref: johnRef, reason: networkError, translationId: BSB_TRANSLATION_ID, translationName: BSB_TRANSLATION_NAME };
      const next = dispatch(state, { type: "TranslationPickerOpened" });
      expect(next).toBe(state);
    });
  });

  describe("TranslationsFetched", () => {
    it("sets status to ready with sorted items and selectedIndex 0", () => {
      const state = makeLoadedWithPicker();
      const next = dispatch(state, { type: "TranslationsFetched", translations: fakeTranslations, favorites: [] });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.translationPicker?.status).toBe("ready");
      expect(next.translationPicker?.selectedIndex).toBe(0);
    });

    it("caps visibleItems at 50", () => {
      const many: Translation[] = Array.from({ length: 100 }, (_, i) => ({
        id: makeTranslationId(`T${i}`),
        name: `Translation ${i}`,
        language: "en",
        languageEnglishName: "English",
        textDirection: "ltr" as const,
      }));
      const state = makeLoadedWithPicker();
      const next = dispatch(state, { type: "TranslationsFetched", translations: many, favorites: [] });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.translationPicker?.visibleItems.length).toBeLessThanOrEqual(50);
    });

    it("is a no-op when picker is null", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const next = dispatch(state, { type: "TranslationsFetched", translations: fakeTranslations, favorites: [] });
      expect(next).toBe(state);
    });
  });

  describe("TranslationFetchFailed", () => {
    it("sets status to error when picker is loading", () => {
      const state = makeLoadedWithPicker();
      const next = dispatch(state, { type: "TranslationFetchFailed" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.translationPicker?.status).toBe("error");
    });

    it("is a no-op when picker is null", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const next = dispatch(state, { type: "TranslationFetchFailed" });
      expect(next).toBe(state);
    });
  });

  describe("TranslationPickerQueryTyped", () => {
    it("updates query and recomputes visibleItems, resets selectedIndex to 0", () => {
      const state = makeLoadedReady();
      const next = dispatch(state, { type: "TranslationPickerQueryTyped", query: "king" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.translationPicker?.query).toBe("king");
      expect(next.translationPicker?.selectedIndex).toBe(0);
      const names = next.translationPicker?.visibleItems.map((t) => t.name) ?? [];
      expect(names).toContain("King James Version");
    });

    it("empty query returns first 50 items", () => {
      const state = makeLoadedReady();
      const next = dispatch(state, { type: "TranslationPickerQueryTyped", query: "" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.translationPicker?.visibleItems.length).toBe(fakeTranslations.length);
    });

    it("is a no-op when picker is null", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const next = dispatch(state, { type: "TranslationPickerQueryTyped", query: "test" });
      expect(next).toBe(state);
    });
  });

  describe("TranslationPickerMovedUp", () => {
    it("decrements selectedIndex, clamped to 0", () => {
      const state = makeLoadedReady();
      if (state.kind !== "loaded" || !state.translationPicker) throw new Error();
      const withIdx = { ...state, translationPicker: { ...state.translationPicker, selectedIndex: 2 } } as ReaderState;
      const next = dispatch(withIdx, { type: "TranslationPickerMovedUp" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.translationPicker?.selectedIndex).toBe(1);
    });

    it("clamps at 0", () => {
      const next = dispatch(makeLoadedReady(), { type: "TranslationPickerMovedUp" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.translationPicker?.selectedIndex).toBe(0);
    });

    it("is a no-op when picker is null", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const next = dispatch(state, { type: "TranslationPickerMovedUp" });
      expect(next).toBe(state);
    });

    it("is a no-op when picker is not ready", () => {
      const state = makeLoadedWithPicker();
      const next = dispatch(state, { type: "TranslationPickerMovedUp" });
      expect(next).toBe(state);
    });
  });

  describe("TranslationPickerMovedDown", () => {
    it("increments selectedIndex", () => {
      const next = dispatch(makeLoadedReady(), { type: "TranslationPickerMovedDown" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.translationPicker?.selectedIndex).toBe(1);
    });

    it("clamps at visibleItems.length - 1", () => {
      const state = makeLoadedReady();
      if (state.kind !== "loaded" || !state.translationPicker) throw new Error();
      const lastIdx = state.translationPicker.visibleItems.length - 1;
      const withMax = { ...state, translationPicker: { ...state.translationPicker, selectedIndex: lastIdx } } as ReaderState;
      const next = dispatch(withMax, { type: "TranslationPickerMovedDown" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.translationPicker?.selectedIndex).toBe(lastIdx);
    });

    it("is a no-op when picker is null", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const next = dispatch(state, { type: "TranslationPickerMovedDown" });
      expect(next).toBe(state);
    });

    it("is a no-op when picker is not ready", () => {
      const state = makeLoadedWithPicker();
      const next = dispatch(state, { type: "TranslationPickerMovedDown" });
      expect(next).toBe(state);
    });
  });

  describe("TranslationPickerAccepted", () => {
    it("transitions to loading with chosen translation's id and name", () => {
      const state = makeLoadedReady();
      const next = dispatch(state, { type: "TranslationPickerAccepted" });
      expect(next.kind).toBe("loading");
      if (next.kind !== "loading") return;
      const first = fakeTranslations[0]!;
      expect(String(next.translationId)).toBe(String(first.id));
      expect(next.translationName).toBe(first.name);
    });

    it("is a no-op when picker is null", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const next = dispatch(state, { type: "TranslationPickerAccepted" });
      expect(next).toBe(state);
    });

    it("is a no-op when status is not ready", () => {
      const state = makeLoadedWithPicker();
      const next = dispatch(state, { type: "TranslationPickerAccepted" });
      expect(next).toBe(state);
    });

    it("is a no-op when visibleItems is empty", () => {
      const state = makeLoadedReady([]);
      const next = dispatch(state, { type: "TranslationPickerAccepted" });
      expect(next).toBe(state);
    });
  });

  // Favorite translations (roadmap v1, docs/ui-sketches.md): favorites come
  // first in the picker; Tab toggles the highlighted one; the picker stays open.
  describe("favorite translations", () => {
    const KJV = makeTranslationId("KJV");
    const LSG = makeTranslationId("LSG");
    const BSB = makeTranslationId("BSB");
    const ids = (s: ReaderState) =>
      s.kind === "loaded" && s.translationPicker ? s.translationPicker.visibleItems.map((t) => String(t.id)) : [];
    const picker = (s: ReaderState) => {
      if (s.kind !== "loaded" || s.translationPicker === null) throw new Error("expected an open picker");
      return s.translationPicker;
    };
    const fetchedWith = (favorites: typeof KJV[]) =>
      dispatch(makeLoadedWithPicker(), { type: "TranslationsFetched", translations: fakeTranslations, favorites });

    it("TranslationsFetched lists the saved favorites first, the rest in their order", () => {
      const next = fetchedWith([BSB]);
      expect(ids(next)).toEqual(["BSB", "KJV", "LSG"]);
      expect(picker(next).favorites).toEqual([BSB]);
      expect(picker(next).selectedIndex).toBe(0);
    });

    it("with no favorites the translation being read comes first, the rest in their order", () => {
      expect(ids(fetchedWith([]))).toEqual(["BSB", "KJV", "LSG"]);
    });

    it("a saved favorite that the source no longer lists is kept but not shown", () => {
      const gone = makeTranslationId("GONE");
      const next = fetchedWith([gone, LSG]);
      expect(ids(next)).toEqual(["LSG", "BSB", "KJV"]);
      expect(picker(next).favorites).toEqual([gone, LSG]);
    });

    it("TranslationFavoriteToggled marks the highlighted translation, moves it up and keeps it highlighted", () => {
      const onKjv = dispatch(fetchedWith([]), { type: "TranslationPickerMovedDown" });
      const onLsg = dispatch(onKjv, { type: "TranslationPickerMovedDown" });
      const next = dispatch(onLsg, { type: "TranslationFavoriteToggled" });
      expect(picker(next).favorites).toEqual([LSG]);
      expect(ids(next)).toEqual(["LSG", "BSB", "KJV"]);
      expect(picker(next).selectedIndex).toBe(0);
      expect(picker(next).status).toBe("ready");
    });

    it("toggling a favorite again removes it and keeps it highlighted", () => {
      const next = dispatch(fetchedWith([BSB]), { type: "TranslationFavoriteToggled" });
      expect(picker(next).favorites).toEqual([]);
      // BSB is the translation being read: it stays first without its star.
      expect(ids(next)).toEqual(["BSB", "KJV", "LSG"]);
      expect(picker(next).selectedIndex).toBe(0);
    });

    it("a new favorite goes after the existing ones in the saved list", () => {
      const next = dispatch(fetchedWith([BSB]), { type: "TranslationPickerMovedDown" });
      expect(picker(dispatch(next, { type: "TranslationFavoriteToggled" })).favorites).toEqual([BSB, KJV]);
    });

    it("filtering keeps favorites first among the matches", () => {
      const next = dispatch(fetchedWith([BSB]), { type: "TranslationPickerQueryTyped", query: "english" });
      expect(ids(next)).toEqual(["BSB", "KJV"]);
    });

    it("toggling while filtered keeps the filter", () => {
      const filtered = dispatch(fetchedWith([]), { type: "TranslationPickerQueryTyped", query: "english" });
      const next = dispatch(dispatch(filtered, { type: "TranslationPickerMovedDown" }), { type: "TranslationFavoriteToggled" });
      expect(picker(next).query).toBe("english");
      expect(ids(next)).toEqual(["KJV", "BSB"]);
      expect(picker(next).selectedIndex).toBe(0);
    });

    it("is a no-op when the picker is not ready, has no match, or is closed", () => {
      const loadingPicker = makeLoadedWithPicker();
      expect(dispatch(loadingPicker, { type: "TranslationFavoriteToggled" })).toBe(loadingPicker);
      const noMatch = dispatch(fetchedWith([]), { type: "TranslationPickerQueryTyped", query: "zzz" });
      expect(dispatch(noMatch, { type: "TranslationFavoriteToggled" })).toBe(noMatch);
      const closed = makeLoaded(mockPassage, 0, 0);
      expect(dispatch(closed, { type: "TranslationFavoriteToggled" })).toBe(closed);
    });

    it("favorites count toward the 50-row cap but always come first", () => {
      const many: Translation[] = Array.from({ length: 80 }, (_, i) => ({
        id: makeTranslationId(`T${i}`),
        name: `Translation ${i}`,
        language: "en",
        languageEnglishName: "English",
        textDirection: "ltr" as const,
      }));
      const next = dispatch(makeLoadedWithPicker(), {
        type: "TranslationsFetched",
        translations: many,
        favorites: [makeTranslationId("T79")],
      });
      expect(ids(next).length).toBe(50);
      expect(ids(next)[0]).toBe("T79");
    });
  });

  describe("TranslationPickerDismissed", () => {
    it("sets translationPicker to null", () => {
      const state = makeLoadedWithPicker();
      const next = dispatch(state, { type: "TranslationPickerDismissed" });
      if (next.kind !== "loaded") throw new Error("expected loaded");
      expect(next.translationPicker).toBeNull();
    });

    it("is a no-op when picker is already null", () => {
      const state = makeLoaded(mockPassage, 0, 0);
      const next = dispatch(state, { type: "TranslationPickerDismissed" });
      expect(next).toBe(state);
    });

    it("is a no-op in awaiting", () => {
      const next = dispatch(initialReaderState, { type: "TranslationPickerDismissed" });
      expect(next).toBe(initialReaderState);
    });
  });
});
