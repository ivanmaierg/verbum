// Why: Schemas are the trust boundary for the helloao API — only src/api/
// decodes raw JSON. Domain and application see plain types — R4, ADR 0011.
// Unknown chapter content types (e.g. "poetry") are kept by a catch-all
// member and dropped by the adapter, so future API additions don't break us.
// Excess object keys (footnotes, audioLinks, …) are ignored by default.

import { Schema } from "effect";

// A formatted text segment of a verse: { text } with optional flags (poem,
// descriptive, wordsOfJesus for red-letter text).
export const RawVerseTextItemSchema = Schema.Struct({
  text: Schema.String,
  wordsOfJesus: Schema.optional(Schema.Boolean),
});

// verse.content is a mixed array. verbum reads the text of two shapes: string
// segments and { text } formatted segments. Every other item is accepted and
// skipped by the adapter: { noteId } footnote refs, { lineBreak } line and
// paragraph breaks, { heading } inline headings, and shapes the API may add.
// A verse must never be dropped because of one item: rejecting { text }
// items once dropped the red-letter verses, and rejecting { lineBreak } items
// dropped verses of the Psalms (Psalm 12 showed 6 of its 8 verses).
export const RawVerseContentItemSchema = Schema.Union([Schema.String, RawVerseTextItemSchema, Schema.Unknown]);

export const RawVerseSchema = Schema.Struct({
  type: Schema.Literal("verse"),
  number: Schema.Number,
  content: Schema.Array(RawVerseContentItemSchema),
});

export type RawVerse = typeof RawVerseSchema.Type;

const RawHeadingSchema = Schema.Struct({
  type: Schema.Literal("heading"),
  content: Schema.Array(Schema.String),
});

const RawLineBreakSchema = Schema.Struct({
  type: Schema.Literal("line_break"),
});

// Known chapter content item types, plus a catch-all object with a `type`
// field. A verse that fails RawVerseSchema also lands in the catch-all; the
// adapter re-checks every `type: "verse"` item against RawVerseSchema.
export const RawChapterContentItemSchema = Schema.Union([
  RawVerseSchema,
  RawHeadingSchema,
  RawLineBreakSchema,
  Schema.Struct({ type: Schema.String }),
]);

// available_translations.json — only the fields verbum uses; the rest are ignored.
export const RawTranslationSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  language: Schema.String,
  englishName: Schema.String,
  languageEnglishName: Schema.optional(Schema.String),
  textDirection: Schema.optional(Schema.Literals(["ltr", "rtl"])),
});

export const RawTranslationsResponseSchema = Schema.Struct({
  translations: Schema.Array(RawTranslationSchema),
});

// {translation}/books.json — only the fields verbum uses.
export const RawBooksResponseSchema = Schema.Struct({
  books: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      firstChapterNumber: Schema.Number,
      lastChapterNumber: Schema.Number,
    }),
  ),
});

export const RawChapterResponseSchema = Schema.Struct({
  translation: Schema.Struct({ id: Schema.String }),
  book: Schema.Struct({ id: Schema.String }),
  chapter: Schema.Struct({
    number: Schema.Number,
    content: Schema.Array(RawChapterContentItemSchema),
  }),
});
