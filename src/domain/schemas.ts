// Why: Schemas for the value objects that cross a boundary (the core
// protocol, saved preferences). They live in the domain so every layer can
// use them without depending on an outer one.

import { Schema } from "effect";
import type { BookId } from "@/domain/book-id";
import type { Reference } from "@/domain/reference";
import { isTranslationId, type Translation, type TranslationId } from "@/domain/translations";
import type { BookSuggestion } from "@/domain/book-suggestions";

// BookId is a branded string built only by makeBookId (R6); the Schema
// checks the shape and keeps the brand.
export const BookIdSchema = Schema.declare(
  (u): u is BookId => typeof u === "string" && /^[1-3]?[A-Z]{2,3}$/.test(u),
);

export const ReferenceSchema: Schema.Codec<Reference> = Schema.Struct({
  book: BookIdSchema,
  chapter: Schema.Number,
  verses: Schema.Struct({ start: Schema.Number, end: Schema.Number }),
});

// TranslationId is a branded string built only by makeTranslationId (R6).
// The Schema checks the shape (isTranslationId) and keeps the brand.
export const TranslationIdSchema = Schema.declare(
  (u): u is TranslationId => typeof u === "string" && isTranslationId(u),
);

export const TranslationSchema: Schema.Codec<Translation> = Schema.Struct({
  id: TranslationIdSchema,
  name: Schema.String,
  language: Schema.String,
  languageEnglishName: Schema.String,
  textDirection: Schema.Literals(["ltr", "rtl"]),
});

export const BookSuggestionSchema: Schema.Codec<BookSuggestion> = Schema.Struct({
  alias: Schema.String,
  canonical: Schema.String,
  displayName: Schema.String,
});

