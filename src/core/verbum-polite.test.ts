// verbum is a guest of a free API. A sync limits how many requests run at
// once and pauses between them; the prefetch of neighbor chapters runs one
// request at a time and stops when the reader moves on.

import { describe, it, expect } from "bun:test";
import { Deferred, Effect, Layer } from "effect";
import {
  PREFETCH_TIMEOUT_MS,
  SYNC_CONCURRENCY,
  SYNC_PAUSE_MS,
  Verbum,
  makeVerbumWith,
  type VerbumOptions,
  type VerbumShape,
} from "@/core/verbum";
import { memoryPreferencesStoreLayer } from "@/api/json-preferences-store";
import type { BibleRepositoryShape, BookRange } from "@/application/ports/bible-repository";
import { makeBookId } from "@/domain/book-id";
import { NetworkError } from "@/domain/errors";
import type { Chapter } from "@/domain/passage";
import { makeTranslationId } from "@/domain/translations";
import { noCacheLayer, stubRepositoryLayer } from "@/testing/stub-layers";

const jhn = (() => {
  const r = makeBookId("JHN");
  if (!r.ok) throw new Error("test setup");
  return r.value;
})();
const kjv = makeTranslationId("KJV");
const at = (chapter: number) => ({ book: jhn, chapter, verses: { start: 1, end: 1 } });

const withVerbum = <A>(
  getChapter: BibleRepositoryShape["getChapter"],
  use: (v: VerbumShape) => Effect.Effect<A, unknown>,
  options: VerbumOptions = {},
  books: ReadonlyArray<BookRange> = [],
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* use(yield* Verbum);
    }).pipe(
      Effect.provide(
        Layer.effect(Verbum, makeVerbumWith(options)).pipe(
          Layer.provide(
            Layer.mergeAll(
              stubRepositoryLayer(getChapter, () => Effect.succeed([]), () => Effect.succeed(books)),
              noCacheLayer,
              memoryPreferencesStoreLayer(),
            ),
          ),
        ),
      ),
    ),
  );

// Waits (up to 2 s) until `done` is true, then a little longer, so a stray
// extra request would show up too. No test depends on a fixed sleep.
const settle = (done: () => boolean) =>
  Effect.gen(function* () {
    for (let i = 0; i < 400 && !done(); i++) yield* Effect.sleep("5 millis");
    yield* Effect.sleep("40 millis");
  });

const chapterFrom = (source: Chapter["source"], chapter: number): Chapter => ({
  translationId: kjv,
  book: jhn,
  chapter,
  verses: [{ number: 1, text: "x" }],
  ...(source === undefined ? {} : { source }),
});

describe("verbum sync is polite to the API", () => {
  // John: 21 chapters.
  const john: BookRange[] = [{ id: "JHN", firstChapter: 1, lastChapter: 21 }];

  it(`runs at most ${SYNC_CONCURRENCY} requests at once`, async () => {
    expect(SYNC_CONCURRENCY).toBe(4);
    let inFlight = 0;
    let most = 0;
    await withVerbum(
      (_t, _b, chapter) =>
        Effect.gen(function* () {
          most = Math.max(most, ++inFlight);
          yield* Effect.sleep("5 millis");
          inFlight--;
          return chapterFrom("network", chapter);
        }),
      (v) => v.syncTranslation(kjv, () => Effect.void),
      { pause: () => Effect.void },
      john,
    );
    expect(most).toBe(SYNC_CONCURRENCY);
  });

  it("pauses after every chapter that came from the network, and after a failure", async () => {
    expect(SYNC_PAUSE_MS).toBe(250);
    const pauses: number[] = [];
    const report = await withVerbum(
      (_t, _b, chapter) =>
        chapter === 5 ? Effect.fail(NetworkError.make({ message: "down" })) : Effect.succeed(chapterFrom("network", chapter)),
      (v) => v.syncTranslation(kjv, () => Effect.void),
      { pause: (ms) => Effect.sync(() => void pauses.push(ms)) },
      john,
    );
    expect(report.failed).toEqual(["JHN 5"]);
    expect(pauses).toEqual(Array.from({ length: 21 }, () => SYNC_PAUSE_MS));
  });

  it("pauses after a chapter whose source is not known (it is treated as a request)", async () => {
    const pauses: number[] = [];
    await withVerbum(
      (_t, _b, chapter) => Effect.succeed(chapterFrom(undefined, chapter)),
      (v) => v.syncTranslation(kjv, () => Effect.void),
      { pause: (ms) => Effect.sync(() => void pauses.push(ms)) },
      john,
    );
    expect(pauses).toHaveLength(21);
  });

  it("does not pause after a chapter that was already in the cache", async () => {
    const pauses: number[] = [];
    await withVerbum(
      (_t, _b, chapter) => Effect.succeed(chapterFrom(chapter % 2 === 0 ? "disk" : "memory", chapter)),
      (v) => v.syncTranslation(kjv, () => Effect.void),
      { pause: (ms) => Effect.sync(() => void pauses.push(ms)) },
      john,
    );
    expect(pauses).toEqual([]);
  });
});

