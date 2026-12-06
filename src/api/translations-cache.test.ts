// The translation list through the cache layers: disk (KeyValueStore) and
// memory. The list is about 1.2 MB from the API, so one fetch per machine.

import { describe, it, expect } from "bun:test";
import { Effect } from "effect";
import { KeyValueStore } from "effect/persistence";
import { TRANSLATIONS_KEY, makeCachedBibleRepository } from "@/api/cached-bible-repository";
import { makeMemoryCachedBibleRepository } from "@/api/memory-cached-bible-repository";
import type { BibleRepositoryShape } from "@/application/ports/bible-repository";
import { NetworkError } from "@/domain/errors";
import { makeTranslationId, type Translation } from "@/domain/translations";

const kjv: Translation = {
  id: makeTranslationId("KJV"),
  name: "King James Version",
  language: "eng",
  languageEnglishName: "English",
  textDirection: "ltr",
};

function countingSource(list: ReadonlyArray<Translation> | "fail") {
  let calls = 0;
  const repo: BibleRepositoryShape = {
    getBooks: () => Effect.succeed([]),
    getChapter: () => Effect.die("not used"),
    getTranslations: () =>
      Effect.suspend(() => {
        calls++;
        return list === "fail" ? Effect.fail(NetworkError.make({ message: "down" })) : Effect.succeed(list);
      }),
  };
  return { repo, calls: () => calls };
}

describe("translation list caching", () => {
  it("disk: the first read fetches and stores; the next read comes from disk", async () => {
    const source = countingSource([kjv]);
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeCachedBibleRepository(source.repo);
        const first = yield* repo.getTranslations();
        const second = yield* repo.getTranslations();
        const stored = yield* (yield* KeyValueStore.KeyValueStore).get(TRANSLATIONS_KEY);
        return { first, second, stored };
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(source.calls()).toBe(1);
    expect(result.first).toEqual([kjv]);
    expect(result.second).toEqual([kjv]);
    expect(JSON.parse(result.stored!)).toEqual({ translations: [kjv] });
  });

  it("disk: an empty list is not stored; a corrupt entry is fetched again", async () => {
    const empty = countingSource([]);
    const stored = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeCachedBibleRepository(empty.repo);
        yield* repo.getTranslations();
        return yield* (yield* KeyValueStore.KeyValueStore).get(TRANSLATIONS_KEY);
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(stored).toBeUndefined();

    const source = countingSource([kjv]);
    const list = await Effect.runPromise(
      Effect.gen(function* () {
        yield* (yield* KeyValueStore.KeyValueStore).set(TRANSLATIONS_KEY, "{broken");
        const repo = yield* makeCachedBibleRepository(source.repo);
        return yield* repo.getTranslations();
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(list).toEqual([kjv]);
    expect(source.calls()).toBe(1);
  });

  it("memory: one lookup per session; a failure is not kept", async () => {
    const source = countingSource([kjv]);
    await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeMemoryCachedBibleRepository(source.repo);
        yield* repo.getTranslations();
        yield* repo.getTranslations();
      }),
    );
    expect(source.calls()).toBe(1);

    const failing = countingSource("fail");
    await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeMemoryCachedBibleRepository(failing.repo);
        yield* Effect.ignore(repo.getTranslations());
        yield* Effect.ignore(repo.getTranslations());
      }),
    );
    expect(failing.calls()).toBe(2);
  });
});
