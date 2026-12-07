// Why: a chapter that cannot be opened must not replace the chapter on
// screen. The reader stays where it was and a notice says what happened.
// Seen in the captures (2026-12-06): at the end of John, `n` titled the page
// "IOANNES · XXII", a chapter that does not exist.

import { describe, it, expect } from "bun:test";
import { readerReducer } from "@/tui/reader/reader-reducer";
import type { ReaderAction, ReaderState } from "@/tui/reader/reader-reducer";
import type { Passage } from "@/domain/passage";
import type { Reference } from "@/domain/reference";
import { DEFAULT_TRANSLATION_ID, makeTranslationId } from "@/domain/translations";

const ref = (book: string, chapter: number): Reference => ({
  book: book as import("@/domain/book-id").BookId,
  chapter,
  verses: { start: 1, end: 1 },
});
const passageOf = (r: Reference): Passage => ({ reference: r, verses: [1, 2, 3].map((n) => ({ number: n, text: `verse ${n}` })) });
const reading = (book: string, chapter: number, cursorIndex = 0): Extract<ReaderState, { kind: "loaded" }> => ({
  kind: "loaded",
  passage: passageOf(ref(book, chapter)),
  ref: ref(book, chapter),
  cursorIndex,
  pageStartIndex: 0,
  versePicker: null,
  translationPicker: null,
  translationId: DEFAULT_TRANSLATION_ID,
  translationName: "Berean Standard Bible",
});
const run = (state: ReaderState, ...actions: ReaderAction[]) => actions.reduce((s, a) => readerReducer(s, a), state);

describe("the ends of a book", () => {
  it("n on the last chapter stays on it and says so; nothing is loaded", () => {
    const john21 = reading("JHN", 21, 2);
    expect(run(john21, { type: "ChapterAdvanced" })).toEqual({ ...john21, notice: "last chapter reached" });
  });

  it("p on the first chapter stays on it and says so", () => {
    const john1 = reading("JHN", 1);
    expect(run(john1, { type: "ChapterRetreated" })).toEqual({ ...john1, notice: "first chapter reached" });
  });

  it("n and p inside the book load the next and the previous chapter", () => {
    expect(run(reading("JHN", 20), { type: "ChapterAdvanced" })).toMatchObject({ kind: "loading", ref: { chapter: 21 } });
    expect(run(reading("JHN", 2), { type: "ChapterRetreated" })).toMatchObject({ kind: "loading", ref: { chapter: 1 } });
  });

  it("the notice lasts until the next key", () => {
    const noticed = run(reading("JHN", 21), { type: "ChapterAdvanced" });
    const moved = run(noticed, { type: "CursorMovedDown" });
    expect(moved).toMatchObject({ kind: "loaded", cursorIndex: 1 });
    expect("notice" in moved).toBe(false);
    // The same key again shows it again.
    expect(run(moved, { type: "ChapterAdvanced" })).toMatchObject({ notice: "last chapter reached" });
  });
});

describe("a chapter that cannot be loaded keeps the chapter on screen", () => {
  const john3 = reading("JHN", 3, 1);
  const loadingJohn4 = run(john3, { type: "ChapterAdvanced" });

  it("the load remembers the chapter it left", () => {
    expect(loadingJohn4).toMatchObject({ kind: "loading", ref: { book: "JHN", chapter: 4 }, returnTo: john3 });
  });

  it("a chapter the translation does not have: back to the chapter, with a notice", () => {
    const next = run(loadingJohn4, { type: "FetchFailed", ref: ref("JHN", 4), reason: { _tag: "ChapterNotFound", chapter: 4 } });
    expect(next).toEqual({ ...john3, notice: "John 4 is not in Berean Standard Bible" });
  });

  it("no network: back to the chapter, with a notice", () => {
    const next = run(loadingJohn4, { type: "FetchFailed", ref: ref("JHN", 4), reason: { _tag: "NetworkError", message: "x" } });
    expect(next).toEqual({ ...john3, notice: "could not load John 4: network unreachable" });
  });

  it("a translation that does not have the chapter: back to the translation being read", () => {
    const picker = run(john3, { type: "TranslationPickerOpened" }, {
      type: "TranslationsFetched",
      translations: [{ id: makeTranslationId("XYZ"), name: "Partial Version", language: "eng", languageEnglishName: "English", textDirection: "ltr" }],
      favorites: [],
    });
    const loading = run(picker, { type: "TranslationPickerAccepted" });
    expect(loading).toMatchObject({ kind: "loading", translationId: "XYZ", returnTo: john3 });
    const next = run(loading, { type: "FetchFailed", ref: ref("JHN", 3), reason: { _tag: "ChapterNotFound", chapter: 3 } });
    expect(next).toEqual({ ...john3, notice: "John 3 is not in Partial Version" });
  });

  it("a chapter that loads replaces the page as before, with no notice", () => {
    const next = run(loadingJohn4, { type: "PassageFetched", passage: passageOf(ref("JHN", 4)) });
    expect(next).toMatchObject({ kind: "loaded", ref: { chapter: 4 }, cursorIndex: 0 });
    expect("notice" in next).toBe(false);
    expect("returnTo" in next).toBe(false);
  });

  it("with no chapter on screen (a first reference), a failure is the error page", () => {
    const cold: ReaderState = { kind: "loading", ref: ref("JHN", 3), intent: "view", translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };
    const next = run(cold, { type: "FetchFailed", ref: ref("JHN", 3), reason: { _tag: "NetworkError", message: "x" } });
    expect(next).toMatchObject({ kind: "network-error", ref: { chapter: 3 }, reason: { _tag: "NetworkError" } });
  });
});
