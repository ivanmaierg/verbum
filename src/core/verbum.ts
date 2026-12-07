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
import { PreferencesStore, type Session } from "@/application/ports/preferences-store";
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

// Parallel chapter requests during a sync: fast, and polite to a free API.
export const SYNC_CONCURRENCY = 8;

export class Verbum extends Context.Service<Verbum, VerbumShape>()("verbum/Verbum") {}

export const makeVerbum = Effect.gen(function* () {
  const repo = yield* BibleRepository;
  const cache = yield* ChapterCache;
  const preferences = yield* PreferencesStore;
  // Prefetch fibers belong to the core's scope: they end when the app ends.
  const scope = yield* Effect.scope;
  const withRepo = Effect.provideService(BibleRepository, repo);

  // prefetchNeighbors — warm chapter − 1 and + 1 (inside the book) through the
  // repository chain (memory → disk → network). Fire and forget: errors are
  // ignored, the caller never waits.
  const prefetchNeighbors = (ref: Reference, translationId: TranslationId) => {
    const last = chaptersForBook(ref.book);
    const neighbors = [ref.chapter - 1, ref.chapter + 1].filter((c) => c >= 1 && c <= last);
    return Effect.forEach(
      neighbors,
      (chapter) => Effect.ignore(repo.getChapter(translationId, ref.book, chapter)),
      { concurrency: "unbounded", discard: true },
    ).pipe(Effect.forkIn(scope), Effect.asVoid);
  };

  const readPassage = (ref: Reference) => getPassage(ref).pipe(withRepo);
  const readChapter = (ref: Reference, translationId: TranslationId = DEFAULT_TRANSLATION_ID) =>
    getChapter(ref, translationId).pipe(
      withRepo,
      Effect.tap(() => prefetchNeighbors(ref, translationId)),
    );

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
            Effect.catch((error) =>
              Effect.sync(() =>
                error._tag === "ChapterNotFound" ? void absent++ : void failed.push(`${book} ${chapter}`),
              ),
            ),
            Effect.andThen(Effect.suspend(() => onProgress(++done, total))),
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
    cacheLocation: cache.location,
    clearCache: cache.clear,
  } satisfies VerbumShape;
});

// VerbumLayer needs the repository, the cache and the preferences store;
// AppLayer provides them.
export const VerbumLayer: Layer.Layer<Verbum, never, BibleRepository | ChapterCache | PreferencesStore> =
  Layer.effect(Verbum, makeVerbum);
