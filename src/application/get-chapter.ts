import { Effect } from "effect";
import type { Reference } from "@/domain/reference";
import type { Passage } from "@/domain/passage";
import type { RepoError } from "@/domain/errors";
import { BibleRepository } from "@/application/ports/bible-repository";
import { DEFAULT_TRANSLATION_ID, type TranslationId } from "@/domain/translations";

export const getChapter = (
  ref: Reference,
  translationId: TranslationId = DEFAULT_TRANSLATION_ID,
): Effect.Effect<Passage, RepoError, BibleRepository> =>
  Effect.gen(function* () {
    const repo = yield* BibleRepository;
    const chapter = yield* repo.getChapter(translationId, ref.book, ref.chapter);
    return { reference: ref, verses: chapter.verses };
  });
