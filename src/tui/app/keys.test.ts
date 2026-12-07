// The key map is the former useKeyboard switch (tui-driver.tsx); these tests
// pin that every key still sends the same reader action in each state.

import { describe, it, expect } from "bun:test";
import { messageForKey } from "@/tui/app/keys";
import { AppMessage } from "@/tui/app/messages";
import { initialReaderState, type ReaderAction, type ReaderState } from "@/tui/reader/reader-reducer";
import type { Reference } from "@/domain/reference";
import type { Passage } from "@/domain/passage";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";

const johnRef: Reference = {
  book: "JHN" as import("@/domain/book-id").BookId,
  chapter: 3,
  verses: { start: 16, end: 16 },
};
const passage: Passage = { reference: johnRef, verses: [{ number: 16, text: "For God so loved" }] };

const awaitingBook: ReaderState = initialReaderState;
const awaitingChapter: ReaderState = {
  ...(initialReaderState as Extract<ReaderState, { kind: "awaiting" }>),
  phase: "chapter",
};
const loaded: ReaderState = {
  kind: "loaded",
  passage,
  ref: johnRef,
  cursorIndex: 0,
  pageStartIndex: 0,
  versePicker: null,
  translationPicker: null,
  translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible",
};
const picking: ReaderState = { ...loaded, versePicker: { selectedIndex: 0 } } as ReaderState;
const loading: ReaderState = { kind: "loading", ref: johnRef, intent: "view", translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };

// The keys only send payload-free actions, so `{ type }` is the whole action.
const action = (type: ReaderAction["type"]): AppMessage =>
  AppMessage.DispatchedReaderAction({ action: { type } as ReaderAction });

