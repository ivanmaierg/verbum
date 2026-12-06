import { describe, it, expect } from "bun:test";
import { Effect, Layer, Schema } from "effect";
import { Verbum, type VerbumShape } from "@/core/verbum";
import { PassageSchema, ReferenceSchema } from "@/core/protocol";
import { ChapterCache } from "@/api/cached-bible-repository";
import { pickVerseForDate } from "@/application/verse-pool";
import { VERSE_POOL } from "@/application/verse-pool-data";
import { makeBookId } from "@/domain/book-id";
import { CacheError, NetworkError } from "@/domain/errors";
import type { Reference } from "@/domain/reference";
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
