// The reader state and actions are full Schemas (plan §12 follow-up): every
// value the reducer makes encodes to JSON and decodes back to an equal value,
// and a value with the wrong shape is rejected (the old opaque Schemas only
// checked for a `kind` or `type` key).

import { describe, it, expect } from "bun:test";
import { Schema } from "effect";
import { ReaderActionSchema, ReaderStateSchema } from "@/tui/reader/reader-state";
import { initialReaderState, readerReducer, type ReaderAction, type ReaderState } from "@/tui/reader/reader-reducer";
import { DimmedPageSchema } from "@/tui/app/messages";
import { RepoError } from "@/domain/errors";
import { makeTranslationId, type Translation } from "@/domain/translations";
import { makeBookId } from "@/domain/book-id";
import type { Passage } from "@/domain/passage";

const book = (() => {
  const r = makeBookId("JHN");
  if (!r.ok) throw new Error("JHN");
  return r.value;
})();

const ref = { book, chapter: 3, verses: { start: 16, end: 16 } };
const passage: Passage = {
  reference: ref,
  verses: [
    { number: 16, text: "For God so loved the world" },
    { number: 17, text: "For God did not send" },
  ],
};
const translations: Translation[] = [
  { id: makeTranslationId("BSB"), name: "Berean Standard Bible", language: "eng", languageEnglishName: "English", textDirection: "ltr" },
  { id: makeTranslationId("WLC"), name: "Westminster Leningrad Codex", language: "hbo", languageEnglishName: "Hebrew", textDirection: "rtl" },
];

const roundTrip = <S extends Schema.Codec<unknown, unknown>>(schema: S, value: S["Type"]) => {
  const json = JSON.stringify(Schema.encodeSync(schema)(value));
  return Schema.decodeUnknownSync(schema)(JSON.parse(json));
};

// One state of each kind (and the sub-states), made by the reducer itself.
const awaitingTyped = readerReducer(initialReaderState, { type: "QueryTyped", query: "joh" });
const chapterPhase = readerReducer(awaitingTyped, { type: "SuggestionAccepted" });
const parseFailed = readerReducer(
  readerReducer(initialReaderState, { type: "QueryTyped", query: "zzz 1:1" }),
  { type: "QuerySubmitted" },
);
const loading: ReaderState = {
  kind: "loading",
  ref,
  intent: "view",
  translationId: makeTranslationId("BSB"),
  translationName: "Berean Standard Bible",
};
const loaded = readerReducer(loading, { type: "PassageFetched", passage });
const withPicker = readerReducer(
  readerReducer(loaded, { type: "TranslationPickerOpened" }),
  { type: "TranslationsFetched", translations, favorites: [makeTranslationId("WLC")] },
);
const pickingVerse = readerReducer({ ...loading, intent: "pick-verse" }, { type: "PassageFetched", passage });
const networkError = readerReducer(loading, {
  type: "FetchFailed",
  ref,
  reason: RepoError.cases.NetworkError.make({ message: "offline" }),
});

const STATES: Record<string, ReaderState> = {
  "awaiting (initial)": initialReaderState,
  "awaiting (book suggestions)": awaitingTyped,
  "awaiting (chapter phase)": chapterPhase,
  "awaiting (parse error)": parseFailed,
  loading,
  loaded,
  "loaded (translation picker)": withPicker,
  "loaded (verse picker)": pickingVerse,
  "network-error": networkError,
};

describe("ReaderStateSchema", () => {
  for (const [name, state] of Object.entries(STATES)) {
    it(`round-trips ${name} through JSON`, () => {
      expect(roundTrip(ReaderStateSchema, state)).toEqual(state);
    });
  }

  it("the fixtures cover every state kind", () => {
    expect(new Set(Object.values(STATES).map((s) => s.kind))).toEqual(
      new Set(["awaiting", "loading", "loaded", "network-error"]),
    );
    expect(chapterPhase.kind === "awaiting" && chapterPhase.phase).toBe("chapter");
    expect(parseFailed.kind === "awaiting" && parseFailed.parseError).not.toBeNull();
  });

  it("rejects a state whose fields do not match its kind", () => {
    expect(Schema.is(ReaderStateSchema)({ kind: "loaded" })).toBe(false);
    expect(Schema.is(ReaderStateSchema)({ ...loading, intent: "skim" })).toBe(false);
    expect(Schema.is(ReaderStateSchema)({ ...loading, kind: "sleeping" })).toBe(false);
  });
});

const ACTIONS: ReaderAction[] = [
  { type: "QueryTyped", query: "john 3" },
  { type: "QuerySubmitted" },
  { type: "PassageFetched", passage },
  { type: "FetchFailed", ref, reason: RepoError.cases.ChapterNotFound.make({ chapter: 99 }) },
  { type: "TranslationsFetched", translations, favorites: [makeTranslationId("WLC")] },
  { type: "TranslationPickerQueryTyped", query: "heb" },
  { type: "TranslationPickerAccepted" },
];

describe("ReaderActionSchema", () => {
  for (const action of ACTIONS) {
    it(`round-trips ${action.type} through JSON`, () => {
      expect(roundTrip(ReaderActionSchema, action)).toEqual(action);
    });
  }

  it("rejects an unknown action and an action with a missing field", () => {
    expect(Schema.is(ReaderActionSchema)({ type: "Teleported" })).toBe(false);
    expect(Schema.is(ReaderActionSchema)({ type: "QueryTyped" })).toBe(false);
  });
});

describe("DimmedPageSchema", () => {
  it("round-trips the dimmed page through JSON and rejects a page without verses", () => {
    const page = { passage, cursorIndex: 1, pageStartIndex: 0 };
    expect(roundTrip(DimmedPageSchema, page)).toEqual(page);
    expect(Schema.is(DimmedPageSchema)({ passage: { reference: ref }, cursorIndex: 0, pageStartIndex: 0 })).toBe(false);
  });
});
