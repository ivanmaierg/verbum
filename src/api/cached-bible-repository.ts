// Why: ADR 0006 — chapters never change, so a lazy on-disk cache makes repeat
// reads instant and offline-friendly. It wraps any BibleRepository and stores
// chapters in a KeyValueStore. The application layer does not know it exists.
// A cache problem (unreadable, corrupt, unwritable) is a miss, never an error.

import { Context, Effect, Schema } from "effect";
import { KeyValueStore } from "effect/persistence";
import type { BibleRepositoryShape } from "@/application/ports/bible-repository";
import { CacheError } from "@/domain/errors";
import type { Chapter } from "@/domain/passage";
import type { BookId } from "@/domain/book-id";
import { isTranslationId, makeTranslationId, type TranslationId } from "@/domain/translations";
import { isInertText } from "@/domain/inert-text";

// Bump CACHE_VERSION when the adapter's parsing changes what a Chapter holds:
// entries written by older versions are then ignored and fetched again.
// 2: verses with { lineBreak } or { heading } items are kept. Version 1
// entries hold chapters with missing verses (Psalm 12 with 6 of 8).
// 3: a verse stores the spans of the words of Jesus (the red letter option).
export const CACHE_VERSION = 3;

export const cacheKey = (translationId: TranslationId, book: BookId, chapter: number): string =>
  `v${CACHE_VERSION}-${translationId}-${book}-${chapter}.json`;

const CachedChapter = Schema.Struct({
  verses: Schema.Array(
    Schema.Struct({
      number: Schema.Number,
      text: Schema.String,
      wordsOfJesus: Schema.optionalKey(Schema.Array(Schema.Struct({ start: Schema.Number, end: Schema.Number }))),
    }),
  ),
});

// The translation list changes rarely; it is cached like a chapter and
// refreshed by `verbum cache clear`.
export const TRANSLATIONS_KEY = `v${CACHE_VERSION}-translations.json`;

const CachedTranslations = Schema.Struct({
  translations: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      language: Schema.String,
      languageEnglishName: Schema.String,
      textDirection: Schema.Literals(["ltr", "rtl"]),
    }),
  ),
});

// An entry that holds a control code is not served (it reads as a miss and
// is fetched again): the adapter never writes one, so the file was written
// by an older verbum or changed by something else. Text with a control code
// must not reach the terminal.
const inertOrMiss = <A>(value: A, texts: (value: A) => ReadonlyArray<string>): Effect.Effect<A | undefined> =>
  Effect.succeed(texts(value).every(isInertText) ? value : undefined);

const decodeCachedTranslations = (raw: string) =>
  Effect.try(() => JSON.parse(raw) as unknown).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(CachedTranslations)),
    Effect.flatMap((list) =>
      inertOrMiss(list, (l) => l.translations.flatMap((t) => [t.id, t.name, t.language, t.languageEnglishName])),
    ),
  );

const decodeCached = (raw: string) =>
  Effect.try(() => JSON.parse(raw) as unknown).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(CachedChapter)),
    Effect.flatMap((chapter) => inertOrMiss(chapter, (c) => c.verses.map((v) => v.text))),
  );

export const makeCachedBibleRepository = (inner: BibleRepositoryShape) =>
  Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;

    const read = (key: string) =>
      store.get(key).pipe(
        Effect.flatMap((raw) => (raw === undefined ? Effect.succeed(undefined) : decodeCached(raw))),
        Effect.orElseSucceed(() => undefined),
      );

    // An empty chapter is never cached: it is more likely a parsing problem
    // than a real chapter, and a cached miss would hide it for good.
    const write = (key: string, chapter: Chapter) =>
      chapter.verses.length === 0
        ? Effect.void
        : store.set(key, JSON.stringify({ verses: chapter.verses })).pipe(Effect.ignore);

    const getChapter = (translationId: TranslationId, book: BookId, chapter: number) =>
      Effect.gen(function* () {
        // A cache key is a file name: an id of another shape never makes one.
        if (!isTranslationId(translationId)) return yield* inner.getChapter(translationId, book, chapter);
        const key = cacheKey(translationId, book, chapter);
        const hit = yield* read(key);
        if (hit !== undefined) {
          const cached: Chapter = { translationId, book, chapter, verses: [...hit.verses], source: "disk" };
          return cached;
        }
        const fresh = yield* inner.getChapter(translationId, book, chapter);
        yield* write(key, fresh);
        return fresh;
      });

    const getTranslations = () =>
      Effect.gen(function* () {
        const hit = yield* store.get(TRANSLATIONS_KEY).pipe(
          Effect.flatMap((raw) => (raw === undefined ? Effect.succeed(undefined) : decodeCachedTranslations(raw))),
          Effect.orElseSucceed(() => undefined),
        );
        // Entries with an id of another shape are dropped. A list with no
        // entry left is a miss: the list is fetched again.
        const usable = hit === undefined ? [] : hit.translations.filter((t) => isTranslationId(t.id));
        if (usable.length > 0) return usable.map((t) => ({ ...t, id: makeTranslationId(t.id) }));
        const fresh = yield* inner.getTranslations();
        if (fresh.length > 0) {
          yield* store.set(TRANSLATIONS_KEY, JSON.stringify({ translations: fresh })).pipe(Effect.ignore);
        }
        return fresh;
      });

    // The book list is one small request, needed only by `verbum sync`: not cached.
    return { getChapter, getTranslations, getBooks: inner.getBooks } satisfies BibleRepositoryShape;
  });

// ChapterCache — what `verbum cache clear` needs: where the cache lives and a
// way to empty it.
export class ChapterCache extends Context.Service<
  ChapterCache,
  {
    readonly location: string;
    readonly clear: Effect.Effect<void, CacheError>;
  }
>()("verbum/ChapterCache") {}

// isCacheEntry — a name verbum writes into the cache folder, for any
// CACHE_VERSION: the translation list (v<n>-translations.json) or a chapter
// (v<n>-<translation id>-<book id>-<chapter>.json, as cacheKey builds it). The
// folder can be one that other programs use too ($VERBUM_CACHE_DIR=~/.cache),
// so clearing removes these names and nothing else. The store's own `clear`
// deletes the whole folder.
const CACHE_ENTRY = /^v[0-9]+-(translations|[A-Za-z0-9_-]{1,64}-[A-Z0-9]{3}-[0-9]+)\.json$/;
export const isCacheEntry = (name: string): boolean => CACHE_ENTRY.test(name);

export const makeChapterCache = (location: string) =>
  Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;
    return {
      location,
      clear: store.keys.pipe(
        Effect.flatMap((keys) => Effect.forEach(keys.filter(isCacheEntry), (key) => store.remove(key), { discard: true })),
        Effect.mapError((e) => CacheError.make({ message: e.message })),
      ),
    };
  });
