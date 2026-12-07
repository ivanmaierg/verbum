import { describe, it, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import {
  CACHE_VERSION,
  ChapterCache,
  cacheKey,
  makeCachedBibleRepository,
  makeChapterCache,
} from "@/api/cached-bible-repository";
import type { BibleRepositoryShape } from "@/application/ports/bible-repository";
import { makeBookId } from "@/domain/book-id";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";
import { NetworkError } from "@/domain/errors";
import type { Chapter } from "@/domain/passage";

const jhn = (() => {
  const r = makeBookId("JHN");
  if (!r.ok) throw new Error("test setup");
  return r.value;
})();

const john3: Chapter = {
  translationId: DEFAULT_TRANSLATION_ID,
  book: jhn,
  chapter: 3,
  verses: [{ number: 16, text: "For God so loved the world" }],
};

// An inner repository that counts its calls.
function countingRepo(answer: Effect.Effect<Chapter, NetworkError>) {
  let calls = 0;
  const repo: BibleRepositoryShape = {
    getTranslations: () => Effect.succeed([]),
    getBooks: () => Effect.succeed([]),
    getChapter: () =>
      Effect.suspend(() => {
        calls++;
        return answer;
      }),
  };
  return { repo, calls: () => calls };
}

type NetworkError = ReturnType<typeof NetworkError.make>;

const brokenStore = Layer.succeed(
  KeyValueStore.KeyValueStore,
  KeyValueStore.make({
    get: (key) => Effect.fail(new KeyValueStore.KeyValueStoreError({ message: "disk gone", method: "get", key })),
    getUint8Array: (key) =>
      Effect.fail(new KeyValueStore.KeyValueStoreError({ message: "disk gone", method: "get", key })),
    set: (key) => Effect.fail(new KeyValueStore.KeyValueStoreError({ message: "disk gone", method: "set", key })),
    remove: () => Effect.void,
    clear: Effect.fail(new KeyValueStore.KeyValueStoreError({ message: "disk gone", method: "clear" })),
    size: Effect.succeed(0),
    keys: Effect.succeed([]),
  }),
);

const key = cacheKey(DEFAULT_TRANSLATION_ID, jhn, 3);

describe("cacheKey", () => {
  it("carries the cache format version, translation, book and chapter", () => {
    expect(key).toBe(`v${CACHE_VERSION}-BSB-JHN-3.json`);
  });
});

describe("makeCachedBibleRepository", () => {
  it("miss → asks the inner repository and stores the chapter; hit → no second call", async () => {
    const inner = countingRepo(Effect.succeed(john3));
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeCachedBibleRepository(inner.repo);
        const first = yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
        const second = yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
        const stored = yield* (yield* KeyValueStore.KeyValueStore).get(key);
        return { first, second, stored };
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(inner.calls()).toBe(1);
    expect(result.first).toEqual(john3);
    // The second read is the stored copy: it says so.
    expect(result.second).toEqual({ ...john3, source: "disk" });
    expect(JSON.parse(result.stored!)).toEqual({ verses: john3.verses });
  });

  // Entries written before verses with line breaks were kept (version 1) hold
  // chapters with missing verses: they must not be served.
  it("an entry written by an older cache version is a miss: the chapter is fetched again", async () => {
    const inner = countingRepo(Effect.succeed(john3));
    const chapter = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        yield* store.set(`v1-${DEFAULT_TRANSLATION_ID}-${jhn}-3.json`, JSON.stringify({ verses: [] }));
        const repo = yield* makeCachedBibleRepository(inner.repo);
        return yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(CACHE_VERSION).toBeGreaterThanOrEqual(2);
    expect(inner.calls()).toBe(1);
    expect(chapter).toEqual(john3);
  });

  it("a corrupt entry is a miss: refetch and overwrite it", async () => {
    const inner = countingRepo(Effect.succeed(john3));
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        yield* store.set(key, "{not json");
        const repo = yield* makeCachedBibleRepository(inner.repo);
        const chapter = yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
        return { chapter, stored: yield* store.get(key) };
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(inner.calls()).toBe(1);
    expect(result.chapter).toEqual(john3);
    expect(JSON.parse(result.stored!)).toEqual({ verses: john3.verses });
  });

  it("a broken store never fails a read: the inner result comes back", async () => {
    const inner = countingRepo(Effect.succeed(john3));
    const chapter = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeCachedBibleRepository(inner.repo);
        return yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
      }).pipe(Effect.provide(brokenStore)),
    );
    expect(chapter).toEqual(john3);
  });

  it("does not cache a chapter with no verses", async () => {
    const empty: Chapter = { ...john3, verses: [] };
    const inner = countingRepo(Effect.succeed(empty));
    const stored = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeCachedBibleRepository(inner.repo);
        yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
        yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
        return yield* (yield* KeyValueStore.KeyValueStore).get(key);
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(stored).toBeUndefined();
    expect(inner.calls()).toBe(2);
  });

  it("passes inner failures through and caches nothing", async () => {
    const inner = countingRepo(Effect.fail(NetworkError.make({ message: "down" })));
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeCachedBibleRepository(inner.repo);
        const error = yield* Effect.flip(repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3));
        return { error, stored: yield* (yield* KeyValueStore.KeyValueStore).get(key) };
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(result.error).toEqual(NetworkError.make({ message: "down" }));
    expect(result.stored).toBeUndefined();
  });
});

describe("ChapterCache", () => {
  it("clear empties the store and reports its location", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        yield* store.set(key, JSON.stringify({ verses: john3.verses }));
        const cache = yield* makeChapterCache("/tmp/verbum-cache");
        yield* cache.clear;
        return { size: yield* store.size, location: cache.location };
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(result).toEqual({ size: 0, location: "/tmp/verbum-cache" });
  });

  it("clear fails with CacheError when the store cannot be cleared", async () => {
    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const cache = yield* makeChapterCache("/x");
        return yield* Effect.flip(cache.clear);
      }).pipe(Effect.provide(brokenStore)),
    );
    expect(error).toEqual({ _tag: "CacheError", message: "disk gone" });
  });

  it("is a service key named verbum/ChapterCache", () => {
    expect(ChapterCache.key).toBe("verbum/ChapterCache");
  });
});
