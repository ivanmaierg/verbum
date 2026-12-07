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
  it("welcome: any key opens the reader, q quits", () => {
    expect(messageForKey("welcome", awaitingBook, "x")).toEqual({ _tag: "PressedKeyOnWelcome" });
    expect(messageForKey("welcome", awaitingBook, "return")).toEqual({ _tag: "PressedKeyOnWelcome" });
    expect(messageForKey("welcome", awaitingBook, "q")).toEqual({ _tag: "RequestedQuit" });
  });

  it("q (or Q) quits in every reader state, the palette included", () => {
    for (const state of [awaitingBook, awaitingChapter, loading, loaded, picking]) {
      expect(messageForKey("reader", state, "q")).toEqual({ _tag: "RequestedQuit" });
      expect(messageForKey("reader", state, "Q")).toEqual({ _tag: "RequestedQuit" });
    }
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
