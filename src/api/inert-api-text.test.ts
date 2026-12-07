// Text that comes from outside verbum (the Bible API, the chapter cache, the
// preferences file) must not be able to send a control sequence to the
// terminal. Each boundary makes the text inert before the app sees it.

import { describe, it, expect, afterAll } from "bun:test";
import { Effect, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import { BunServices } from "@effect/platform-bun";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HelloAoBibleRepositoryLayer } from "@/api/hello-ao-bible-repository";
import { TRANSLATIONS_KEY, cacheKey, makeCachedBibleRepository } from "@/api/cached-bible-repository";
import { PREFERENCES_FILE, makeJsonPreferencesStore } from "@/api/json-preferences-store";
import { BibleRepository, type BibleRepositoryShape } from "@/application/ports/bible-repository";
import { makeBookId } from "@/domain/book-id";
import { DEFAULT_TRANSLATION_ID, makeTranslationId } from "@/domain/translations";
import type { Chapter } from "@/domain/passage";
import { jsonResponse, stubFetch } from "@/testing/stub-layers";

// No C0 control code, no DEL, no C1 control code.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

const jhn = (() => {
  const r = makeBookId("JHN");
  if (!r.ok) throw new Error("test setup");
  return r.value;
})();

const withApi = <A>(respond: (url: string) => Response, use: (repo: BibleRepositoryShape) => Effect.Effect<A, unknown>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* use(yield* BibleRepository);
    }).pipe(Effect.provide(HelloAoBibleRepositoryLayer.pipe(Layer.provide(stubFetch(respond).httpLayer)))),
  );

const chapterBody = (content: ReadonlyArray<unknown>) => ({
  translation: { id: "BSB" },
  book: { id: "JHN" },
  chapter: { number: 3, content: [{ type: "verse", number: 16, content }] },
});

describe("the Bible API adapter makes API text inert", () => {
  it("verse text: control codes are removed from string and { text } segments", async () => {
    const chapter = await withApi(
      () => jsonResponse(chapterBody(["\x1b]0;pwned\x07For God", { text: "so \x1b[2Jloved\u009b31m the world" }])),
      (repo) => repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3),
    );
    expect(chapter.verses).toHaveLength(1);
    expect(chapter.verses[0]!.text).toBe("]0;pwnedFor God so [2Jloved31m the world");
    expect(chapter.verses[0]!.text).not.toMatch(CONTROL);
  });

  it("verse text: the spans of the words of Jesus still point inside the inert text", async () => {
    const chapter = await withApi(
      () => jsonResponse(chapterBody(["He said,", { text: "\x1b[31mFollow\x1b[0m me", wordsOfJesus: true }])),
      (repo) => repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3),
    );
    const verse = chapter.verses[0]!;
    expect(verse.text).toBe("He said, [31mFollow[0m me");
    expect(verse.wordsOfJesus).toEqual([{ start: 9, end: verse.text.length }]);
  });

  it("translation names and language names: control codes are removed", async () => {
    const list = await withApi(
      () =>
        jsonResponse({
          translations: [
            {
              id: "BSB",
              name: "Berean\x1b[5m Standard\x07 Bible",
              language: "en\x1bg",
              englishName: "x",
              languageEnglishName: "Eng\u009dlish",
            },
          ],
        }),
      (repo) => repo.getTranslations(),
    );
    expect(list).toEqual([
      { id: makeTranslationId("BSB"), name: "Berean[5m Standard Bible", language: "eng", languageEnglishName: "English", textDirection: "ltr" },
    ]);
  });

  it("book ids: control codes are removed", async () => {
    const books = await withApi(
      () => jsonResponse({ books: [{ id: "TOB\x1b[2J", firstChapterNumber: 1, lastChapterNumber: 14 }] }),
      (repo) => repo.getBooks(DEFAULT_TRANSLATION_ID),
    );
    expect(books).toEqual([{ id: "TOB[2J", firstChapter: 1, lastChapter: 14 }]);
  });

  it("a SchemaMismatch message holds no control code", async () => {
    const outcome = await withApi(
      () => jsonResponse({ translation: { id: "BSB" }, book: { id: "JHN" }, chapter: { number: "\x1b[2J", content: [] } }),
      (repo) => Effect.flip(repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3)),
    );
    expect(outcome._tag).toBe("SchemaMismatch");
    expect(JSON.stringify(outcome)).not.toContain("\\u001b");
    // The message still says what was wrong, on one line.
    const details = outcome._tag === "SchemaMismatch" ? outcome.details : "";
    expect(details).toContain("number");
    expect(details).not.toMatch(CONTROL);
  });
});

describe("the chapter cache does not serve text with control codes", () => {
  const fresh: Chapter = {
    translationId: DEFAULT_TRANSLATION_ID,
    book: jhn,
    chapter: 3,
    verses: [{ number: 16, text: "For God so loved the world" }],
    source: "network",
  };
  const inner = (onTranslations: () => void = () => {}): BibleRepositoryShape => ({
    getChapter: () => Effect.succeed(fresh),
    getBooks: () => Effect.succeed([]),
    getTranslations: () =>
      Effect.sync(() => {
        onTranslations();
        return [];
      }),
  });

  // Reads the chapter through the cache with `text` stored for verse 16.
  const readWithCached = (text: string) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        yield* store.set(cacheKey(DEFAULT_TRANSLATION_ID, jhn, 3), JSON.stringify({ verses: [{ number: 16, text }] }));
        const repo = yield* makeCachedBibleRepository(inner());
        return yield* repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3);
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );

  it("a cached chapter with a control code is a miss: the chapter is fetched again", async () => {
    // The control: the same entry without the control code is served from the cache.
    const served = await readWithCached("For God so loved");
    expect(served.source).toBe("disk");
    expect(served.verses).toEqual([{ number: 16, text: "For God so loved" }]);

    expect(await readWithCached("For God \x1b]52;c;ZXZpbA==\x07so loved")).toEqual(fresh);
  });

  // Counts the fetches of the list with `name` stored for the cached entry.
  const fetchesWithCachedName = async (name: string) => {
    let calls = 0;
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        yield* store.set(
          TRANSLATIONS_KEY,
          JSON.stringify({
            translations: [{ id: "BSB", name, language: "eng", languageEnglishName: "English", textDirection: "ltr" }],
          }),
        );
        const repo = yield* makeCachedBibleRepository(inner(() => calls++));
        return yield* repo.getTranslations();
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    return calls;
  };

  it("a cached translation list with a control code is a miss: the list is fetched again", async () => {
    // The control: the same list without the control code is served from the cache.
    expect(await fetchesWithCachedName("Berean")).toBe(0);
    expect(await fetchesWithCachedName("Berean\x1b[2J")).toBe(1);
  });
});

describe("the preferences store makes the saved translation name inert", () => {
  const root = mkdtempSync(join(tmpdir(), "verbum-inert-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("a translation name with control codes in preferences.json is loaded without them", async () => {
    writeFileSync(
      join(root, PREFERENCES_FILE),
      JSON.stringify({
        version: 1,
        session: {
          ref: { book: "JHN", chapter: 3, verses: { start: 16, end: 16 } },
          translationId: "KJV",
          translationName: "King \x1b]0;pwned\x07James\nVersion",
        },
      }),
    );
    const session = await Effect.runPromise(
      makeJsonPreferencesStore(root).pipe(
        Effect.flatMap((store) => store.loadSession),
        Effect.provide(BunServices.layer),
      ),
    );
    expect(session?.translationName).toBe("King ]0;pwnedJames Version");
  });
});
