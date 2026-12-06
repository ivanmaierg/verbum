// Why: the use case owns slicing (not the adapter) because the port only takes
// (translationId, book, chapter) — it never sees the Reference — so slicing by
// verse range must happen here where Reference is in scope — ADR-DESIGN-1.

import { Effect } from "effect";
import type { Reference } from "@/domain/reference";
import type { Passage } from "@/domain/passage";
import { VerseNotFound, type RepoError } from "@/domain/errors";
import { BibleRepository } from "@/application/ports/bible-repository";
import { DEFAULT_TRANSLATION_ID, type TranslationId } from "@/domain/translations";

export const getPassage = (
  ref: Reference,
  translationId: TranslationId = DEFAULT_TRANSLATION_ID,
): Effect.Effect<Passage, RepoError, BibleRepository> =>
  Effect.gen(function* () {
    const repo = yield* BibleRepository;
    const chapter = yield* repo.getChapter(translationId, ref.book, ref.chapter);

    // Inclusive verse range; filter by verse.number (not array index) so
    // non-contiguous numbering works.
    const { start, end } = ref.verses;
    const sliced = chapter.verses.filter((v) => v.number >= start && v.number <= end);

    if (sliced.length === 0) return yield* Effect.fail(VerseNotFound.make({}));
    return { reference: ref, verses: sliced };
  });
