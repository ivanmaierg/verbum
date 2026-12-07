import { describe, it, expect } from "bun:test";
import { Deferred, Effect, Fiber } from "effect";
import { makeMemoryCachedBibleRepository } from "@/api/memory-cached-bible-repository";
import type { BibleRepositoryShape } from "@/application/ports/bible-repository";
import { makeBookId } from "@/domain/book-id";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";
import { NetworkError, type RepoError } from "@/domain/errors";
import type { Chapter } from "@/domain/passage";

const jhn = (() => {
  const r = makeBookId("JHN");
  if (!r.ok) throw new Error("test setup");
  return r.value;
})();

const chapterOf = (chapter: number): Chapter => ({
  translationId: DEFAULT_TRANSLATION_ID,
  book: jhn,
  chapter,
  verses: [{ number: 1, text: `JHN ${chapter}:1` }],
});

function countingRepo(answer: (chapter: number) => Effect.Effect<Chapter, RepoError>) {
  const calls: number[] = [];
  const repo: BibleRepositoryShape = {
    getTranslations: () => Effect.succeed([]),
    getBooks: () => Effect.succeed([]),
    getChapter: (_t, _b, chapter) =>
      Effect.suspend(() => {
        calls.push(chapter);
        return answer(chapter);
      }),
  };
  return { repo, calls };
}

const read = (repo: BibleRepositoryShape, chapter: number) =>
  repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, chapter);

describe("makeMemoryCachedBibleRepository", () => {
  it("a chapter read twice reaches the inner repository once", async () => {
    const inner = countingRepo((c) => Effect.succeed(chapterOf(c)));
    const [a, b] = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeMemoryCachedBibleRepository(inner.repo);
        return [yield* read(repo, 3), yield* read(repo, 3)] as const;
      }),
    );
    expect(a).toEqual(chapterOf(3));
    // The second read is the copy held in memory: it says so.
    expect(b).toEqual({ ...chapterOf(3), source: "memory" });
    expect(inner.calls).toEqual([3]);
  });

  it("ids with any characters round-trip through the key (no delimiter clash)", async () => {
    const seen: unknown[] = [];
    const inner: BibleRepositoryShape = {
      getTranslations: () => Effect.succeed([]),
      getBooks: () => Effect.succeed([]),
      getChapter: (t, b, c) =>
        Effect.sync(() => {
          seen.push([t, b, c]);
          return { ...chapterOf(c), translationId: t };
        }),
    };
    const odd = "A|B\"x" as typeof DEFAULT_TRANSLATION_ID;
    await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeMemoryCachedBibleRepository(inner);
        yield* repo.getChapter(odd, jhn, 3);
      }),
    );
    expect(seen).toEqual([[odd, jhn, 3]]);
  });

  it("different chapters are different entries", async () => {
    const inner = countingRepo((c) => Effect.succeed(chapterOf(c)));
    await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeMemoryCachedBibleRepository(inner.repo);
        yield* read(repo, 3);
        yield* read(repo, 4);
      }),
    );
    expect(inner.calls).toEqual([3, 4]);
  });

  it("a failure is not kept: the next read tries again", async () => {
    let attempt = 0;
    const inner = countingRepo((c) =>
      attempt++ === 0 ? Effect.fail(NetworkError.make({ message: "down" })) : Effect.succeed(chapterOf(c)),
    );
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeMemoryCachedBibleRepository(inner.repo);
        const first = yield* Effect.flip(read(repo, 3));
        const second = yield* read(repo, 3);
        return { first, second };
      }),
    );
    expect(result.first).toEqual(NetworkError.make({ message: "down" }));
    expect(result.second).toEqual(chapterOf(3));
    expect(inner.calls).toEqual([3, 3]);
  });

  it("concurrent reads of one chapter share one lookup", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const inner = countingRepo((c) => Deferred.await(gate).pipe(Effect.as(chapterOf(c))));
        const repo = yield* makeMemoryCachedBibleRepository(inner.repo);
        const both = yield* Effect.all([read(repo, 3), read(repo, 3)], { concurrency: 2 }).pipe(
          Effect.forkChild,
        );
        yield* Effect.sleep("10 millis");
        yield* Deferred.succeed(gate, undefined);
        yield* Fiber.join(both);
        return inner.calls;
      }),
    );
    expect(result).toEqual([3]);
  });
});
