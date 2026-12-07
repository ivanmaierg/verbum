// Why: plain TypeScript types for the passage aggregate so that domain and
// application layers never import Zod — R4, R7.
// Verse is intentionally flat (number + text string) because the api adapter
// owns content-flattening before handing values to the domain.

import type { TranslationId } from "@/domain/translations";
import type { BookId } from "@/domain/book-id";
import type { Reference } from "@/domain/reference";

// A part of a verse's text: UTF-16 offsets into `text`, `end` not included.
export type TextSpan = { readonly start: number; readonly end: number };

// wordsOfJesus — the parts of the text that are the words of Jesus, in order,
// when the translation marks them (the red letter option). Absent when the
// verse has none.
export type Verse = { number: number; text: string; wordsOfJesus?: ReadonlyArray<TextSpan> };

// Where a copy of a chapter came from: the memory of this run, the disk
// cache, or the network. The repository chain sets it; the TUI shows it as
// the cache tier.
export type ChapterSource = "memory" | "disk" | "network";

export type Chapter = {
  translationId: TranslationId;
  book: BookId;
  chapter: number;
  verses: Verse[];
  source?: ChapterSource;
};

// Passage is what the use case surfaces: a Reference resolved to its verse(s).
export type Passage = {
  reference: Reference;
  verses: Verse[];
  source?: ChapterSource;
};
