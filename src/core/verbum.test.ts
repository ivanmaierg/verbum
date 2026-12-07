import { describe, it, expect } from "bun:test";
import { Deferred, Effect, Fiber, Layer, Schema } from "effect";
import { Verbum, type VerbumShape } from "@/core/verbum";
import { PassageSchema, ReferenceSchema } from "@/core/protocol";
import { ChapterCache, makeCachedBibleRepository } from "@/api/cached-bible-repository";
import { makeMemoryCachedBibleRepository } from "@/api/memory-cached-bible-repository";
import { BibleRepository, type BibleRepositoryShape } from "@/application/ports/bible-repository";
import { KeyValueStore } from "effect/persistence";
import { pickVerseForDate } from "@/application/verse-pool";
import { VERSE_POOL } from "@/application/verse-pool-data";
import { makeBookId } from "@/domain/book-id";
import { makeTranslationId } from "@/domain/translations";
import { CacheError, NetworkError } from "@/domain/errors";
import type { Reference } from "@/domain/reference";
import { memoryPreferencesStoreLayer } from "@/api/json-preferences-store";
import { failingRepositoryLayer, stubRepositoryLayer, verbumOver } from "@/testing/stub-layers";

const book = (usfm: string) => {
  const r = makeBookId(usfm);
  if (!r.ok) throw new Error("test setup");
  return r.value;
};

// A repository whose chapters hold verses 1..20, each naming its place.
const repo = stubRepositoryLayer((translationId, b, chapter) =>
  Effect.succeed({
    translationId,
    book: b,
    chapter,
    verses: Array.from({ length: 20 }, (_, i) => ({ number: i + 1, text: `${b} ${chapter}:${i + 1}` })),
  }),
);

const john3 = (start: number, end = start): Reference => ({
  book: book("JHN"),
  chapter: 3,
  verses: { start, end },
});

const withVerbum = <A, E>(f: (v: VerbumShape) => Effect.Effect<A, E>, layer = verbumOver(repo)) =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* f(yield* Verbum);
    }).pipe(Effect.provide(layer)),
  );

describe("Verbum (core API)", () => {
  it("readPassage returns only the verses the reference asks for", async () => {
    const passage = await withVerbum((v) => v.readPassage(john3(16, 17)));
    expect(passage.verses.map((x) => x.text)).toEqual(["JHN 3:16", "JHN 3:17"]);
  });

  it("readChapter returns the whole chapter whatever the range", async () => {
    const passage = await withVerbum((v) => v.readChapter(john3(16)));
    expect(passage.verses).toHaveLength(20);
    expect(passage.reference).toEqual(john3(16));
  });

  it("verseOfTheDay reads the pool entry for the date", async () => {
    const date = new Date(2025, 2, 15);
    const entry = pickVerseForDate(date, VERSE_POOL);
    const passage = await withVerbum((v) => v.verseOfTheDay(date));
    expect(passage.verses.map((x) => x.text)).toEqual([`${entry.usfm} ${entry.chapter}:${entry.verse}`]);
  });

  it("passes repository failures through", async () => {
    const error = await withVerbum(
      (v) => Effect.flip(v.readPassage(john3(16))),
      verbumOver(failingRepositoryLayer(NetworkError.make({ message: "down" }))),
    );
    expect(error).toEqual(NetworkError.make({ message: "down" }));
  });

  it("exposes the cache location and clear", async () => {
    let cleared = 0;
    const cache = Layer.succeed(ChapterCache, {
      location: "/tmp/c",
      clear: Effect.sync(() => {
        cleared++;
      }),
    });
    const location = await withVerbum((v) => Effect.as(v.clearCache, v.cacheLocation), verbumOver(repo, cache));
    expect(location).toBe("/tmp/c");
    expect(cleared).toBe(1);
  });

  it("clearCache fails with CacheError when the cache cannot be cleared", async () => {
    const cache = Layer.succeed(ChapterCache, {
      location: "/x",
      clear: Effect.fail(CacheError.make({ message: "denied" })),
    });
    const error = await withVerbum((v) => Effect.flip(v.clearCache), verbumOver(repo, cache));
    expect(error).toEqual({ _tag: "CacheError", message: "denied" });
  });
});

