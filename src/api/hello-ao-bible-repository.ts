// Why: the helloao adapter is a Layer that provides the BibleRepository port.
// It needs an HttpClient (FetchHttpClient in the app, a stub fetch in tests),
// decodes the body with Schema at the boundary, and maps every failure to a
// RepoError, so the error channel of the port stays closed — R4, R12, ADR 0011.
// Every request goes through the API client (api-client.ts), which holds the
// rules of a request: base URL, User-Agent, time limit, size limit.

import { Config, Effect, Layer, Option, Schema } from "effect";
import { API_BASE_URL_VARIABLE, LARGE_REQUEST_TIMEOUT, makeApiClient, type ApiClientOptions } from "@/api/api-client";
import { BibleRepository } from "@/application/ports/bible-repository";
import { ChapterNotFound, NetworkError, SchemaMismatch, RepoError } from "@/domain/errors";
import type { Chapter, TextSpan, Verse } from "@/domain/passage";
import type { BookId } from "@/domain/book-id";
import { isTranslationId, makeTranslationId, type Translation, type TranslationId } from "@/domain/translations";
import { inertText } from "@/domain/inert-text";
import {
  RawBooksResponseSchema,
  RawChapterResponseSchema,
  RawTranslationsResponseSchema,
  RawVerseSchema,
  RawVerseTextItemSchema,
  type RawVerse,
} from "@/api/schemas";

const isTextItem = Schema.is(RawVerseTextItemSchema);

// toVerse — joins the text segments (plain strings and { text } items) with
// one space. Every other item is skipped: { noteId } footnote refs
// (footnotes are out of v1 scope), { lineBreak } breaks (the
// lines join with a space), { heading } inline headings (not verse text),
// and any shape verbum does not know.
// The segments marked wordsOfJesus become spans of the joined text; two
// marked segments with nothing unmarked between them are one span.
// Every segment is made inert first (no control codes), so the spans count
// the characters of the text the app shows.
function toVerse(number: number, items: RawVerse["content"]): Verse {
  const segments = items.flatMap((x) =>
    typeof x === "string"
      ? [{ text: inertText(x), jesus: false }]
      : isTextItem(x)
        ? [{ text: inertText(x.text), jesus: x.wordsOfJesus === true }]
        : [],
  );
  const joined = segments.map((s) => s.text).join(" ");
  const text = joined.trim();
  // The offset of `text` inside `joined`: spans move by it and stay inside the text.
  const shift = joined.length - joined.trimStart().length;
  const spans: TextSpan[] = [];
  let at = 0;
  let previousWasJesus = false;
  for (const segment of segments) {
    const start = Math.max(0, at - shift);
    const end = Math.min(text.length, at + segment.text.length - shift);
    if (segment.jesus && end > start) {
      const last = spans[spans.length - 1];
      if (previousWasJesus && last !== undefined) spans[spans.length - 1] = { start: last.start, end };
      else spans.push({ start, end });
    }
    previousWasJesus = segment.jesus;
    at += segment.text.length + 1;
  }
  return spans.length === 0 ? { number, text } : { number, text, wordsOfJesus: spans };
}

const isRawVerse = Schema.is(RawVerseSchema);
const decodeChapter = Schema.decodeUnknownEffect(RawChapterResponseSchema);
const decodeTranslations = Schema.decodeUnknownEffect(RawTranslationsResponseSchema);
const decodeBooks = Schema.decodeUnknownEffect(RawBooksResponseSchema);

