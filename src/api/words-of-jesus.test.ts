// Why: the red letter option needs to know which words of a verse are the
// words of Jesus. The API marks them on text items ({ text, wordsOfJesus });
// the adapter keeps them as spans of the verse's text, and the cache stores
// them, so a cached chapter has them too.

import { describe, it, expect } from "bun:test";
import { Effect, Layer, Schema } from "effect";
import { KeyValueStore } from "effect/persistence";
import { CACHE_VERSION, cacheKey, makeCachedBibleRepository } from "@/api/cached-bible-repository";
import { HelloAoBibleRepositoryLayer } from "@/api/hello-ao-bible-repository";
import { BibleRepository, type BibleRepositoryShape } from "@/application/ports/bible-repository";
import { VerseSchema } from "@/core/protocol";
import { makeBookId } from "@/domain/book-id";
import type { Chapter, Verse } from "@/domain/passage";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";
import { jsonResponse, stubFetch } from "@/testing/stub-layers";
import fixtureJson from "@/api/__fixtures__/john-3-bsb.json" with { type: "json" };

const jhn = (() => {
  const r = makeBookId("JHN");
  if (!r.ok) throw new Error("test setup");
  return r.value;
})();

const versesOf = async (body: unknown): Promise<Verse[]> => {
  const fetch = stubFetch(() => jsonResponse(body));
  const chapter = await Effect.runPromise(
    Effect.gen(function* () {
      const repo = yield* BibleRepository;
      return yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
    }).pipe(Effect.provide(HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer)))),
  );
  return chapter.verses;
};

const chapterWith = (verses: unknown[]) => ({
  translation: { id: "BSB" },
  book: { id: "JHN" },
  chapter: { number: 3, content: verses },
});

// The parts of a verse's text that its spans mark.
const marked = (v: Verse) => (v.wordsOfJesus ?? []).map((s) => v.text.slice(s.start, s.end));

describe("the adapter keeps the words of Jesus as spans of the verse's text", () => {
  it("a verse that is all His words has one span over the whole text", async () => {
    const verses = await versesOf(fixtureJson);
    const v16 = verses.find((v) => v.number === 16)!;
    expect(v16.wordsOfJesus).toEqual([{ start: 0, end: v16.text.length }]);
    // The text is what it was before the spans existed.
    expect(v16.text).toBe(
      "For God so loved the world that He gave His one and only Son, that everyone who believes in Him shall not perish but have eternal life.",
    );
  });

  it("a verse with a narrator's part marks only His words", async () => {
    const verses = await versesOf(fixtureJson);
    const v3 = verses.find((v) => v.number === 3)!;
    expect(v3.text.startsWith("Jesus replied, “Truly, truly")).toBe(true);
    expect(marked(v3)).toEqual(["“Truly, truly, I tell you, no one can see the kingdom of God unless he is born again. ”"]);
    const v10 = verses.find((v) => v.number === 10)!;
    expect(marked(v10)).toEqual(["“and you do not understand these things?"]);
  });

  it("a verse with none of His words has no spans", async () => {
    const verses = await versesOf(fixtureJson);
    expect("wordsOfJesus" in verses.find((v) => v.number === 1)!).toBe(false);
    expect("wordsOfJesus" in verses.find((v) => v.number === 2)!).toBe(false);
  });

  it("two parts of His words with a narrator between them are two spans", async () => {
    const verses = await versesOf(
      chapterWith([
        {
          type: "verse",
          number: 7,
          content: [{ text: "“Follow Me,”", wordsOfJesus: true }, "He said,", { text: "“and I will make you fishers of men.”", wordsOfJesus: true }],
        },
      ]),
    );
    expect(verses[0]!.text).toBe("“Follow Me,” He said, “and I will make you fishers of men.”");
    expect(marked(verses[0]!)).toEqual(["“Follow Me,”", "“and I will make you fishers of men.”"]);
  });

  it("wordsOfJesus: false marks nothing, and a break between two parts keeps one span", async () => {
    const verses = await versesOf(
      chapterWith([
        { type: "verse", number: 1, content: [{ text: "Plain text.", wordsOfJesus: false }] },
        { type: "verse", number: 2, content: [{ text: "Blessed are the poor in spirit,", wordsOfJesus: true, poem: 1 }, { lineBreak: true }, { text: "for theirs is the kingdom.", wordsOfJesus: true, poem: 2 }] },
      ]),
    );
    expect("wordsOfJesus" in verses[0]!).toBe(false);
    expect(marked(verses[1]!)).toEqual(["Blessed are the poor in spirit, for theirs is the kingdom."]);
  });

  it("spans stay inside the text when a part has spaces at its ends", async () => {
    const verses = await versesOf(chapterWith([{ type: "verse", number: 5, content: ["  He said, ", { text: " “Come.” ", wordsOfJesus: true }] }]));
    const v = verses[0]!;
    for (const span of v.wordsOfJesus ?? []) {
      expect(span.start).toBeGreaterThanOrEqual(0);
      expect(span.end).toBeLessThanOrEqual(v.text.length);
      expect(span.start).toBeLessThan(span.end);
    }
    expect(marked(v).join("").trim()).toBe("“Come.”");
  });
});

describe("the cache stores the spans", () => {
  const john3: Chapter = {
    translationId: DEFAULT_TRANSLATION_ID,
    book: jhn,
    chapter: 3,
    verses: [
      { number: 15, text: "that everyone who believes in Him may have eternal life." },
      { number: 16, text: "For God so loved the world", wordsOfJesus: [{ start: 0, end: 26 }] },
    ],
  };
  const innerOf = (calls: { count: number }): BibleRepositoryShape => ({
    getTranslations: () => Effect.succeed([]),
    getBooks: () => Effect.succeed([]),
    getChapter: () => Effect.sync(() => (calls.count++, john3)),
  });

  it("a cached chapter comes back with its spans", async () => {
    const calls = { count: 0 };
    const second = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeCachedBibleRepository(innerOf(calls));
        yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
        return yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(calls.count).toBe(1);
    expect(second.verses).toEqual(john3.verses);
  });

  it("an entry written before the spans were stored is a miss", async () => {
    const calls = { count: 0 };
    const chapter = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        yield* store.set(`v2-${DEFAULT_TRANSLATION_ID}-${jhn}-3.json`, JSON.stringify({ verses: [{ number: 16, text: "For God so loved the world" }] }));
        const repo = yield* makeCachedBibleRepository(innerOf(calls));
        return yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(CACHE_VERSION).toBeGreaterThanOrEqual(3);
    expect(cacheKey(DEFAULT_TRANSLATION_ID, jhn, 3)).toBe(`v${CACHE_VERSION}-BSB-JHN-3.json`);
    expect(calls.count).toBe(1);
    expect(chapter.verses[1]!.wordsOfJesus).toEqual([{ start: 0, end: 26 }]);
  });
});

describe("the core protocol carries the spans", () => {
  const roundTrip = (verse: Verse) =>
    Schema.decodeUnknownSync(VerseSchema)(JSON.parse(JSON.stringify(Schema.encodeSync(VerseSchema)(verse))));

  it("a verse round-trips through JSON with and without spans", () => {
    const withSpans: Verse = { number: 16, text: "For God so loved", wordsOfJesus: [{ start: 0, end: 16 }] };
    expect(roundTrip(withSpans)).toEqual(withSpans);
    const plain: Verse = { number: 1, text: "Now there was a man" };
    expect(roundTrip(plain)).toEqual(plain);
  });
});
