// Why: plan §11 (T3 Chat's "render from local memory"). A small in-memory
// layer above the disk cache makes a chapter read twice in one session free:
// no disk read, no JSON parse. Concurrent reads of one chapter share one
// lookup (the prefetch and a key press can ask at the same time). Failures
// are not kept, so the next read tries again.

import { Cache, Duration, Effect, Exit } from "effect";
import type { BibleRepositoryShape } from "@/application/ports/bible-repository";
import type { BookId } from "@/domain/book-id";
import type { TranslationId } from "@/domain/translations";

// Chapters are a few KB; 200 covers a long reading session.
export const MEMORY_CACHE_CAPACITY = 200;

// A JSON tuple: a string (so the Cache compares keys by value) that decodes
// back to the exact arguments, whatever characters the ids hold.
type Key = string;
const keyOf = (t: TranslationId, b: BookId, c: number): Key => JSON.stringify([t, b, c]);
const argsOf = (key: Key) => JSON.parse(key) as [TranslationId, BookId, number];

export const makeMemoryCachedBibleRepository = (inner: BibleRepositoryShape) =>
  Effect.gen(function* () {
    const cache = yield* Cache.makeWith(
      (key: Key) => inner.getChapter(...argsOf(key)),
      {
        capacity: MEMORY_CACHE_CAPACITY,
        timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
      },
    );
    // The translation list: one entry, same rules (kept on success only).
    const translations = yield* Cache.makeWith((_: "all") => inner.getTranslations(), {
      capacity: 1,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
    });
    return {
      getChapter: (t, b, c) => Cache.get(cache, keyOf(t, b, c)),
      getTranslations: () => Cache.get(translations, "all"),
      getBooks: inner.getBooks,
    } satisfies BibleRepositoryShape;
  });
