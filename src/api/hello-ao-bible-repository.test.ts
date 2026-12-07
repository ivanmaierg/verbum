import { describe, it, expect } from "bun:test";
import { Effect, Layer, Schema } from "effect";
import { HelloAoBibleRepositoryLayer } from "@/api/hello-ao-bible-repository";
import { RawChapterResponseSchema, RawVerseSchema } from "@/api/schemas";
import { BibleRepository } from "@/application/ports/bible-repository";
import { makeBookId } from "@/domain/book-id";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";
import type { RepoError } from "@/domain/errors";
import type { Chapter } from "@/domain/passage";
import { jsonResponse, stubFetch } from "@/testing/stub-layers";
import fixtureJson from "@/api/__fixtures__/john-3-bsb.json" with { type: "json" };
import translationsJson from "@/api/__fixtures__/available-translations.json" with { type: "json" };
import psalm12Json from "@/api/__fixtures__/psalm-12-bsb.json" with { type: "json" };

const bsb = DEFAULT_TRANSLATION_ID;
const jhn = (() => {
  const r = makeBookId("JHN");
  if (!r.ok) throw new Error("test setup: JHN must be valid");
  return r.value;
})();

// Runs repo.getChapter(BSB, JHN, 3) against a stub fetch; returns the outcome
// and the URLs the adapter requested.
async function fetchJohn3(respond: (url: string) => Response | Promise<Response>) {
  const fetch = stubFetch(respond);
  const layer = HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer));
  const outcome = await Effect.runPromise(
    Effect.gen(function* () {
      const repo = yield* BibleRepository;
      return yield* repo.getChapter(bsb, jhn, 3);
    }).pipe(
      Effect.match({
        onFailure: (error: RepoError) => ({ ok: false as const, error }),
        onSuccess: (value: Chapter) => ({ ok: true as const, value }),
      }),
      Effect.provide(layer),
    ),
  );
  return { outcome, requested: fetch.requested };
}

describe("RawChapterResponseSchema", () => {
  it("accepts the recorded john-3-bsb fixture", () => {
    expect(Schema.is(RawChapterResponseSchema)(fixtureJson)).toBe(true);
  });

  it("fixture contains verse 16 as a well-formed verse", () => {
    const parsed = Schema.decodeUnknownSync(RawChapterResponseSchema)(fixtureJson);
    const verse16 = parsed.chapter.content
      .filter(Schema.is(RawVerseSchema))
      .find((v) => v.number === 16);
    expect(verse16).toBeDefined();
  });
});

