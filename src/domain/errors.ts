// Why: centralises the error types so every layer imports the exact variant it
// needs. Both unions are Schema tagged unions: plain data (safe to keep in UI
// state, encodable later) discriminated by `_tag`, matched exhaustively with
// `.match` or `Effect.catchTag` — ADR 0011.
// ParseError is pure input validation (returned inside a Result by the
// domain). RepoError is what the repository port fails with.

import { Schema } from "effect";

export const ParseError = Schema.TaggedUnion({
  EmptyInput: {},
  UnknownBook: { input: Schema.String },
  MalformedChapterVerse: { input: Schema.String },
  OutOfRange: { chapter: Schema.Number, max: Schema.Number },
});

export type ParseError = typeof ParseError.Type;

export type UnknownBookError = typeof ParseError.cases.UnknownBook.Type;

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

// CacheError — the chapter cache could not be cleared (`verbum cache clear`).
// Reads never fail on the cache: a cache problem is a miss.
export const CacheError = Schema.TaggedStruct("CacheError", { message: Schema.String });

export type CacheError = typeof CacheError.Type;

// SyncIncomplete — `verbum sync` finished but some chapters failed; running
// it again fetches only the missing ones.
export const SyncIncomplete = Schema.TaggedStruct("SyncIncomplete", {
  translationId: Schema.String,
  failed: Schema.Array(Schema.String),
});

export type SyncIncomplete = typeof SyncIncomplete.Type;

// PreferencesError — preferences.json exists but cannot be read, or cannot be
// written. The save is skipped; the file is never overwritten blind.
export const PreferencesError = Schema.TaggedStruct("PreferencesError", { message: Schema.String });

export type PreferencesError = typeof PreferencesError.Type;
