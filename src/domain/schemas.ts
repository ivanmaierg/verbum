// Why: Schemas for the value objects that cross a boundary (the core
// protocol, saved preferences). They live in the domain so every layer can
// use them without depending on an outer one.

import { Schema } from "effect";
import type { BookId } from "@/domain/book-id";
import type { Reference } from "@/domain/reference";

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

