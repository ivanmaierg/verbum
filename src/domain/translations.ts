// Why: a branded TranslationId prevents raw "BSB" strings from leaking across
// layers — R6. DEFAULT_TRANSLATION_ID lives in the domain (not the CLI) so that
// every future consumer (TUI, programmatic API) shares a single source.

export type TranslationId = string & { readonly __brand: "TranslationId" };

export interface Translation {
  id: TranslationId;
  name: string;
  language: string;
  languageEnglishName: string;
  textDirection: "ltr" | "rtl";
}

// The shape of a translation id: letters, digits, "_" and "-", at most 64
// characters. Every id of the API fits ("BSB", "eng_kjv"). An id becomes part
// of a request URL and of a cache file name, so a path separator, a dot, a
// query or a space must never be in one.
const TRANSLATION_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function isTranslationId(s: string): s is TranslationId {
  return TRANSLATION_ID.test(s);
}

// makeTranslationId brands a string and does not check it: the id can come
// from the user or from a file. The places that build a URL or a file name
// from an id (the API adapter, the chapter cache) check it with
// isTranslationId and fail with TranslationNotFound.
export function makeTranslationId(s: string): TranslationId {
  return s as TranslationId;
}

// Raw "BSB" is intentionally isolated here — any other file using the literal
// is a review-blocker.
export const DEFAULT_TRANSLATION_ID: TranslationId = makeTranslationId("BSB");
