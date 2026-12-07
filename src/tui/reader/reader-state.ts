// Why: the reader's state and actions as full Effect Schemas (plan §12
// follow-up). The Schemas are the single description: the TypeScript types
// that readerReducer uses are derived from them, so the two cannot drift.
// Every value encodes to JSON, so the Effect UI message log, replay and
// devtools can record and restore it.

import { Schema } from "effect";
import { ParseError, RepoError } from "@/domain/errors";
import { BookSuggestionSchema, TranslationIdSchema, TranslationSchema } from "@/domain/schemas";
import { PassageSchema, ReferenceSchema } from "@/core/protocol";

// The translation every load names: its id, and its name for the header.
const translationFields = { translationId: TranslationIdSchema, translationName: Schema.String };

export const TranslationPickerSubStateSchema = Schema.Struct({
  status: Schema.Literals(["loading", "ready", "error"]),
  query: Schema.String,
  items: Schema.mutable(Schema.Array(TranslationSchema)),
  visibleItems: Schema.mutable(Schema.Array(TranslationSchema)),
  selectedIndex: Schema.Number,
  // The favorite translation ids, in the order saved (roadmap v1).
  favorites: Schema.mutable(Schema.Array(TranslationIdSchema)),
});

export type TranslationPickerSubState = typeof TranslationPickerSubStateSchema.Type;

// The translation picker and the verse picker open over a loaded chapter.
const Loaded = Schema.Struct({
  kind: Schema.Literal("loaded"),
  passage: PassageSchema,
  ref: ReferenceSchema,
  cursorIndex: Schema.Number,
  pageStartIndex: Schema.Number,
  versePicker: Schema.NullOr(Schema.Struct({ selectedIndex: Schema.Number })),
  translationPicker: Schema.NullOr(TranslationPickerSubStateSchema),
  // What just could not be done ("last chapter reached", a chapter that did
  // not load). It lasts until the next key.
  notice: Schema.optionalKey(Schema.String),
  ...translationFields,
});

const NetworkError = Schema.Struct({
  kind: Schema.Literal("network-error"),
  ref: ReferenceSchema,
  reason: RepoError,
  ...translationFields,
});

// A chapter is on its way; "pick-verse" opens the verse picker when it lands.
const Loading = Schema.Struct({
  kind: Schema.Literal("loading"),
  ref: ReferenceSchema,
  intent: Schema.Literals(["view", "pick-verse"]),
  // The chapter this load left (n, p, another translation). It stays on
  // screen while the load runs, and the reader returns to it if the load
  // fails. Absent for a first reference.
  returnTo: Schema.optionalKey(Loaded),
  ...translationFields,
});

// The palette: a query, book suggestions, then a chapter grid.
const Awaiting = Schema.Struct({
  kind: Schema.Literal("awaiting"),
  query: Schema.String,
  parseError: Schema.NullOr(ParseError),
  suggestions: Schema.mutable(Schema.Array(BookSuggestionSchema)),
  selectedIndex: Schema.Number,
  phase: Schema.Literals(["book", "chapter"]),
  chapters: Schema.mutable(Schema.Array(Schema.Number)),
  bookChosen: Schema.NullOr(BookSuggestionSchema),
  // The view the palette opened over; Escape returns to it. Absent on the
  // first run, when nothing is behind the palette.
  returnTo: Schema.optional(Schema.Union([Loaded, NetworkError])),
});


export const ReaderStateSchema = Schema.Union([Awaiting, Loading, Loaded, NetworkError]);

export type ReaderState = typeof ReaderStateSchema.Type;

// An action with no payload: only its type.
const bare = <const T extends string>(type: T) => Schema.Struct({ type: Schema.Literal(type) });

export const ReaderActionSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("QueryTyped"), query: Schema.String }),
  bare("QuerySubmitted"),
  Schema.Struct({ type: Schema.Literal("PassageFetched"), passage: PassageSchema }),
  Schema.Struct({ type: Schema.Literal("FetchFailed"), ref: ReferenceSchema, reason: RepoError }),
  bare("ChapterAdvanced"),
  bare("ChapterRetreated"),
  bare("PaletteReopened"),
  bare("PaletteDismissed"),
  bare("CursorMovedUp"),
  bare("CursorMovedDown"),
  bare("PageAdvanced"),
  bare("PageRetreated"),
  bare("SuggestionMovedUp"),
  bare("SuggestionMovedDown"),
  bare("SuggestionAccepted"),
  bare("BookChosen"),
  bare("ChapterChosen"),
  bare("VersePickerMovedUp"),
  bare("VersePickerMovedDown"),
  bare("VersePickerMovedLeft"),
  bare("VersePickerMovedRight"),
  bare("VersePickerAccepted"),
  bare("VersePickerCancelled"),
  bare("PickerBackedOut"),
  bare("ChapterGridMovedUp"),
  bare("ChapterGridMovedDown"),
  bare("ChapterGridMovedLeft"),
  bare("ChapterGridMovedRight"),
  bare("TranslationPickerOpened"),
  Schema.Struct({
    type: Schema.Literal("TranslationsFetched"),
    translations: Schema.mutable(Schema.Array(TranslationSchema)),
    favorites: Schema.mutable(Schema.Array(TranslationIdSchema)),
  }),
  bare("TranslationFetchFailed"),
  Schema.Struct({ type: Schema.Literal("TranslationPickerQueryTyped"), query: Schema.String }),
  bare("TranslationPickerMovedUp"),
  bare("TranslationPickerMovedDown"),
  bare("TranslationPickerAccepted"),
  bare("TranslationPickerDismissed"),
  bare("TranslationFavoriteToggled"),
]);

export type ReaderAction = typeof ReaderActionSchema.Type;
