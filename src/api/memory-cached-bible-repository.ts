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

type Key = `${string}|${string}|${number}`;
const keyOf = (t: TranslationId, b: BookId, c: number): Key => `${t}|${b}|${c}`;

export const makeMemoryCachedBibleRepository = (inner: BibleRepositoryShape) =>
  Effect.gen(function* () {
    const cache = yield* Cache.makeWith(
      (key: Key) => {
        const [t, b, c] = key.split("|") as [TranslationId, BookId, string];
        return inner.getChapter(t, b, Number(c));
      },
      {
        capacity: MEMORY_CACHE_CAPACITY,
        timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
      },
    );
    return {
      getChapter: (t, b, c) => Cache.get(cache, keyOf(t, b, c)),
    } satisfies BibleRepositoryShape;
  });
