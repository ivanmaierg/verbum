// Why: the headless core (opencode's "core" idea, plan §11). Every client —
// the CLI, the TUI, later an MCP server — drives verbum through this one
// service. Clients never import use cases, adapters or runtime wiring; this
// boundary is checked by src/core/import-rule.test.ts.

import { Context, Effect, Layer } from "effect";
import { BibleRepository } from "@/application/ports/bible-repository";
import { getPassage } from "@/application/get-passage";
import { getChapter } from "@/application/get-chapter";
import { pickVerseForDate } from "@/application/verse-pool";
import { VERSE_POOL } from "@/application/verse-pool-data";
import { ChapterCache } from "@/api/cached-bible-repository";
import { makeBookId } from "@/domain/book-id";
import type { CacheError, ParseError, RepoError } from "@/domain/errors";
import type { Passage } from "@/domain/passage";
import type { Reference } from "@/domain/reference";

export interface VerbumShape {
  // The verses `ref` asks for (a verse, a range, or a whole chapter).
  readonly readPassage: (ref: Reference) => Effect.Effect<Passage, RepoError>;
  // The whole chapter that holds `ref`, whatever its verse range.
  readonly readChapter: (ref: Reference) => Effect.Effect<Passage, RepoError>;
  // The verse of the day for `date` (same date → same verse).
  readonly verseOfTheDay: (date: Date) => Effect.Effect<Passage, ParseError | RepoError>;
  // Where the chapter cache lives, and a way to empty it.
  readonly cacheLocation: string;
  readonly clearCache: Effect.Effect<void, CacheError>;
}

export class Verbum extends Context.Service<Verbum, VerbumShape>()("verbum/Verbum") {}

export const makeVerbum = Effect.gen(function* () {
  const repo = yield* BibleRepository;
  const cache = yield* ChapterCache;
  const withRepo = Effect.provideService(BibleRepository, repo);

  const readPassage = (ref: Reference) => getPassage(ref).pipe(withRepo);
  const readChapter = (ref: Reference) => getChapter(ref).pipe(withRepo);

  const verseOfTheDay = (date: Date) =>
    Effect.gen(function* () {
      const entry = pickVerseForDate(date, VERSE_POOL);
      // A typo in the pool data lands here as an UnknownBook ParseError.
      const book = makeBookId(entry.usfm);
      if (!book.ok) return yield* Effect.fail(book.error);
      return yield* readPassage({
        book: book.value,
        chapter: entry.chapter,
        verses: { start: entry.verse, end: entry.verse },
      });
    });

  return {
    readPassage,
    readChapter,
    verseOfTheDay,
    cacheLocation: cache.location,
    clearCache: cache.clear,
  } satisfies VerbumShape;
});

// Verbum.layer needs the repository and the cache; AppLayer provides both.
export const VerbumLayer: Layer.Layer<Verbum, never, BibleRepository | ChapterCache> =
  Layer.effect(Verbum, makeVerbum);
