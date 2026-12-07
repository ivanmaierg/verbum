// Why: the helloao adapter is a Layer that provides the BibleRepository port.
// It needs an HttpClient (FetchHttpClient in the app, a stub fetch in tests),
// decodes the body with Schema at the boundary, and maps every failure to a
// RepoError, so the error channel of the port stays closed — R4, R12, ADR 0011.

import { Effect, Layer, Schema } from "effect";
import { HttpClient } from "effect/http";
import { BibleRepository } from "@/application/ports/bible-repository";
import { ChapterNotFound, NetworkError, SchemaMismatch, RepoError } from "@/domain/errors";
import type { Chapter, Verse } from "@/domain/passage";
import type { BookId } from "@/domain/book-id";
import { makeTranslationId, type Translation, type TranslationId } from "@/domain/translations";
import {
  RawBooksResponseSchema,
  RawChapterResponseSchema,
  RawTranslationsResponseSchema,
  RawVerseSchema,
  RawVerseTextItemSchema,
  type RawVerse,
} from "@/api/schemas";

const BASE_URL = "https://bible.helloao.org/api";

const isTextItem = Schema.is(RawVerseTextItemSchema);

// toVerseText — joins the text segments (plain strings and { text } items)
// with one space. Every other item is skipped: { noteId } footnote refs
// (footnotes are out of v1 scope — R8, REQ-8), { lineBreak } breaks (the
// lines join with a space), { heading } inline headings (not verse text),
// and any shape verbum does not know.
function toVerseText(items: RawVerse["content"]): string {
  return items
    .flatMap((x) => (typeof x === "string" ? [x] : isTextItem(x) ? [x.text] : []))
    .join(" ")
    .trim();
}

const isRawVerse = Schema.is(RawVerseSchema);
const decodeChapter = Schema.decodeUnknownEffect(RawChapterResponseSchema);
const decodeTranslations = Schema.decodeUnknownEffect(RawTranslationsResponseSchema);
const decodeBooks = Schema.decodeUnknownEffect(RawBooksResponseSchema);

export const makeHelloAoBibleRepository = Effect.gen(function* () {
  const client = yield* HttpClient.HttpClient;

  const getChapter = (translationId: TranslationId, book: BookId, chapter: number) =>
    Effect.gen(function* () {
      const res = yield* client
        .get(`${BASE_URL}/${translationId}/${book}/${chapter}.json`)
        .pipe(Effect.mapError((e) => NetworkError.make({ message: e.message })));

      if (res.status === 404) return yield* Effect.fail(ChapterNotFound.make({ chapter }));
      if (res.status < 200 || res.status >= 300) {
        return yield* Effect.fail(NetworkError.make({ message: `HTTP ${res.status}` }));
      }

      const json = yield* res.json.pipe(
        Effect.mapError((e) => NetworkError.make({ message: e.message })),
      );
      const parsed = yield* decodeChapter(json).pipe(
        Effect.mapError((e) => SchemaMismatch.make({ details: e.message })),
      );

      // A verse item without a number or without a content list fails
      // RawVerseSchema, decodes as the catch-all member and is dropped here
      // (an unknown future shape must not fail the whole chapter). The items
      // inside a verse's content never drop it: toVerseText skips them.
      const verses: Verse[] = parsed.chapter.content
        .filter(isRawVerse)
        .map((v) => ({ number: v.number, text: toVerseText(v.content) }));

      const result: Chapter = { translationId, book, chapter, verses, source: "network" };
      return result;
    });

  // getTranslations — the API's list, sorted by language then name. The
  // language is the API's languageEnglishName ("English", "Arabic"), not the
  // translation's own English name.
  const getTranslations = () =>
    Effect.gen(function* () {
      const res = yield* client
        .get(`${BASE_URL}/available_translations.json`)
        .pipe(Effect.mapError((e) => NetworkError.make({ message: e.message })));
      if (res.status < 200 || res.status >= 300) {
        return yield* Effect.fail(NetworkError.make({ message: `HTTP ${res.status}` }));
      }
      const json = yield* res.json.pipe(
        Effect.mapError((e) => NetworkError.make({ message: e.message })),
      );
      const parsed = yield* decodeTranslations(json).pipe(
        Effect.mapError((e) => SchemaMismatch.make({ details: e.message })),
      );
      const translations: Translation[] = parsed.translations.map((raw) => ({
        id: makeTranslationId(raw.id),
        name: raw.name,
        language: raw.language,
        languageEnglishName: raw.languageEnglishName ?? raw.englishName,
        textDirection: raw.textDirection ?? "ltr",
      }));
      return translations.sort(
        (a, b) =>
          a.languageEnglishName.localeCompare(b.languageEnglishName) || a.name.localeCompare(b.name),
      );
    });

  const getBooks = (translationId: TranslationId) =>
    Effect.gen(function* () {
      const res = yield* client
        .get(`${BASE_URL}/${translationId}/books.json`)
        .pipe(Effect.mapError((e) => NetworkError.make({ message: e.message })));
      if (res.status === 404) return yield* Effect.fail(RepoError.cases.TranslationNotFound.make({ id: translationId }));
      if (res.status < 200 || res.status >= 300) {
        return yield* Effect.fail(NetworkError.make({ message: `HTTP ${res.status}` }));
      }
      const json = yield* res.json.pipe(
        Effect.mapError((e) => NetworkError.make({ message: e.message })),
      );
      const parsed = yield* decodeBooks(json).pipe(
        Effect.mapError((e) => SchemaMismatch.make({ details: e.message })),
      );
      return parsed.books.map((b) => ({
        id: b.id,
        firstChapter: b.firstChapterNumber,
        lastChapter: b.lastChapterNumber,
      }));
    });

  return { getChapter, getTranslations, getBooks };
});

export const HelloAoBibleRepositoryLayer = Layer.effect(BibleRepository, makeHelloAoBibleRepository);
