// A translation id becomes part of a request URL and of a cache file name.
// It comes from the user (`verbum sync <id>`), from preferences.json and from
// the API's own list, so every sink checks its shape first.

import { describe, it, expect, afterAll } from "bun:test";
import { Effect, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import { BunServices } from "@effect/platform-bun";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HelloAoBibleRepositoryLayer } from "@/api/hello-ao-bible-repository";
import { TRANSLATIONS_KEY, makeCachedBibleRepository } from "@/api/cached-bible-repository";
import { PREFERENCES_FILE, makeJsonPreferencesStore } from "@/api/json-preferences-store";
import { BibleRepository, type BibleRepositoryShape } from "@/application/ports/bible-repository";
import { makeBookId } from "@/domain/book-id";
import { isTranslationId, makeTranslationId } from "@/domain/translations";
import type { Chapter } from "@/domain/passage";
import { jsonResponse, stubFetch } from "@/testing/stub-layers";
import translationsJson from "@/api/__fixtures__/available-translations.json" with { type: "json" };

const jhn = (() => {
  const r = makeBookId("JHN");
  if (!r.ok) throw new Error("test setup");
  return r.value;
})();

const BAD_IDS = ["", ".", "..", "../../etc/passwd", "BSB/../KJV", "a b", "BSB?x=1", "BSB#frag", "%2e%2e", "BSB\\x", "BSB\n", "x".repeat(65)];

describe("isTranslationId", () => {
  it("accepts every id of the API's recorded translation list", () => {
    const ids = (translationsJson as { translations: ReadonlyArray<{ id: string }> }).translations.map((t) => t.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !isTranslationId(id))).toEqual([]);
    for (const id of ["BSB", "eng_kjv", "ENGWEBP", "arb-vdv", "a"]) expect(isTranslationId(id)).toBe(true);
  });

  it("rejects an id with a path separator, a dot, a space, a query, or more than 64 characters", () => {
    expect(BAD_IDS.filter(isTranslationId)).toEqual([]);
  });
});

const withApi = async <A>(
  respond: (url: string) => Response,
  use: (repo: BibleRepositoryShape) => Effect.Effect<A, unknown>,
) => {
  const fetch = stubFetch(respond);
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      return yield* use(yield* BibleRepository);
    }).pipe(Effect.provide(HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer)))),
  );
  return { result, requested: fetch.requested };
};

describe("the Bible API adapter never puts a bad value in a URL", () => {
  it("getChapter with a bad translation id fails with TranslationNotFound and sends no request", async () => {
    for (const id of BAD_IDS) {
      const { result, requested } = await withApi(
        () => jsonResponse({}),
        (repo) => Effect.flip(repo.getChapter(makeTranslationId(id), jhn, 3)),
      );
      expect(result).toEqual({ _tag: "TranslationNotFound", id });
      expect(requested).toEqual([]);
    }
  });

  it("getBooks with a bad translation id fails with TranslationNotFound and sends no request", async () => {
    const { result, requested } = await withApi(
      () => jsonResponse({}),
      (repo) => Effect.flip(repo.getBooks(makeTranslationId("../../x"))),
    );
    expect(result).toEqual({ _tag: "TranslationNotFound", id: "../../x" });
    expect(requested).toEqual([]);
  });

  it("getChapter with a chapter that is not a positive whole number fails with ChapterNotFound and sends no request", async () => {
    for (const chapter of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 1e21]) {
      const { result, requested } = await withApi(
        () => jsonResponse({}),
        (repo) => Effect.flip(repo.getChapter(makeTranslationId("BSB"), jhn, chapter)),
      );
      expect(result._tag).toBe("ChapterNotFound");
      expect(requested).toEqual([]);
    }
  });

  it("getTranslations drops the entries whose id is not a translation id", async () => {
    const entry = (id: string) => ({ id, name: `Name ${id}`, language: "eng", englishName: "x", languageEnglishName: "English" });
    const { result } = await withApi(
      () => jsonResponse({ translations: [entry("BSB"), entry("../evil"), entry("a/b"), entry("KJV")] }),
      (repo) => repo.getTranslations(),
    );
    expect(result.map((t) => t.id as string)).toEqual(["BSB", "KJV"]);
  });
});

