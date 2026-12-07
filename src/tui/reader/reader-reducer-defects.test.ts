// Why: the reducer rules that fix the defects seen in the real captures
// (2026-12-06): pages that follow the terminal height (A2), Escape closes the
// palette (A4), the current translation near the top of the picker (A5).

import { describe, it, expect } from "bun:test";
import { readerReducer, recomputeVisible, repaginated } from "@/tui/reader/reader-reducer";
import type { ReaderAction, ReaderState } from "@/tui/reader/reader-reducer";
import type { Paginate } from "@/tui/reader/reader-layout";
import type { Passage } from "@/domain/passage";
import type { Reference } from "@/domain/reference";
import { DEFAULT_TRANSLATION_ID, makeTranslationId, type Translation } from "@/domain/translations";

const johnRef: Reference = {
  book: "JHN" as import("@/domain/book-id").BookId,
  chapter: 3,
  verses: { start: 1, end: 1 },
};

const passageOf = (count: number): Passage => ({
  reference: johnRef,
  verses: Array.from({ length: count }, (_, i) => ({ number: i + 1, text: `Verse ${i + 1}` })),
});

const loaded = (passage: Passage, cursorIndex: number, pageStartIndex: number): Extract<ReaderState, { kind: "loaded" }> => ({
  kind: "loaded",
  passage,
  ref: johnRef,
  cursorIndex,
  pageStartIndex,
  versePicker: null,
  translationPicker: null,
  translationId: DEFAULT_TRANSLATION_ID,
  translationName: "Berean Standard Bible",
});

// Pages of unequal size, as a terminal gives: verses 1-4, 5-6, 7-10.
const pages: Paginate = () => [0, 4, 6];
const run = (state: ReaderState, ...actions: ReaderAction[]) =>
  actions.reduce((s, a) => readerReducer(s, a, pages), state);

describe("paging follows the pages the screen has (A2)", () => {
  const p = passageOf(10);

  it("the cursor moves to the next page after the last verse of its page", () => {
    expect(run(loaded(p, 3, 0), { type: "CursorMovedDown" })).toEqual(loaded(p, 4, 4));
    expect(run(loaded(p, 5, 4), { type: "CursorMovedDown" })).toEqual(loaded(p, 6, 6));
  });

  it("the cursor moves to the last verse of the previous page", () => {
    expect(run(loaded(p, 4, 4), { type: "CursorMovedUp" })).toEqual(loaded(p, 3, 0));
    expect(run(loaded(p, 6, 6), { type: "CursorMovedUp" })).toEqual(loaded(p, 5, 4));
  });

  it("the cursor stops at the first and the last verse", () => {
    expect(run(loaded(p, 0, 0), { type: "CursorMovedUp" })).toEqual(loaded(p, 0, 0));
    expect(run(loaded(p, 9, 6), { type: "CursorMovedDown" })).toEqual(loaded(p, 9, 6));
  });

  it("] and [ move by one page of the screen", () => {
    expect(run(loaded(p, 1, 0), { type: "PageAdvanced" })).toEqual(loaded(p, 4, 4));
    expect(run(loaded(p, 4, 4), { type: "PageAdvanced" })).toEqual(loaded(p, 6, 6));
    expect(run(loaded(p, 6, 6), { type: "PageAdvanced" })).toEqual(loaded(p, 6, 6));
    expect(run(loaded(p, 7, 6), { type: "PageRetreated" })).toEqual(loaded(p, 4, 4));
    expect(run(loaded(p, 0, 0), { type: "PageRetreated" })).toEqual(loaded(p, 0, 0));
  });

  it("a fetched chapter opens on the page that holds the verse asked for", () => {
    const loading: ReaderState = {
      kind: "loading",
      ref: { ...johnRef, verses: { start: 6, end: 6 } },
      intent: "view",
      translationId: DEFAULT_TRANSLATION_ID,
      translationName: "Berean Standard Bible",
    };
    const next = run(loading, { type: "PassageFetched", passage: p });
    expect(next).toMatchObject({ kind: "loaded", cursorIndex: 5, pageStartIndex: 4 });
  });

  it("the verse picker lands on the page that holds the verse picked", () => {
    const picking = { ...loaded(p, 0, 0), versePicker: { selectedIndex: 8 } };
    expect(run(picking, { type: "VersePickerAccepted" })).toEqual(loaded(p, 8, 6));
  });

  it("repaginated keeps the cursor and moves the page start (after a resize)", () => {
    expect(repaginated(loaded(p, 5, 0), pages)).toEqual(loaded(p, 5, 4));
    const awaiting = run(loaded(p, 5, 4), { type: "PaletteReopened" });
    expect(repaginated(awaiting, pages)).toBe(awaiting);
  });
});

