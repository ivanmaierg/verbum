// Why: centralises the error types so every layer imports the exact variant it
// needs. ParseError is pure input validation (a `kind` union returned inside a
// Result). RepoError is what an Effect program fails with: a Schema tagged
// union, so it is plain data (safe to keep in UI state, encodable later) and
// matches with `_tag` (Effect.catchTag, RepoError.match) — ADR 0011.

import { Schema } from "effect";

export type UnknownBookError = { kind: "unknown_book"; input: string };

export type ParseError =
  | { kind: "empty_input" }
  | { kind: "unknown_book"; input: string }
  | { kind: "malformed_chapter_verse"; input: string }
  | { kind: "out_of_range"; chapter: number; max: number };

export const RepoError = Schema.TaggedUnion({
  NetworkError: { message: Schema.String },
  SchemaMismatch: { details: Schema.String },
  TranslationNotFound: { id: Schema.String },
  BookNotFound: { id: Schema.String },
  ChapterNotFound: { chapter: Schema.Number },
  VerseNotFound: {},
});

export type RepoError = typeof RepoError.Type;

export const NetworkError = RepoError.cases.NetworkError;
export const SchemaMismatch = RepoError.cases.SchemaMismatch;
export const ChapterNotFound = RepoError.cases.ChapterNotFound;
export const VerseNotFound = RepoError.cases.VerseNotFound;