export const makeHelloAoBibleRepositoryWith = (options: ApiClientOptions = {}) => Effect.gen(function* () {
  const api = yield* makeApiClient(options);

  const getChapter = (translationId: TranslationId, book: BookId, chapter: number) =>
    Effect.gen(function* () {
      const res = yield* api.get(`/${translationId}/${book}/${chapter}.json`);

      if (res.status === 404) return yield* Effect.fail(ChapterNotFound.make({ chapter }));
      if (res.status < 200 || res.status >= 300) {
        return yield* Effect.fail(NetworkError.make({ message: `HTTP ${res.status}` }));
      }

      const parsed = yield* decodeChapter(res.json).pipe(
        Effect.mapError((e) => SchemaMismatch.make({ details: inertText(e.message) })),
      );

      // A verse item without a number or without a content list fails
      // RawVerseSchema, decodes as the catch-all member and is dropped here
      // (an unknown future shape must not fail the whole chapter). The items
      // inside a verse's content never drop it: toVerseText skips them.
      const verses: Verse[] = parsed.chapter.content
        .filter(isRawVerse)
        .map((v) => toVerse(v.number, v.content));

      const result: Chapter = { translationId, book, chapter, verses, source: "network" };
      return result;
    });

  // getTranslations — the API's list, sorted by language then name. The
  // language is the API's languageEnglishName ("English", "Arabic"), not the
  // translation's own English name.
  const getTranslations = () =>
    Effect.gen(function* () {
      const res = yield* api.get("/available_translations.json", LARGE_REQUEST_TIMEOUT);
      if (res.status < 200 || res.status >= 300) {
        return yield* Effect.fail(NetworkError.make({ message: `HTTP ${res.status}` }));
      }
      const parsed = yield* decodeTranslations(res.json).pipe(
        Effect.mapError((e) => SchemaMismatch.make({ details: inertText(e.message) })),
      );
      const translations: Translation[] = parsed.translations.map((raw) => ({
        id: makeTranslationId(raw.id),
        name: inertText(raw.name),
        language: inertText(raw.language),
        languageEnglishName: inertText(raw.languageEnglishName ?? raw.englishName),
        textDirection: raw.textDirection ?? "ltr",
      }));
      return translations.sort(
        (a, b) =>
          a.languageEnglishName.localeCompare(b.languageEnglishName) || a.name.localeCompare(b.name),
      );
    });

  const getBooks = (translationId: TranslationId) =>
    Effect.gen(function* () {
      const res = yield* api.get(`/${translationId}/books.json`);
      if (res.status === 404) return yield* Effect.fail(RepoError.cases.TranslationNotFound.make({ id: translationId }));
      if (res.status < 200 || res.status >= 300) {
        return yield* Effect.fail(NetworkError.make({ message: `HTTP ${res.status}` }));
      }
      const parsed = yield* decodeBooks(res.json).pipe(
        Effect.mapError((e) => SchemaMismatch.make({ details: inertText(e.message) })),
      );
      return parsed.books.map((b) => ({
        id: inertText(b.id),
        firstChapter: b.firstChapterNumber,
        lastChapter: b.lastChapterNumber,
      }));
    });

  // The guards. A translation id and a chapter number become part of the
  // request URL: a value of another shape fails here, before any request.
  // The API's own list is filtered the same way, so the picker never offers
  // an id the adapter would refuse.
  const unknownTranslation = (id: TranslationId) => Effect.fail(RepoError.cases.TranslationNotFound.make({ id }));
  const isChapterNumber = (chapter: number) => Number.isSafeInteger(chapter) && chapter >= 1;

  return {
    getChapter: (translationId: TranslationId, book: BookId, chapter: number) =>
      !isTranslationId(translationId)
        ? unknownTranslation(translationId)
        : !isChapterNumber(chapter)
          ? Effect.fail(ChapterNotFound.make({ chapter }))
          : getChapter(translationId, book, chapter),
    getTranslations: () => Effect.map(getTranslations(), (list) => list.filter((t) => isTranslationId(t.id))),
    getBooks: (translationId: TranslationId) =>
      isTranslationId(translationId) ? getBooks(translationId) : unknownTranslation(translationId),
  };
});

// The adapter of the app: the base URL is the default API, or the value of
// VERBUM_API_BASE_URL (an https URL) when the variable is set.
export const makeHelloAoBibleRepository = Config.option(Config.String(API_BASE_URL_VARIABLE)).pipe(
  Effect.orElseSucceed(() => Option.none<string>()),
  Effect.flatMap((setting) => makeHelloAoBibleRepositoryWith({ baseUrlSetting: Option.getOrUndefined(setting) })),
);

export const HelloAoBibleRepositoryLayer = Layer.effect(BibleRepository, makeHelloAoBibleRepository);