describe("Escape closes the palette (A4)", () => {
  const p = passageOf(10);

  it("returns to the chapter that was open, at the same verse", () => {
    const reading = loaded(p, 5, 4);
    const palette = run(reading, { type: "PaletteReopened" }, { type: "QueryTyped", query: "gen" });
    expect(palette.kind).toBe("awaiting");
    expect(run(palette, { type: "PaletteDismissed" })).toEqual(reading);
  });

  it("returns to the error that was shown", () => {
    const failed: ReaderState = {
      kind: "network-error",
      ref: johnRef,
      reason: { _tag: "NetworkError", message: "unreachable" },
      translationId: DEFAULT_TRANSLATION_ID,
      translationName: "Berean Standard Bible",
    };
    expect(run(failed, { type: "PaletteReopened" }, { type: "PaletteDismissed" })).toEqual(failed);
  });

  it("closes the pickers of the chapter it returns to", () => {
    const withPicker = { ...loaded(p, 2, 0), versePicker: { selectedIndex: 3 } };
    const back = run(withPicker, { type: "PaletteReopened" }, { type: "PaletteDismissed" });
    expect(back).toEqual(loaded(p, 2, 0));
  });

  it("does nothing when no view is behind the palette (first run)", () => {
    const first: ReaderState = { kind: "awaiting", query: "", parseError: null, suggestions: [], selectedIndex: -1, phase: "book", chapters: [], bookChosen: null };
    expect(run(first, { type: "PaletteDismissed" })).toBe(first);
  });
});

describe("recomputeVisible: favorites, then the current translation (A5)", () => {
  const t = (id: string, name: string, language: string): Translation => ({
    id: makeTranslationId(id),
    name,
    language: language.slice(0, 3).toLowerCase(),
    languageEnglishName: language,
    textDirection: "ltr",
  });
  // Sorted by language, as the core returns them.
  const items = [t("AAA", "Yaubada", "'Auhelawa"), t("ABU", "God so", "Abau"), t("BSB", "Berean Standard Bible", "English"), t("KJV", "King James Version", "English"), t("RV", "Reina-Valera", "Spanish")];
  const ids = (list: Translation[]) => list.map((x) => x.id as string);

  it("the current translation comes first when there are no favorites", () => {
    expect(ids(recomputeVisible(items, "", [], makeTranslationId("BSB")))).toEqual(["BSB", "AAA", "ABU", "KJV", "RV"]);
  });

  it("favorites come first, then the current translation, then the rest", () => {
    expect(ids(recomputeVisible(items, "", [makeTranslationId("RV")], makeTranslationId("BSB")))).toEqual(["RV", "BSB", "AAA", "ABU", "KJV"]);
  });

  it("a current translation that is a favorite is listed once, among the favorites", () => {
    expect(ids(recomputeVisible(items, "", [makeTranslationId("RV"), makeTranslationId("BSB")], makeTranslationId("BSB")))).toEqual(["BSB", "RV", "AAA", "ABU", "KJV"]);
  });

  it("the filter still applies to every group", () => {
    expect(ids(recomputeVisible(items, "english", [makeTranslationId("RV")], makeTranslationId("BSB")))).toEqual(["BSB", "KJV"]);
  });

  it("the picker opens with the current translation of the chapter", () => {
    const opened = readerReducer(
      readerReducer(loaded(passageOf(3), 0, 0), { type: "TranslationPickerOpened" }),
      { type: "TranslationsFetched", translations: items, favorites: [] },
    );
    expect(opened.kind === "loaded" && opened.translationPicker?.visibleItems[0]?.id).toBe(makeTranslationId("BSB"));
  });
});