describe("protocol Schemas", () => {
  it("ReferenceSchema accepts a reference and rejects a bad book id", () => {
    expect(Schema.is(ReferenceSchema)(john3(16))).toBe(true);
    expect(Schema.is(ReferenceSchema)({ ...john3(16), book: "john" })).toBe(false);
  });

  it("PassageSchema accepts a passage the core returns", async () => {
    const passage = await withVerbum((v) => v.readPassage(john3(16)));
    expect(Schema.is(PassageSchema)(passage)).toBe(true);
  });
});

describe("Verbum prefetch (plan §11: instant n / p)", () => {
  // A repository that records every chapter it is asked for.
  function recordingRepo(fail?: (chapter: number) => boolean) {
    const asked: string[] = [];
    const layer = stubRepositoryLayer((translationId, b, chapter) =>
      Effect.suspend(() => {
        asked.push(`${b} ${chapter}`);
        return fail?.(chapter)
          ? Effect.fail(NetworkError.make({ message: "down" }))
          : Effect.succeed({ translationId, book: b, chapter, verses: [{ number: 1, text: "x" }] });
      }),
    );
    return { asked, layer };
  }

  // Reads with the core, then waits (up to 1 s) until `expected` were asked.
  const readAndSettle = (
    rec: ReturnType<typeof recordingRepo>,
    read: (v: VerbumShape) => Effect.Effect<unknown, unknown>,
    expected: number,
  ) =>
    withVerbum(
      (v) =>
        Effect.gen(function* () {
          yield* Effect.ignore(read(v));
          for (let i = 0; i < 100 && rec.asked.length < expected; i++) yield* Effect.sleep("10 millis");
          // Settle a little longer, so a stray extra lookup would show up too.
          yield* Effect.sleep("50 millis");
          return [...rec.asked].sort();
        }),
      verbumOver(rec.layer),
    );

  it("readChapter warms the chapters before and after", async () => {
    const rec = recordingRepo();
    const asked = await readAndSettle(rec, (v) => v.readChapter(john3(16)), 3);
    expect(asked).toEqual(["JHN 2", "JHN 3", "JHN 4"]);
  });

  it("stays inside the book: Genesis 1 warms only Genesis 2; Revelation 22 only 21", async () => {
    const gen = recordingRepo();
    expect(
      await readAndSettle(gen, (v) => v.readChapter({ book: book("GEN"), chapter: 1, verses: { start: 1, end: 1 } }), 2),
    ).toEqual(["GEN 1", "GEN 2"]);
    const rev = recordingRepo();
    expect(
      await readAndSettle(rev, (v) => v.readChapter({ book: book("REV"), chapter: 22, verses: { start: 1, end: 1 } }), 2),
    ).toEqual(["REV 21", "REV 22"]);
  });

  it("a failing prefetch does not fail the read", async () => {
    const rec = recordingRepo((chapter) => chapter !== 3);
    const passage = await withVerbum((v) => v.readChapter(john3(16)), verbumOver(rec.layer));
    expect(passage.reference).toEqual(john3(16));
  });

  it("readPassage (one-shot CLI reads) does not prefetch", async () => {
    const rec = recordingRepo();
    const asked = await readAndSettle(rec, (v) => v.readPassage(john3(16)), 1);
    expect(asked).toEqual(["JHN 3"]);
  });
});

