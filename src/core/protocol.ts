// Why: the core's public data shapes as Schemas (opencode's "protocol" idea).
// Clients and a future RPC/MCP surface share these instead of re-describing
// them. The TypeScript types still come from the pure domain.

import { Schema } from "effect";
import type { BookId } from "@/domain/book-id";
import type { Passage, Verse } from "@/domain/passage";
import type { Reference } from "@/domain/reference";
import { ParseError, RepoError, CacheError } from "@/domain/errors";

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

export const VerseSchema: Schema.Codec<Verse> = Schema.Struct({
  number: Schema.Number,
  text: Schema.String,
});

export const PassageSchema: Schema.Codec<Passage> = Schema.Struct({
  reference: ReferenceSchema,
  verses: Schema.mutable(Schema.Array(VerseSchema)),
});

// Every error the core can return.
export const CoreError = Schema.Union([ParseError, RepoError, CacheError]);
export type CoreError = typeof CoreError.Type;
