// Test-only helpers: Layers that replace the real adapters, so tests run
// without the network. Nothing in the app imports this module.

import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { BibleRepository, type BibleRepositoryShape } from "@/application/ports/bible-repository";
import { ChapterCache } from "@/api/cached-bible-repository";
import { Verbum, VerbumLayer } from "@/core/verbum";
import { memoryPreferencesStoreLayer } from "@/api/json-preferences-store";
import type { PreferencesStore } from "@/application/ports/preferences-store";
import type { Chapter } from "@/domain/passage";
import type { RepoError } from "@/domain/errors";
import type { BookId } from "@/domain/book-id";
import type { Translation, TranslationId } from "@/domain/translations";

type GetChapter = (
  translationId: TranslationId,
  book: BookId,
  chapter: number,
) => Effect.Effect<Chapter, RepoError>;

// A ChapterCache that holds nothing; `clear` succeeds. For tests that run the
// CLI (run() needs both services) but do not test the cache.
export const noCacheLayer: Layer.Layer<ChapterCache> = Layer.succeed(ChapterCache, {
  location: "test (no cache)",
  clear: Effect.void,
});

// The real core over test adapters: what run() and the TUI take.
export const verbumOver = (
  repository: Layer.Layer<BibleRepository>,
  cache: Layer.Layer<ChapterCache> = noCacheLayer,
  preferences: Layer.Layer<PreferencesStore> = memoryPreferencesStoreLayer(),
): Layer.Layer<Verbum> =>
  VerbumLayer.pipe(Layer.provide(Layer.mergeAll(repository, cache, preferences)));

export const stubRepositoryLayer = (
  getChapter: GetChapter,
  getTranslations: () => Effect.Effect<ReadonlyArray<Translation>, RepoError> = () => Effect.succeed([]),
  getBooks: BibleRepositoryShape["getBooks"] = () => Effect.succeed([]),
): Layer.Layer<BibleRepository> =>
  Layer.succeed(BibleRepository, { getChapter, getTranslations, getBooks });

export const succeedingRepositoryLayer = (chapter: Chapter): Layer.Layer<BibleRepository> =>
  stubRepositoryLayer(() => Effect.succeed(chapter));

export const failingRepositoryLayer = (error: RepoError): Layer.Layer<BibleRepository> =>
  stubRepositoryLayer(() => Effect.fail(error));

// A fetch stand-in for FetchHttpClient. It records every requested URL and
// answers with `respond(url)`.
export function stubFetch(respond: (url: string) => Response | Promise<Response>) {
  const requested: string[] = [];
  const fetchStub = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requested.push(url);
    return respond(url);
  }) as typeof globalThis.fetch;
  return {
    requested,
    // HttpClient backed by the stub; provide it to the adapter Layer.
    httpLayer: FetchHttpClient.layer.pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetchStub)),
    ),
  };
}

export const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
