// Why: the palette lists References, Books and Commands (palette-items.ts).
// The selection is one index into that list, and Enter and Tab act on the
// selected row.

import { describe, it, expect } from "bun:test";
import { initialReaderState, paletteItemsOf, readerReducer, selectedPaletteCommand } from "@/tui/reader/reader-reducer";
import type { ReaderAction, ReaderState } from "@/tui/reader/reader-reducer";
import type { Passage } from "@/domain/passage";
import type { Reference } from "@/domain/reference";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";

const johnRef: Reference = {
  book: "JHN" as import("@/domain/book-id").BookId,
  chapter: 3,
  verses: { start: 1, end: 1 },
};
const passage: Passage = { reference: johnRef, verses: [{ number: 1, text: "verse 1" }] };
const reading: Extract<ReaderState, { kind: "loaded" }> = {
  kind: "loaded",
  passage,
  ref: johnRef,
  cursorIndex: 0,
  pageStartIndex: 0,
  versePicker: null,
  translationPicker: null,
  translationId: DEFAULT_TRANSLATION_ID,
  translationName: "Berean Standard Bible",
};

const run = (state: ReaderState, ...actions: ReaderAction[]) => actions.reduce((s, a) => readerReducer(s, a), state);

const THEME_COMMANDS = ["command:Theme terminal", "command:Theme Fresco", "command:Theme Incunable", "command:Theme auto"];
const typed = (query: string, from: ReaderState = initialReaderState) => run(from, { type: "QueryTyped", query });
const labels = (state: ReaderState) => paletteItemsOf(state).map((i) => `${i.kind}:${i.label}`);
const selected = (state: ReaderState) =>
  state.kind === "awaiting" ? paletteItemsOf(state)[state.selectedIndex]?.label : undefined;

describe("palette list", () => {
  it("typing a book and a chapter lists the reference first and selects it", () => {
    const s = typed("john 3");
    expect(labels(s).slice(0, 2)).toEqual(["reference:John 3", "reference:1 John 3"]);
    expect(selected(s)).toBe("John 3");
  });

  it("keeps the book suggestions for the book part of the query", () => {
    const s = typed("john 3");
    expect(s.kind === "awaiting" && s.suggestions[0]?.displayName).toBe("John");
  });

  it("an empty query selects nothing; Down selects the first row", () => {
    const palette = run(reading, { type: "PaletteReopened" });
    expect(palette.kind === "awaiting" && palette.selectedIndex).toBe(-1);
    expect(labels(palette)).toEqual(["command:Switch translation", "command:Red letter", ...THEME_COMMANDS, "command:Show keybindings", "command:Quit"]);
    expect(selected(run(palette, { type: "SuggestionMovedDown" }))).toBe("Switch translation");
  });

  it("Down and Up move through every section and stop at the ends", () => {
    const s = typed("john 3");
    const count = paletteItemsOf(s).length;
    const down = Array.from({ length: count + 3 }, (): ReaderAction => ({ type: "SuggestionMovedDown" }));
    const end = run(s, ...down);
    expect(end.kind === "awaiting" && end.selectedIndex).toBe(count - 1);
    const up = Array.from({ length: count + 3 }, (): ReaderAction => ({ type: "SuggestionMovedUp" }));
    expect(selected(run(end, ...up))).toBe("John 3");
  });
});

describe("Enter in the palette acts on the selected row", () => {
  it("a reference opens it", () => {
    expect(run(typed("john 3"), { type: "QuerySubmitted" })).toMatchObject({
      kind: "loading",
      ref: { book: "JHN", chapter: 3 },
      intent: "view",
    });
  });

  it("the second reference opens that book, not the typed one", () => {
    const next = run(typed("john 3"), { type: "SuggestionMovedDown" }, { type: "QuerySubmitted" });
    expect(next).toMatchObject({ kind: "loading", ref: { book: "1JN", chapter: 3 } });
  });

  it("a book opens its chapter grid", () => {
    const next = run(typed("john"), { type: "QuerySubmitted" });
    expect(next).toMatchObject({ kind: "awaiting", phase: "chapter", bookChosen: { canonical: "JHN" } });
  });

  it("Switch translation returns to the chapter and opens the translation picker", () => {
    const palette = run(reading, { type: "PaletteReopened" }, { type: "QueryTyped", query: "tr" });
    const items = paletteItemsOf(palette);
    const index = items.findIndex((i) => i.kind === "command" && i.id === "switch-translation");
    const moves = Array.from({ length: index }, (): ReaderAction => ({ type: "SuggestionMovedDown" }));
    const next = run(palette, ...moves, { type: "QuerySubmitted" });
    expect(next).toMatchObject({ kind: "loaded", cursorIndex: 0, translationPicker: { status: "loading" } });
  });

  it("Red letter closes the palette: back to the chapter (the app turns the option)", () => {
    const palette = run(reading, { type: "PaletteReopened" }, { type: "QueryTyped", query: "red" });
    const index = paletteItemsOf(palette).findIndex((i) => i.kind === "command" && i.id === "red-letter");
    expect(index).toBeGreaterThanOrEqual(0);
    const moves = Array.from({ length: index }, (): ReaderAction => ({ type: "SuggestionMovedDown" }));
    expect(run(palette, ...moves, { type: "QuerySubmitted" })).toEqual(reading);
  });

  it("a Theme command closes the palette: back to the chapter (the app switches the theme)", () => {
    const palette = run(reading, { type: "PaletteReopened" }, { type: "QueryTyped", query: "incunable" });
    expect(selectedPaletteCommand(palette)).toBe("theme-incunable");
    expect(run(palette, { type: "QuerySubmitted" })).toEqual(reading);
  });

  it("Show keybindings closes the palette: back to the chapter (the app opens the keys view)", () => {
    const palette = run(reading, { type: "PaletteReopened" }, { type: "QueryTyped", query: "show" });
    const index = paletteItemsOf(palette).findIndex((i) => i.kind === "command" && i.id === "keys");
    expect(index).toBeGreaterThanOrEqual(0);
    const moves = Array.from({ length: index }, (): ReaderAction => ({ type: "SuggestionMovedDown" }));
    expect(run(palette, ...moves, { type: "QuerySubmitted" })).toEqual(reading);
  });

  it("with nothing selected, a query that does not parse shows the parse error", () => {
    const next = run(typed("zzzz"), { type: "QuerySubmitted" });
    expect(next).toMatchObject({ kind: "awaiting", parseError: { _tag: "MalformedChapterVerse" } });
  });

  it("with nothing selected, an empty query is an empty-input error (no command runs)", () => {
    const palette = run(reading, { type: "PaletteReopened" });
    expect(run(palette, { type: "QuerySubmitted" })).toMatchObject({ kind: "awaiting", parseError: { _tag: "EmptyInput" } });
  });
});

describe("Tab in the palette completes the selected row", () => {
  it("a book opens its chapter grid (as before)", () => {
    expect(run(typed("john"), { type: "SuggestionAccepted" })).toMatchObject({ phase: "chapter", query: "John " });
  });

  // The query is the form the parser accepts ("1john 3"); the row shows the name.
  it("a reference becomes the query", () => {
    const next = run(typed("john 3"), { type: "SuggestionMovedDown" }, { type: "SuggestionAccepted" });
    expect(next).toMatchObject({ kind: "awaiting", phase: "book", query: "1john 3" });
    expect(selected(next)).toBe("1 John 3");
  });

  it("a command is left alone", () => {
    const palette = run(reading, { type: "PaletteReopened" }, { type: "SuggestionMovedDown" });
    expect(run(palette, { type: "SuggestionAccepted" })).toBe(palette);
  });
});