describe("the prefetch of neighbor chapters stays bounded", () => {
  it("asks for one neighbor at a time, never both at once", async () => {
    let inFlight = 0;
    let most = 0;
    const asked: number[] = [];
    await withVerbum(
      (_t, _b, chapter) =>
        Effect.gen(function* () {
          asked.push(chapter);
          most = Math.max(most, ++inFlight);
          yield* Effect.sleep("10 millis");
          inFlight--;
          return chapterFrom("network", chapter);
        }),
      (v) =>
        Effect.gen(function* () {
          yield* v.readChapter(at(3), kjv);
          yield* settle(() => asked.length >= 3 && inFlight === 0);
        }),
    );
    expect(asked).toEqual([3, 2, 4]);
    expect(most).toBe(1);
  });

  it("stops when the reader moves on: a neighbor of the chapter the reader left is not asked for", async () => {
    const asked: number[] = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        return yield* Effect.promise(() =>
          withVerbum(
            (_t, _b, chapter) =>
              Effect.suspend(() => {
                asked.push(chapter);
                const answer = Effect.succeed(chapterFrom("network", chapter));
                // Chapter 2 (the first neighbor of chapter 3) waits at the gate.
                return chapter === 2 ? Deferred.await(gate).pipe(Effect.andThen(answer)) : answer;
              }),
            (v) =>
              Effect.gen(function* () {
                yield* v.readChapter(at(3), kjv); // the prefetch asks for 2 and waits
                yield* settle(() => asked.includes(2));
                yield* v.readChapter(at(10), kjv); // the reader moves on
                yield* Deferred.succeed(gate, undefined);
                yield* settle(() => asked.includes(9) && asked.includes(11));
              }),
          ),
        );
      }),
    );
    // 4 is the other neighbor of 3: the reader left, so it is never asked for.
    expect(asked).not.toContain(4);
    expect(asked).toEqual([3, 2, 10, 9, 11]);
  });

  it("holding the next-chapter key does not pile up requests: one prefetch request in flight at most", async () => {
    let prefetchInFlight = 0;
    let most = 0;
    const asked: number[] = [];
    const reads = new Set<number>();
    await withVerbum(
      (_t, _b, chapter) =>
        Effect.gen(function* () {
          asked.push(chapter);
          const isRead = reads.has(chapter);
          if (!isRead) most = Math.max(most, ++prefetchInFlight);
          yield* Effect.sleep("15 millis");
          if (!isRead) prefetchInFlight--;
          return chapterFrom("network", chapter);
        }),
      (v) =>
        Effect.gen(function* () {
          for (const chapter of [3, 6, 9, 12, 15, 18]) {
            reads.add(chapter);
            yield* v.readChapter(at(chapter), kjv);
          }
          yield* settle(() => asked.includes(17) && asked.includes(19) && prefetchInFlight === 0);
        }),
    );
    expect(most).toBe(1);
  });

  it("a prefetch request that gets no answer gives up, so the next prefetch can run", async () => {
    expect(PREFETCH_TIMEOUT_MS).toBe(20_000);
    const asked: number[] = [];
    await Effect.runPromise(
      Effect.promise(() =>
        withVerbum(
          (_t, _b, chapter) =>
            Effect.suspend(() => {
              asked.push(chapter);
              // Chapter 2 never answers.
              return chapter === 2 ? Effect.never : Effect.succeed(chapterFrom("network", chapter));
            }),
          (v) =>
            Effect.gen(function* () {
              yield* v.readChapter(at(3), kjv); // the prefetch asks for 2: no answer
              yield* settle(() => asked.includes(2));
              yield* v.readChapter(at(10), kjv);
              yield* settle(() => asked.includes(9) && asked.includes(11));
            }),
          { prefetchTimeoutMs: 30 },
        ),
      ),
    );
    expect(asked).toContain(9);
    expect(asked).toContain(11);
  });
});
