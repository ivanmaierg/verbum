import { describe, it, expect } from "bun:test";
import {
  DEFAULT_TRANSLATION,
  dimmedAfter,
  favoritesToSave,
  resumeState,
  sessionOf,
  sessionToSave,
  translationAfter,
  withCurrentTranslation,
} from "@/tui/app/session";
import { initialReaderState, readerReducer, type ReaderState } from "@/tui/reader/reader-reducer";
import { makeTranslationId } from "@/domain/translations";
import type { Reference } from "@/domain/reference";

const ref = (chapter: number, verse = 1): Reference => ({
  book: "JHN" as import("@/domain/book-id").BookId,
  chapter,
  verses: { start: verse, end: verse },
});
const kjv = makeTranslationId("KJV");

const loaded = (chapter: number, cursorIndex: number, translationId = kjv): ReaderState => ({
  kind: "loaded",
  passage: {
    reference: ref(chapter),
    verses: [1, 2, 3].map((n) => ({ number: n, text: `v${n}` })),
  },
  ref: ref(chapter),
  cursorIndex,
  pageStartIndex: 0,
  versePicker: null,
  translationPicker: null,
  translationId,
  translationName: "King James Version",
});

const loading = (chapter: number, translationId = kjv): ReaderState => ({
  kind: "loading",
  ref: ref(chapter),
  intent: "view",
  translationId,
  translationName: "King James Version",
});

describe("sessionOf / sessionToSave (remember the position, option B)", () => {
  it("a loaded chapter saves its chapter, the verse at the cursor and the translation", () => {
    expect(sessionOf(loaded(3, 1))).toEqual({
      ref: ref(3, 2),
      translationId: "KJV",
      translationName: "King James Version",
    });
    expect(sessionOf(loading(3))).toBeUndefined();
  });

  it("saves when the chapter, the verse or the translation changes, and only then", () => {
    expect(sessionToSave(loading(3), loaded(3, 0))).toEqual(sessionOf(loaded(3, 0)));
    expect(sessionToSave(loaded(3, 0), loaded(3, 1))).toEqual(sessionOf(loaded(3, 1)));
    expect(sessionToSave(loaded(3, 0), loaded(3, 0, makeTranslationId("BSB")))).toBeDefined();
    expect(sessionToSave(loaded(3, 1), loaded(3, 1))).toBeUndefined();
    expect(sessionToSave(loaded(3, 1), loading(4))).toBeUndefined();
  });
});

describe("withCurrentTranslation / translationAfter (the palette keeps the translation)", () => {
  it("a reference from the palette loads in the current translation", () => {
    const seeded = loading(4, makeTranslationId("BSB"));
    const next = withCurrentTranslation(initialReaderState, seeded, { id: "KJV", name: "King James Version" });
    expect(next.kind === "loading" ? String(next.translationId) : "").toBe("KJV");
  });

  it("other transitions are untouched", () => {
    const next = loading(4, makeTranslationId("ENGWEBP"));
    expect(withCurrentTranslation(loaded(3, 0), next, DEFAULT_TRANSLATION)).toBe(next);
  });

  it("the current translation follows the loaded chapter", () => {
    expect(translationAfter(loaded(3, 0), DEFAULT_TRANSLATION)).toEqual({ id: "KJV", name: "King James Version" });
    expect(translationAfter(loading(3), DEFAULT_TRANSLATION)).toBe(DEFAULT_TRANSLATION);
  });
});

describe("dimmedAfter (keep the page visible and dimmed while the next loads)", () => {
  it("loaded → loading keeps the page; loading → loading keeps it; anything else drops it", () => {
    const page = dimmedAfter(loaded(3, 1), loading(4), null);
    expect(page).toEqual({ passage: (loaded(3, 1) as Extract<ReaderState, { kind: "loaded" }>).passage, cursorIndex: 1, pageStartIndex: 0 });
    expect(dimmedAfter(loading(4), loading(4), page)).toBe(page);
    expect(dimmedAfter(loading(4), loaded(4, 0), page)).toBeNull();
    expect(dimmedAfter(initialReaderState, loading(4), null)).toBeNull();
  });
});

describe("favoritesToSave (favorite translations persist after a toggle)", () => {
  const translations = ["KJV", "BSB"].map((id) => ({
    id: makeTranslationId(id),
    name: id,
    language: "eng",
    languageEnglishName: "English",
    textDirection: "ltr" as const,
  }));
  const opened = readerReducer(loaded(3, 0), { type: "TranslationPickerOpened" });
  const ready = readerReducer(opened, { type: "TranslationsFetched", translations, favorites: [makeTranslationId("BSB")] });

  it("a toggle saves one change: the id it added or removed", () => {
    const toggled = readerReducer(ready, { type: "TranslationFavoriteToggled" });
    expect(favoritesToSave(ready, toggled)).toEqual({ translationId: "BSB", favorite: false });
    const again = readerReducer(toggled, { type: "TranslationFavoriteToggled" });
    expect(favoritesToSave(toggled, again)).toEqual({ translationId: "BSB", favorite: true });
  });

  it("loading the saved favorites, moving or filtering saves nothing", () => {
    expect(favoritesToSave(opened, ready)).toBeUndefined();
    expect(favoritesToSave(ready, readerReducer(ready, { type: "TranslationPickerMovedDown" }))).toBeUndefined();
    expect(favoritesToSave(ready, readerReducer(ready, { type: "TranslationPickerQueryTyped", query: "k" }))).toBeUndefined();
    expect(favoritesToSave(loaded(3, 0), loaded(3, 1))).toBeUndefined();
  });
});

describe("resumeState", () => {
  it("reopens the saved chapter at the saved verse in the saved translation", () => {
    expect(resumeState({ ref: ref(3, 16), translationId: "KJV", translationName: "King James Version" })).toEqual({
      kind: "loading",
      ref: ref(3, 16),
      intent: "view",
      translationId: kjv,
      translationName: "King James Version",
    });
  });
});
