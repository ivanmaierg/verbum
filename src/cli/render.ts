// Why: formatting belongs in the CLI layer so that a future TUI can render the
// same error unions with colors and layout — ADR-DESIGN-3. Domain stays pure.
// All functions are pure (string → string); no IO in this file.

import { ParseError, RepoError } from "@/domain/errors";
import type { Passage } from "@/domain/passage";
import { error, isColorEnabled } from "./ansi";

// formatParseError / formatRepoError return plain text; the public wrappers
// apply the color gate. `match` is exhaustive: a new variant is a compile
// error here — R5, REQ-11. The UnknownBook message MUST name the token (SCN-3).
const formatParseError = ParseError.match({
  EmptyInput: () => "Error: reference cannot be empty. Try: verbum john 3:16",
  UnknownBook: (err) =>
    `Error: unknown book "${err.input}". Try a book name like "john" or "genesis".`,
  MalformedChapterVerse: (err) =>
    `Error: malformed chapter:verse "${err.input}". Expected format: <book> <chapter>:<verse> (e.g. john 3:16)`,
  OutOfRange: (err) => `Error: chapter ${err.chapter} exceeds maximum ${err.max} for this book.`,
});

const formatRepoError = RepoError.match({
  NetworkError: (err) => `Error: network failure — ${err.message}`,
  SchemaMismatch: (err) => `Error: unexpected API response — ${err.details}`,
  TranslationNotFound: (err) => `Error: translation "${err.id}" not found.`,
  BookNotFound: (err) => `Error: book "${err.id}" not found in this translation.`,
  ChapterNotFound: (err) => `Error: chapter ${err.chapter} not found.`,
  VerseNotFound: () => "Error: verse not found in this chapter.",
});

export function renderParseError(err: ParseError): string {
  return error(formatParseError(err), isColorEnabled(process.stderr));
}

export function renderRepoError(err: RepoError): string {
  return error(formatRepoError(err), isColorEnabled(process.stderr));
}

export function renderPassage(passage: Passage): string {
  // text token is identity in v1 (spec I12). No wrap. isColorEnabled call kept so the
  // infrastructure is exercised and future reference-label wrapping is a one-liner.
  const _enabled = isColorEnabled(process.stdout);
  void _enabled;
  return passage.verses.map((v) => v.text).join("\n");
}