describe("the chapter cache never builds a key from a bad translation id", () => {
  const chapter: Chapter = {
    translationId: makeTranslationId("../evil"),
    book: jhn,
    chapter: 3,
    verses: [{ number: 1, text: "text" }],
    source: "network",
  };
  const inner: BibleRepositoryShape = {
    getChapter: () => Effect.succeed(chapter),
    getBooks: () => Effect.succeed([]),
    getTranslations: () => Effect.succeed([]),
  };

  // The number of entries in the store after one read of JHN 3 in `id`.
  const storeSizeAfterRead = (id: string) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* makeCachedBibleRepository(inner);
        yield* repo.getChapter(makeTranslationId(id), jhn, 3);
        return yield* (yield* KeyValueStore.KeyValueStore).size;
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );

  it("a chapter with a bad translation id is not read from the store and not written to it", async () => {
    expect(await storeSizeAfterRead("../evil")).toBe(0);
    // The control: a chapter with a good id is still cached.
    expect(await storeSizeAfterRead("BSB")).toBe(1);
  });

  it("a cached translation list with no usable id is a miss: the list is fetched again", async () => {
    let calls = 0;
    const counting: BibleRepositoryShape = {
      ...inner,
      getTranslations: () =>
        Effect.sync(() => {
          calls++;
          return [];
        }),
    };
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        yield* store.set(
          TRANSLATIONS_KEY,
          JSON.stringify({
            translations: [{ id: "../evil", name: "x", language: "eng", languageEnglishName: "English", textDirection: "ltr" }],
          }),
        );
        const repo = yield* makeCachedBibleRepository(counting);
        return yield* repo.getTranslations();
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(calls).toBe(1);
  });

  it("a cached translation list drops the entries whose id is not a translation id", async () => {
    const entry = (id: string) => ({ id, name: id, language: "eng", languageEnglishName: "English", textDirection: "ltr" });
    const list = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        yield* store.set(TRANSLATIONS_KEY, JSON.stringify({ translations: [entry("BSB"), entry("../evil")] }));
        const repo = yield* makeCachedBibleRepository(inner);
        return yield* repo.getTranslations();
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
    expect(list.map((t) => t.id as string)).toEqual(["BSB"]);
  });
});

describe("the preferences store ignores a bad translation id", () => {
  const root = mkdtempSync(join(tmpdir(), "verbum-tid-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("a saved session with a bad translation id is no session; bad favorites are dropped", async () => {
    writeFileSync(
      join(root, PREFERENCES_FILE),
      JSON.stringify({
        version: 1,
        session: {
          ref: { book: "JHN", chapter: 3, verses: { start: 16, end: 16 } },
          translationId: "../../evil",
          translationName: "Evil",
        },
        favorites: ["KJV", "../x", "a/b", "BSB"],
      }),
    );
    const loaded = await Effect.runPromise(
      makeJsonPreferencesStore(root).pipe(
        Effect.flatMap((store) => Effect.all({ session: store.loadSession, favorites: store.loadFavorites })),
        Effect.provide(BunServices.layer),
      ),
    );
    expect(loaded.session).toBeUndefined();
    expect(loaded.favorites).toEqual(["KJV", "BSB"]);
  });

  it("the control: a saved session with a good translation id is still loaded", async () => {
    const session = {
      ref: { book: "JHN", chapter: 3, verses: { start: 16, end: 16 } },
      translationId: "eng_kjv",
      translationName: "King James Version",
    };
    writeFileSync(join(root, PREFERENCES_FILE), JSON.stringify({ version: 1, session }));
    const loaded = await Effect.runPromise(
      makeJsonPreferencesStore(root).pipe(
        Effect.flatMap((store) => store.loadSession),
        Effect.provide(BunServices.layer),
      ),
    );
    expect(loaded).toEqual(session as typeof loaded);
  });
});
