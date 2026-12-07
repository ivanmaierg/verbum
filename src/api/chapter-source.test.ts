// Why: every chapter says where this copy came from (memory, disk, network).
// The TUI's status line shows it as the cache tier.

import { describe, it, expect } from "bun:test";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import { makeCachedBibleRepository } from "@/api/cached-bible-repository";
import { makeMemoryCachedBibleRepository } from "@/api/memory-cached-bible-repository";
import { HelloAoBibleRepositoryLayer } from "@/api/hello-ao-bible-repository";
import { BibleRepository, type BibleRepositoryShape } from "@/application/ports/bible-repository";
import { getChapter } from "@/application/get-chapter";
import { makeBookId } from "@/domain/book-id";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";
import type { Chapter } from "@/domain/passage";
import { jsonResponse, stubFetch } from "@/testing/stub-layers";
import fixtureJson from "@/api/__fixtures__/john-3-bsb.json" with { type: "json" };

const jhn = (() => {
  const r = makeBookId("JHN");
  if (!r.ok) throw new Error("test setup");
  return r.value;
})();

const fromNetwork: Chapter = {
  translationId: DEFAULT_TRANSLATION_ID,
  book: jhn,
  chapter: 3,
  verses: [{ number: 16, text: "For God so loved the world" }],
  source: "network",
};

const innerOf = (answer: Effect.Effect<Chapter>): BibleRepositoryShape => ({
  getTranslations: () => Effect.succeed([]),
  getBooks: () => Effect.succeed([]),
  getChapter: () => answer,
});

const read = (repo: BibleRepositoryShape) => repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);

describe("chapter source", () => {
  it("the HTTP adapter marks a chapter as from the network", async () => {
    const fetch = stubFetch(() => jsonResponse(fixtureJson));
    const chapter = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* BibleRepository;
        return yield* read(repo);
      }).pipe(Effect.provide(HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer)))),
    );
    expect(chapter.source).toBe("network");
  });

  it("the disk cache passes the first read through and marks the second as from disk", async () => {
    const [first, second] = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeCachedBibleRepository(innerOf(Effect.succeed(fromNetwork)));
        return [yield* read(repo), yield* read(repo)] as const;
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(first.source).toBe("network");
    expect(second.source).toBe("disk");
    expect(second.verses).toEqual(fromNetwork.verses);
  });

  it("the memory cache passes the first read through and marks the second as from memory", async () => {
    const [first, second] = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeMemoryCachedBibleRepository(innerOf(Effect.succeed({ ...fromNetwork, source: "disk" as const })));
        return [yield* read(repo), yield* read(repo)] as const;
      }),
    );
    expect(first.source).toBe("disk");
    expect(second.source).toBe("memory");
  });

  it("a read that joins a load still in flight reports where that load came from", async () => {
    const sources = await Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const repo = yield* makeMemoryCachedBibleRepository(
          innerOf(Deferred.await(gate).pipe(Effect.as(fromNetwork))),
        );
        const a = yield* Effect.forkChild(read(repo));
        const b = yield* Effect.forkChild(read(repo));
        yield* Effect.sleep("10 millis");
        yield* Deferred.succeed(gate, undefined);
        return [(yield* Fiber.join(a)).source, (yield* Fiber.join(b)).source];
      }),
    );
    expect(sources).toEqual(["network", "network"]);
  });

  it("the use case carries the source into the passage", async () => {
    const passage = await Effect.runPromise(
      getChapter({ book: jhn, chapter: 3, verses: { start: 1, end: 1 } }).pipe(
        Effect.provideService(BibleRepository, innerOf(Effect.succeed({ ...fromNetwork, source: "memory" as const }))),
      ),
    );
    expect(passage.source).toBe("memory");
  });

  it("a chapter without a source gives a passage without one", async () => {
    const { source: _source, ...plain } = fromNetwork;
    const passage = await Effect.runPromise(
      getChapter({ book: jhn, chapter: 3, verses: { start: 1, end: 1 } }).pipe(
        Effect.provideService(BibleRepository, innerOf(Effect.succeed(plain))),
      ),
    );
    expect("source" in passage).toBe(false);
  });
});
