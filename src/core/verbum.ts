// Why: the headless core (opencode's "core" idea, plan §11). Every client —
// the CLI, the TUI, later an MCP server — drives verbum through this one
// service. Clients never import use cases, adapters or runtime wiring; this
// boundary is checked by src/core/import-rule.test.ts.

import { Context, Effect, Layer, Semaphore } from "effect";
import { BibleRepository } from "@/application/ports/bible-repository";
import { getPassage } from "@/application/get-passage";
import { getChapter } from "@/application/get-chapter";
import { pickVerseForDate } from "@/application/verse-pool";
import { VERSE_POOL } from "@/application/verse-pool-data";
import { ChapterCache } from "@/api/cached-bible-repository";
import { PreferencesStore, type Session, type ThemeChoice } from "@/application/ports/preferences-store";
import { makeBookId } from "@/domain/book-id";
import { chaptersForBook } from "@/domain/book-chapters";
import {
  DEFAULT_TRANSLATION_ID,
  makeTranslationId,
  type Translation,
  type TranslationId,
} from "@/domain/translations";
import type { CacheError, ParseError, PreferencesError, RepoError } from "@/domain/errors";
import type { Passage } from "@/domain/passage";
import type { Reference } from "@/domain/reference";

export interface VerbumShape {
  // The verses `ref` asks for (a verse, a range, or a whole chapter).
  readonly readPassage: (ref: Reference) => Effect.Effect<Passage, RepoError>;
  // The whole chapter that holds `ref`, whatever its verse range. It also
  // warms the chapters before and after in the background (plan §11: instant
  // n / p), so a reader that pages through a book rarely waits.
  readonly readChapter: (
    ref: Reference,
    translationId?: TranslationId,
  ) => Effect.Effect<Passage, RepoError>;
  // Every translation the source offers (cached), sorted by language then name.
  readonly listTranslations: Effect.Effect<ReadonlyArray<Translation>, RepoError>;
  // The verse of the day for `date` (same date → same verse).
  readonly verseOfTheDay: (date: Date) => Effect.Effect<Passage, ParseError | RepoError>;
  // The reading session to resume (Ivan, option B), and a way to save it.
  // A missing or unreadable session is undefined. Saving fails with
  // PreferencesError when the file exists but cannot be read (it is left as
  // it is) or cannot be written; clients may ignore it.
  readonly lastSession: Effect.Effect<Session | undefined>;
  readonly rememberSession: (session: Session) => Effect.Effect<void, PreferencesError>;
  // The favorite translations (roadmap v1), shown first in the picker, and a
  // way to add or remove one (a change, not the whole list, so another verbum
  // process is not erased). Unreadable favorites are an empty list; saving
  // fails like rememberSession.
  readonly favoriteTranslations: Effect.Effect<ReadonlyArray<TranslationId>>;
  readonly setFavoriteTranslation: (id: TranslationId, favorite: boolean) => Effect.Effect<void, PreferencesError>;
  // The red letter option: the words of Jesus in the rubric color. Off by
  // default. Saving fails like rememberSession.
  readonly redLetter: Effect.Effect<boolean>;
  readonly setRedLetter: (on: boolean) => Effect.Effect<void, PreferencesError>;
  // The saved theme choice (ADR 0012), or undefined when there is none: the
  // TUI then uses its default. Saving fails like rememberSession.
  readonly theme: Effect.Effect<ThemeChoice | undefined>;
  readonly setTheme: (theme: ThemeChoice) => Effect.Effect<void, PreferencesError>;
  // Downloads every chapter of a translation into the cache, for offline
  // reading (Ivan, 2026-12-06). Resumable: cached chapters cost nothing.
  // A chapter that fails is counted, not fatal; an unknown translation fails.
  readonly syncTranslation: (
    translationId: TranslationId,
    onProgress: (done: number, total: number) => Effect.Effect<void>,
  ) => Effect.Effect<SyncReport, RepoError>;
  // Where the chapter cache lives, and a way to empty it.
  readonly cacheLocation: string;
  readonly clearCache: Effect.Effect<void, CacheError>;
}

export interface SyncReport {
  // Chapters now in the cache.
  readonly chapters: number;
  // Chapters in a book's range that the translation does not have (partial
  // translations list ranges with gaps): not an error.
  readonly absent: number;
  readonly failed: ReadonlyArray<string>;
  // Books the source has that verbum cannot open yet (deuterocanon).
  readonly skippedBooks: ReadonlyArray<string>;
}

// A sync downloads about 1,189 chapters from a free API that belongs to
// someone else. At most SYNC_CONCURRENCY requests run at once, and each of
// them is followed by a pause of SYNC_PAUSE_MS before the same worker sends
// the next one: about 10 requests per second in practice, never a burst.
// A chapter that the cache says it held ("memory" or "disk") costs no
// request and no pause; every other answer is treated as a request.
export const SYNC_CONCURRENCY = 4;
export const SYNC_PAUSE_MS = 250;

// A prefetch request that gets no answer gives up after this long, so it
// cannot hold the prefetch lock for good.
export const PREFETCH_TIMEOUT_MS = 20_000;

export interface VerbumOptions {
  // For tests: how the sync waits between requests, and how long a prefetch
  // request may take.
  readonly pause?: (ms: number) => Effect.Effect<void>;
  readonly prefetchTimeoutMs?: number;
}