describe("messageForKey", () => {
  describe("welcome: the keys type the reference", () => {
    const typedJohn: ReaderState = { ...(initialReaderState as Extract<ReaderState, { kind: "awaiting" }>), query: "john" };
    const queryTyped = (query: string) => AppMessage.DispatchedReaderAction({ action: { type: "QueryTyped", query } });

    it("a printable key adds its character to the reference", () => {
      expect(messageForKey("welcome", awaitingBook, "j", { sequence: "j" })).toEqual(queryTyped("j"));
      expect(messageForKey("welcome", typedJohn, "space", { sequence: " " })).toEqual(queryTyped("john "));
      expect(messageForKey("welcome", typedJohn, "3", { sequence: "3" })).toEqual(queryTyped("john3"));
      expect(messageForKey("welcome", typedJohn, ":", { sequence: ":" })).toEqual(queryTyped("john:"));
    });

    it("Backspace removes the last character; on an empty prompt it leaves it empty", () => {
      expect(messageForKey("welcome", typedJohn, "backspace", { sequence: "\u007f" })).toEqual(queryTyped("joh"));
      expect(messageForKey("welcome", awaitingBook, "backspace", { sequence: "\u007f" })).toEqual(queryTyped(""));
    });

    it("Enter opens what was typed; on an empty prompt it does nothing", () => {
      expect(messageForKey("welcome", typedJohn, "return", { sequence: "\r" })).toEqual(action("QuerySubmitted"));
      expect(messageForKey("welcome", awaitingBook, "return", { sequence: "\r" })).toBeUndefined();
    });

    it("/, Tab and the arrows open the palette", () => {
      for (const key of ["/", "tab", "up", "down"]) {
        expect(messageForKey("welcome", typedJohn, key, { sequence: key === "/" ? "/" : "\u001b[A" })).toEqual({
          _tag: "OpenedPaletteFromWelcome",
        });
      }
    });

    it("q quits; a key with Ctrl or Meta, or a key that prints nothing, is not ours", () => {
      expect(messageForKey("welcome", awaitingBook, "q", { sequence: "q" })).toEqual({ _tag: "RequestedQuit" });
      expect(messageForKey("welcome", typedJohn, "c", { ctrl: true, sequence: "\u0003" })).toBeUndefined();
      expect(messageForKey("welcome", typedJohn, "escape", { sequence: "\u001b" })).toBeUndefined();
      expect(messageForKey("welcome", typedJohn, "f5", { sequence: "\u001b[15~" })).toBeUndefined();
    });
  });

  it("q (or Q) quits while reading, loading, in the verse grid, and in an empty palette", () => {
    for (const state of [awaitingBook, loading, loaded, picking]) {
      expect(messageForKey("reader", state, "q")).toEqual({ _tag: "RequestedQuit" });
      expect(messageForKey("reader", state, "Q")).toEqual({ _tag: "RequestedQuit" });
    }
  });

  // Seen after PR #53: q quit verbum while the reader typed a query.
  describe("q where the reader types: a letter once something is typed", () => {
    const typed = (state: ReaderState, query: string): ReaderState => ({ ...(state as Extract<ReaderState, { kind: "awaiting" }>), query });
    const queryTyped = (query: string) => AppMessage.DispatchedReaderAction({ action: { type: "QueryTyped", query } });

    it("palette: with text in the input, q (or Q) goes to the input", () => {
      expect(messageForKey("reader", typed(awaitingBook, "e"), "q", { sequence: "q" })).toBeUndefined();
      expect(messageForKey("reader", typed(awaitingBook, "e"), "Q", { sequence: "Q" })).toBeUndefined();
      expect(messageForKey("reader", typed(awaitingBook, " "), "q", { sequence: "q" })).toBeUndefined();
    });

    it("chapter grid: the input holds the book name, so q goes to the input", () => {
      expect(messageForKey("reader", typed(awaitingChapter, "John "), "q", { sequence: "q" })).toBeUndefined();
    });

    it("welcome: with a typed prompt, q (or Q) is a character of the reference", () => {
      const john = typed(awaitingBook, "john");
      expect(messageForKey("welcome", john, "q", { sequence: "q" })).toEqual(queryTyped("johnq"));
      expect(messageForKey("welcome", john, "Q", { sequence: "Q" })).toEqual(queryTyped("johnQ"));
      expect(messageForKey("welcome", awaitingBook, "Q", { sequence: "Q" })).toEqual({ _tag: "RequestedQuit" });
    });

    it("Ctrl+C is never ours, typed or not: the host quits", () => {
      for (const [screen, state] of [["reader", typed(awaitingBook, "e")], ["reader", awaitingBook], ["welcome", typed(awaitingBook, "e")], ["welcome", awaitingBook]] as const) {
        expect(messageForKey(screen, state, "c", { ctrl: true, sequence: "\u0003" })).toBeUndefined();
      }
    });
  });

  it("palette, book phase: ↑ ↓ Tab move and accept suggestions; letters go to the input", () => {
    expect(messageForKey("reader", awaitingBook, "down")).toEqual(action("SuggestionMovedDown"));
    expect(messageForKey("reader", awaitingBook, "up")).toEqual(action("SuggestionMovedUp"));
    expect(messageForKey("reader", awaitingBook, "tab")).toEqual(action("SuggestionAccepted"));
    expect(messageForKey("reader", awaitingBook, "j")).toBeUndefined();
    expect(messageForKey("reader", awaitingBook, "return")).toBeUndefined();
  });

  // Defect A4: Escape did nothing in the palette.
  it("palette, book phase: Esc closes the palette", () => {
    expect(messageForKey("reader", awaitingBook, "escape")).toEqual(action("PaletteDismissed"));
  });

  it("palette, chapter phase: arrows move the grid, Esc backs out, Tab accepts", () => {
    expect(messageForKey("reader", awaitingChapter, "escape")).toEqual(action("PickerBackedOut"));
    expect(messageForKey("reader", awaitingChapter, "up")).toEqual(action("ChapterGridMovedUp"));
    expect(messageForKey("reader", awaitingChapter, "down")).toEqual(action("ChapterGridMovedDown"));
    expect(messageForKey("reader", awaitingChapter, "left")).toEqual(action("ChapterGridMovedLeft"));
    expect(messageForKey("reader", awaitingChapter, "right")).toEqual(action("ChapterGridMovedRight"));
    expect(messageForKey("reader", awaitingChapter, "tab")).toEqual(action("SuggestionAccepted"));
    expect(messageForKey("reader", awaitingChapter, "3")).toBeUndefined();
  });

  it("verse picker: arrows, Tab / Enter accept, Esc cancels", () => {
    expect(messageForKey("reader", picking, "up")).toEqual(action("VersePickerMovedUp"));
    expect(messageForKey("reader", picking, "down")).toEqual(action("VersePickerMovedDown"));
    expect(messageForKey("reader", picking, "left")).toEqual(action("VersePickerMovedLeft"));
    expect(messageForKey("reader", picking, "right")).toEqual(action("VersePickerMovedRight"));
    expect(messageForKey("reader", picking, "tab")).toEqual(action("VersePickerAccepted"));
    expect(messageForKey("reader", picking, "return")).toEqual(action("VersePickerAccepted"));
    expect(messageForKey("reader", picking, "escape")).toEqual(action("VersePickerCancelled"));
    expect(messageForKey("reader", picking, "n")).toBeUndefined();
  });

  it("reading: ↑ ↓ cursor, [ ] page, n p chapter, / palette", () => {
    expect(messageForKey("reader", loaded, "up")).toEqual(action("CursorMovedUp"));
    expect(messageForKey("reader", loaded, "down")).toEqual(action("CursorMovedDown"));
    expect(messageForKey("reader", loaded, "[")).toEqual(action("PageRetreated"));
    expect(messageForKey("reader", loaded, "]")).toEqual(action("PageAdvanced"));
    expect(messageForKey("reader", loaded, "n")).toEqual(action("ChapterAdvanced"));
    expect(messageForKey("reader", loaded, "p")).toEqual(action("ChapterRetreated"));
    expect(messageForKey("reader", loaded, "/")).toEqual(action("PaletteReopened"));
    expect(messageForKey("reader", loaded, "x")).toBeUndefined();
  });

  it("keys with Ctrl or Meta are never mapped (Ctrl+C goes to the host, Ctrl+N is not next chapter)", () => {
    expect(messageForKey("welcome", awaitingBook, "c", { ctrl: true })).toBeUndefined();
    expect(messageForKey("reader", loaded, "n", { ctrl: true })).toBeUndefined();
    expect(messageForKey("reader", loaded, "q", { meta: true })).toBeUndefined();
    expect(messageForKey("reader", loaded, "n", { ctrl: false, meta: false })).toEqual(action("ChapterAdvanced"));
  });

  it("r turns the red letter option while a chapter is on screen, and only then", () => {
    expect(messageForKey("reader", loaded, "r")).toEqual({ _tag: "ToggledRedLetter" });
    // In the palette and in the pickers, r is a letter to type.
    expect(messageForKey("reader", awaitingBook, "r")).toBeUndefined();
    expect(messageForKey("reader", picking, "r")).toBeUndefined();
    expect(messageForKey("reader", loading, "r")).toBeUndefined();
    expect(messageForKey("welcome", awaitingBook, "r", { sequence: "r" })).toEqual(
      AppMessage.DispatchedReaderAction({ action: { type: "QueryTyped", query: "r" } }),
    );
  });

  it("t opens the translation picker while reading", () => {
    expect(messageForKey("reader", loaded, "t")).toEqual(action("TranslationPickerOpened"));
  });

  it("translation picker: Esc dismisses, ↑ ↓ move, letters (q too) go to the filter input", () => {
    const picking: ReaderState = {
      ...(loaded as Extract<ReaderState, { kind: "loaded" }>),
      translationPicker: { status: "ready", query: "", items: [], visibleItems: [], selectedIndex: 0, favorites: [] },
    };
    expect(messageForKey("reader", picking, "escape")).toEqual(action("TranslationPickerDismissed"));
    expect(messageForKey("reader", picking, "up")).toEqual(action("TranslationPickerMovedUp"));
    expect(messageForKey("reader", picking, "down")).toEqual(action("TranslationPickerMovedDown"));
    expect(messageForKey("reader", picking, "q")).toBeUndefined();
    // q is a letter with an empty filter too: a filter can start with it.
    const filtered: ReaderState = { ...picking, translationPicker: { ...(picking as Extract<ReaderState, { kind: "loaded" }>).translationPicker!, query: "e" } };
    expect(messageForKey("reader", filtered, "q")).toBeUndefined();
    expect(messageForKey("reader", picking, "n")).toBeUndefined();
    expect(messageForKey("reader", picking, "return")).toBeUndefined();
  });

  it("translation picker: Tab toggles the favorite; f still types into the filter", () => {
    const picking: ReaderState = {
      ...(loaded as Extract<ReaderState, { kind: "loaded" }>),
      translationPicker: { status: "ready", query: "", items: [], visibleItems: [], selectedIndex: 0, favorites: [] },
    };
    expect(messageForKey("reader", picking, "tab")).toEqual(action("TranslationFavoriteToggled"));
    expect(messageForKey("reader", picking, "f")).toBeUndefined();
  });

  it("loading uses the reading keys (the reducer ignores the ones that do not apply)", () => {
    expect(messageForKey("reader", loading, "/")).toEqual(action("PaletteReopened"));
  });
});