describe("HelloAoBibleRepositoryLayer", () => {
  describe("happy path", () => {
    it("requests the chapter URL for (translation, book, chapter)", async () => {
      const { requested } = await fetchJohn3(() => jsonResponse(fixtureJson));
      expect(requested).toEqual(["https://bible.helloao.org/api/BSB/JHN/3.json"]);
    });

    it("returns Chapter with non-empty verses", async () => {
      const { outcome } = await fetchJohn3(() => jsonResponse(fixtureJson));
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.value.verses.length).toBeGreaterThan(0);
    });

    it("verse 16 has non-empty text with 'loved'", async () => {
      const { outcome } = await fetchJohn3(() => jsonResponse(fixtureJson));
      if (!outcome.ok) throw new Error("expected success");
      const v16 = outcome.value.verses.find((v) => v.number === 16);
      expect(v16).toBeDefined();
      expect(v16!.text).toContain("loved");
    });

    it("strips { noteId } objects — only text segments joined", async () => {
      const { outcome } = await fetchJohn3(() => jsonResponse(fixtureJson));
      if (!outcome.ok) throw new Error("expected success");
      // verse 16 in the BSB fixture has a noteId:17 between text segments.
      const v16 = outcome.value.verses.find((v) => v.number === 16);
      expect(v16!.text).not.toContain("noteId");
      expect(typeof v16!.text).toBe("string");
    });

    it("keeps verses whose content uses { text, wordsOfJesus } items (red-letter verses)", async () => {
      const { outcome } = await fetchJohn3(() => jsonResponse(fixtureJson));
      if (!outcome.ok) throw new Error("expected success");
      // John 3 has 36 verses; 3, 5, 10, 12, 16 and 19 carry wordsOfJesus items.
      expect(outcome.value.verses.map((v) => v.number)).toEqual(
        Array.from({ length: 36 }, (_, i) => i + 1),
      );
      const v16 = outcome.value.verses.find((v) => v.number === 16);
      expect(v16!.text).toBe(
        "For God so loved the world that He gave His one and only Son, that everyone who believes in Him shall not perish but have eternal life.",
      );
    });
  });

  // Found 2026-12-06: Psalm 12 (BSB) showed 6 of its 8 verses. The API marks a
  // line break inside a verse as { lineBreak: true }; the verse schema
  // rejected that item, and the whole verse was dropped.
  describe("verse content items that are not text", () => {
    const chapterWith = (verses: unknown[]) => ({
      translation: { id: "BSB" },
      book: { id: "JHN" },
      chapter: { number: 3, content: verses },
    });
    const versesOf = async (body: unknown) => {
      const { outcome } = await fetchJohn3(() => jsonResponse(body));
      if (!outcome.ok) throw new Error(`expected success, got ${JSON.stringify(outcome.error)}`);
      return outcome.value.verses;
    };

    it("Psalm 12 (BSB, as the API returns it) has its 8 verses", async () => {
      const verses = await versesOf(psalm12Json);
      expect(verses.map((v) => v.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it("a line break inside a verse joins its lines with one space", async () => {
      const verses = await versesOf(psalm12Json);
      expect(verses[0]!.text).toBe(
        "For the choirmaster. According to Sheminith. A Psalm of David. Help, O LORD, for the godly are no more; the faithful have vanished from among men.",
      );
      expect(verses[5]!.text).toBe(
        "The words of the LORD are flawless, like silver refined in a furnace, like gold purified sevenfold.",
      );
    });

    it("a paragraph break inside a verse is treated the same way", async () => {
      const verses = await versesOf(
        chapterWith([{ type: "verse", number: 11, content: ["“No one, Lord,”", { lineBreak: true, paragraph: "p" }, "she answered."] }]),
      );
      expect(verses).toEqual([{ number: 11, text: "“No one, Lord,” she answered." }]);
    });

    it("a heading inside a verse is not verse text, and the verse is kept", async () => {
      const verses = await versesOf(
        chapterWith([{ type: "verse", number: 4, content: ["Take me away with you.", { heading: "The Friends" }, "We will rejoice."] }]),
      );
      expect(verses).toEqual([{ number: 4, text: "Take me away with you. We will rejoice." }]);
    });

    it("an item of a shape verbum does not know is skipped, and the verse is kept", async () => {
      const verses = await versesOf(
        chapterWith([{ type: "verse", number: 2, content: ["first", { somethingNew: 1 }, 42, null, ["nested"], "second"] }]),
      );
      expect(verses).toEqual([{ number: 2, text: "first second" }]);
    });

    it("a verse without a number or without a content list is still dropped, and the chapter still loads", async () => {
      const verses = await versesOf(
        chapterWith([
          { type: "verse", content: ["no number"] },
          { type: "verse", number: 2, content: "not a list" },
          { type: "verse", number: 3, content: ["kept"] },
        ]),
      );
      expect(verses).toEqual([{ number: 3, text: "kept" }]);
    });
  });

  describe("error paths", () => {
    it("fails with SchemaMismatch when the body is {}", async () => {
      const { outcome } = await fetchJohn3(() => jsonResponse({}));
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.error._tag).toBe("SchemaMismatch");
    });

    it("fails with ChapterNotFound on HTTP 404", async () => {
      const { outcome } = await fetchJohn3(() => jsonResponse({}, 404));
      expect(outcome).toEqual({ ok: false, error: { _tag: "ChapterNotFound", chapter: 3 } });
    });

    it("fails with NetworkError on HTTP 500", async () => {
      const { outcome } = await fetchJohn3(() => jsonResponse({}, 500));
      expect(outcome).toEqual({ ok: false, error: { _tag: "NetworkError", message: "HTTP 500" } });
    });

    it("fails with NetworkError when fetch throws", async () => {
      const { outcome } = await fetchJohn3(() => {
        throw new Error("Connection refused");
      });
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.error._tag).toBe("NetworkError");
    });
  });
});

describe("HelloAoBibleRepositoryLayer.getTranslations", () => {
  const listWith = async (respond: (url: string) => Response) => {
    const fetch = stubFetch(respond);
    const layer = HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer));
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* BibleRepository;
        return yield* repo.getTranslations();
      }).pipe(Effect.result, Effect.provide(layer)),
    );
    return { outcome, requested: fetch.requested };
  };

  it("reads available_translations.json, maps the language name and sorts by language then name", async () => {
    const { outcome, requested } = await listWith(() => jsonResponse(translationsJson));
    expect(requested).toEqual(["https://bible.helloao.org/api/available_translations.json"]);
    if (outcome._tag !== "Success") throw new Error("expected success");
    const list = outcome.success;
    expect(list).toHaveLength(5);
    const bsb = list.find((t) => t.id === "BSB")!;
    expect({ ...bsb, id: String(bsb.id) }).toEqual({
      id: "BSB",
      name: "Berean Standard Bible",
      language: "eng",
      languageEnglishName: "English",
      textDirection: "ltr",
    });
    expect(list.find((t) => t.id === "ARBNAV")!.textDirection).toBe("rtl");
    // Sorted by language, then name — the same comparison the adapter uses.
    const sorted = [...list].sort(
      (a, b) => a.languageEnglishName.localeCompare(b.languageEnglishName) || a.name.localeCompare(b.name),
    );
    expect(list.map((t) => t.id)).toEqual(sorted.map((t) => t.id));
  });

  it("fails with SchemaMismatch on an unexpected body and NetworkError on HTTP 500", async () => {
    const bad = await listWith(() => jsonResponse({ nope: true }));
    expect(bad.outcome._tag === "Failure" && bad.outcome.failure._tag).toBe("SchemaMismatch");
    const down = await listWith(() => jsonResponse({}, 500));
    expect(down.outcome._tag === "Failure" && down.outcome.failure).toEqual({ _tag: "NetworkError", message: "HTTP 500" });
  });
});

describe("HelloAoBibleRepositoryLayer.getBooks", () => {
  const booksWith = async (respond: (url: string) => Response) => {
    const fetch = stubFetch(respond);
    const layer = HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer));
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* BibleRepository;
        return yield* repo.getBooks(bsb);
      }).pipe(Effect.result, Effect.provide(layer)),
    );
    return { outcome, requested: fetch.requested };
  };

  it("reads {translation}/books.json into chapter ranges", async () => {
    const { outcome, requested } = await booksWith(() =>
      jsonResponse({ books: [{ id: "GEN", firstChapterNumber: 1, lastChapterNumber: 50, name: "Genesis" }] }),
    );
    expect(requested).toEqual(["https://bible.helloao.org/api/BSB/books.json"]);
    expect(outcome._tag === "Success" && outcome.success).toEqual([{ id: "GEN", firstChapter: 1, lastChapter: 50 }]);
  });

  it("404 → TranslationNotFound", async () => {
    const { outcome } = await booksWith(() => jsonResponse({}, 404));
    expect(outcome._tag === "Failure" && outcome.failure).toEqual({ _tag: "TranslationNotFound", id: "BSB" });
  });
});