export class Verbum extends Context.Service<Verbum, VerbumShape>()("verbum/Verbum") {}

export const makeVerbumWith = (options: VerbumOptions = {}) => Effect.gen(function* () {
  const pause = options.pause ?? ((ms: number) => Effect.sleep(ms));
  const prefetchTimeout = options.prefetchTimeoutMs ?? PREFETCH_TIMEOUT_MS;
  const repo = yield* BibleRepository;
  const cache = yield* ChapterCache;
  const preferences = yield* PreferencesStore;
  // Prefetch fibers belong to the core's scope: they end when the app ends.
  const scope = yield* Effect.scope;
  const withRepo = Effect.provideService(BibleRepository, repo);

  // The prefetch stays bounded. Every readChapter is a new "read": `reads`
  // counts them. A prefetch belongs to the read that started it, and it asks
  // for a neighbor only while that read is still the latest one. One lock
  // holds every prefetch request, so at most one runs at a time, whatever
  // the reader does (a reader that holds the next-chapter key starts many
  // reads; the prefetches of the reads it left never send a request).
  let reads = 0;
  const prefetchLock = yield* Semaphore.make(1);

  // prefetchNeighbors — warm chapter − 1 and + 1 (inside the book) through the
  // repository chain (memory → disk → network), one after the other. Fire and
  // forget: errors are ignored, the caller never waits. A request that is
  // already on its way is not stopped (the reader often moved to that very
  // chapter and shares the lookup); the next one is not started.
  const prefetchNeighbors = (ref: Reference, translationId: TranslationId, read: number) => {
    const last = chaptersForBook(ref.book);
    const neighbors = [ref.chapter - 1, ref.chapter + 1].filter((c) => c >= 1 && c <= last);
    return Effect.forEach(
      neighbors,
      (chapter) =>
        prefetchLock.withPermits(1)(
          Effect.suspend(() =>
            read === reads
              ? Effect.ignore(Effect.timeout(repo.getChapter(translationId, ref.book, chapter), prefetchTimeout))
              : Effect.void,
          ),
        ),
      { concurrency: 1, discard: true },
    ).pipe(Effect.forkIn(scope), Effect.asVoid);
  };

  const readPassage = (ref: Reference) => getPassage(ref).pipe(withRepo);
  const readChapter = (ref: Reference, translationId: TranslationId = DEFAULT_TRANSLATION_ID) =>
    Effect.suspend(() => {
      const read = ++reads;
      return getChapter(ref, translationId).pipe(
        withRepo,
        Effect.tap(() => prefetchNeighbors(ref, translationId, read)),
      );
    });

  const syncTranslation = (
    translationId: TranslationId,
    onProgress: (done: number, total: number) => Effect.Effect<void>,
  ) =>
    Effect.gen(function* () {
      const books = yield* repo.getBooks(translationId);
      const known = books.flatMap((b) => {
        const id = makeBookId(b.id);
        return id.ok ? [{ book: id.value, first: b.firstChapter, last: b.lastChapter }] : [];
      });
      const skippedBooks = books.filter((b) => !makeBookId(b.id).ok).map((b) => b.id);
      const chapters = known.flatMap(({ book, first, last }) =>
        Array.from({ length: last - first + 1 }, (_, i) => ({ book, chapter: first + i })),
      );
      const total = chapters.length;
      let done = 0;
      let absent = 0;
      const failed: string[] = [];
      yield* onProgress(0, total);
      yield* Effect.forEach(
        chapters,
        ({ book, chapter }) =>
          repo.getChapter(translationId, book, chapter).pipe(
            // A chapter cost a request unless the cache says it held it; a
            // failure cost one too.
            Effect.map((fetched) => fetched.source !== "memory" && fetched.source !== "disk"),
            Effect.catch((error) =>
              Effect.sync(() => {
                if (error._tag === "ChapterNotFound") absent++;
                else failed.push(`${book} ${chapter}`);
                return true;
              }),
            ),
            Effect.tap(() => Effect.suspend(() => onProgress(++done, total))),
            Effect.flatMap((requested) => (requested ? pause(SYNC_PAUSE_MS) : Effect.void)),
          ),
        { concurrency: SYNC_CONCURRENCY, discard: true },
      );
      return {
        chapters: total - absent - failed.length,
        absent,
        failed: failed.sort(),
        skippedBooks,
      } satisfies SyncReport;
    });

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
    listTranslations: Effect.suspend(() => repo.getTranslations()),
    verseOfTheDay,
    syncTranslation,
    lastSession: preferences.loadSession,
    rememberSession: preferences.saveSession,
    favoriteTranslations: Effect.map(preferences.loadFavorites, (ids) => ids.map(makeTranslationId)),
    setFavoriteTranslation: preferences.setFavorite,
    redLetter: preferences.loadRedLetter,
    setRedLetter: preferences.setRedLetter,
    theme: preferences.loadTheme,
    setTheme: preferences.setTheme,
    cacheLocation: cache.location,
    clearCache: cache.clear,
  } satisfies VerbumShape;
});

export const makeVerbum = makeVerbumWith();

// VerbumLayer needs the repository, the cache and the preferences store;
// AppLayer provides them.
export const VerbumLayer: Layer.Layer<Verbum, never, BibleRepository | ChapterCache | PreferencesStore> =
  Layer.effect(Verbum, makeVerbum);
