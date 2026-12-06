// Why: formatting belongs in the CLI layer so that a future TUI can render the
// same error unions with colors and layout — ADR-DESIGN-3. Domain stays pure.
// All functions are pure (string → string); no IO in this file.

import { ParseError, RepoError, type CacheError, type SyncIncomplete } from "@/domain/errors";
import type { Passage } from "@/domain/passage";
import type { Reference } from "@/domain/reference";
import { displayNameFor } from "@/domain/book-suggestions";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";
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

export function renderCacheError(err: CacheError): string {
  return error(`Error: could not clear the chapter cache — ${err.message}`, isColorEnabled(process.stderr));
}

export function renderSyncIncomplete(err: SyncIncomplete): string {
  const sample = err.failed.slice(0, 5).join(", ") + (err.failed.length > 5 ? ", …" : "");
  return error(
    `Error: ${err.failed.length} chapters of ${err.translationId} could not be downloaded (${sample}). Run verbum sync ${err.translationId} again to retry them.`,
    isColorEnabled(process.stderr),
  );
}

// renderSyncProgress — the one-line progress shown on a TTY during a sync.
export function renderSyncProgress(translationId: string, done: number, total: number): string {
  return `\r  syncing ${translationId}: ${done}/${total} chapters`;
}

export function renderSyncDone(translationId: string, chapters: number, skippedBooks: ReadonlyArray<string>): string {
  const skipped =
    skippedBooks.length === 0
      ? ""
      : ` Skipped ${skippedBooks.length} books verbum cannot open yet (${skippedBooks.join(", ")}).`;
  return `Synced ${translationId}: ${chapters} chapters ready for offline reading.${skipped}`;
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

export type OutputFormat = "text" | "json" | "markdown";

// formatReference — "John 3:16", "John 3:16-18", or "John 3" for a whole
// chapter (parseReference encodes that as end = MAX_SAFE_INTEGER).
export function formatReference(ref: Reference): string {
  const head = `${displayNameFor(ref.book)} ${ref.chapter}`;
  const { start, end } = ref.verses;
  if (end === Number.MAX_SAFE_INTEGER) return head;
  return start === end ? `${head}:${start}` : `${head}:${start}-${end}`;
}

// renderPassageAs — the --format output. `text` is renderPassage unchanged.
// The translation is the default one until translations are selectable.
export function renderPassageAs(passage: Passage, format: OutputFormat): string {
  const label = formatReference(passage.reference);
  switch (format) {
    case "text":
      return renderPassage(passage);
    case "json":
      return JSON.stringify({
        reference: label,
        translation: DEFAULT_TRANSLATION_ID,
        book: passage.reference.book,
        chapter: passage.reference.chapter,
        verses: passage.verses.map((v) => ({ number: v.number, text: v.text })),
      });
    case "markdown": {
      const numbered = passage.verses.length > 1;
      const lines = passage.verses.map((v) =>
        numbered ? `> **${v.number}** ${v.text}` : `> ${v.text}`,
      );
      return [...lines, ">", `> — ${label} (${DEFAULT_TRANSLATION_ID})`].join("\n");
    }
  }
}