describe("wired read chain: memory → disk → network, with prefetch", () => {
  it("a key press during the neighbor prefetch shares its single network lookup", async () => {
    const networkAsked = await Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const asked: number[] = [];
        // The network answers chapter 3 at once and holds chapter 4 until the gate opens.
        const network: BibleRepositoryShape = {
          getTranslations: () => Effect.succeed([]),
          getBooks: () => Effect.succeed([]),
          getChapter: (translationId, b, chapter) =>
            Effect.suspend(() => {
              asked.push(chapter);
              const answer = Effect.succeed({ translationId, book: b, chapter, verses: [{ number: 1, text: "x" }] });
              return chapter === 4 ? Deferred.await(gate).pipe(Effect.andThen(answer)) : answer;
            }),
        };
        const chain = Layer.effect(
          BibleRepository,
          makeCachedBibleRepository(network).pipe(Effect.flatMap(makeMemoryCachedBibleRepository)),
        ).pipe(Layer.provide(KeyValueStore.layerMemory));

        return yield* Effect.gen(function* () {
          const v = yield* Verbum;
          yield* v.readChapter(john3(1)); // warms 2 and 4; 4 waits at the gate
          yield* Effect.sleep("20 millis");
          const press = yield* Effect.forkChild(v.readChapter({ ...john3(1), chapter: 4 })); // "n"
          yield* Effect.sleep("20 millis");
          yield* Deferred.succeed(gate, undefined);
          yield* Fiber.join(press);
          yield* Effect.sleep("50 millis");
          return asked.filter((c) => c === 4).length;
        }).pipe(Effect.provide(verbumOver(chain)));
      }),
    );
    expect(networkAsked).toBe(1);
  });
});

describe("Verbum translations", () => {
  it("listTranslations returns the repository's list", async () => {
    const kjv = {
      id: makeTranslationId("KJV"),
      name: "King James Version",
      language: "eng",
      languageEnglishName: "English",
      textDirection: "ltr" as const,
    };
    const layer = verbumOver(stubRepositoryLayer(() => Effect.die("unused"), () => Effect.succeed([kjv])));
    expect(await withVerbum((v) => v.listTranslations, layer)).toEqual([kjv]);
  });

  it("favoriteTranslations reads the saved favorites; setFavoriteTranslation adds and removes one", async () => {
    const layer = verbumOver(
      stubRepositoryLayer(() => Effect.die("unused")),
      undefined,
      memoryPreferencesStoreLayer(undefined, ["KJV"]),
    );
    const [before, after] = await withVerbum(
      (v) =>
        Effect.gen(function* () {
          const before = yield* v.favoriteTranslations;
          yield* v.setFavoriteTranslation(makeTranslationId("WEB"), true);
          yield* v.setFavoriteTranslation(makeTranslationId("KJV"), false);
          return [before, yield* v.favoriteTranslations] as const;
        }),
      layer,
    );
    expect(before).toEqual([makeTranslationId("KJV")]);
    expect(after).toEqual([makeTranslationId("WEB")]);
  });

  it("redLetter is off by default; setRedLetter saves it", async () => {
    const layer = verbumOver(stubRepositoryLayer(() => Effect.die("unused")), undefined, memoryPreferencesStoreLayer());
    const [before, on, off] = await withVerbum(
      (v) =>
        Effect.gen(function* () {
          const before = yield* v.redLetter;
          yield* v.setRedLetter(true);
          const on = yield* v.redLetter;
          yield* v.setRedLetter(false);
          return [before, on, yield* v.redLetter] as const;
        }),
      layer,
    );
    expect([before, on, off]).toEqual([false, true, false]);
  });

  it("theme has no saved choice by default; setTheme saves one", async () => {
    const layer = verbumOver(stubRepositoryLayer(() => Effect.die("unused")), undefined, memoryPreferencesStoreLayer());
    const [before, after] = await withVerbum(
      (v) =>
        Effect.gen(function* () {
          const before = yield* v.theme;
          yield* v.setTheme("incunable");
          return [before, yield* v.theme] as const;
        }),
      layer,
    );
    expect([before, after]).toEqual([undefined, "incunable"]);
  });

  it("readChapter in another translation reads and prefetches in that translation", async () => {
    const asked: string[] = [];
    const layer = verbumOver(
      stubRepositoryLayer((translationId, b, chapter) =>
        Effect.sync(() => {
          asked.push(`${translationId} ${b} ${chapter}`);
          return { translationId, book: b, chapter, verses: [{ number: 1, text: "x" }] };
        }),
      ),
    );
    await withVerbum(
      (v) =>
        Effect.gen(function* () {
          yield* v.readChapter(john3(16), makeTranslationId("KJV"));
          for (let i = 0; i < 100 && asked.length < 3; i++) yield* Effect.sleep("10 millis");
          yield* Effect.sleep("50 millis");
        }),
      layer,
    );
    expect(asked.sort()).toEqual(["KJV JHN 2", "KJV JHN 3", "KJV JHN 4"]);
  });
});
