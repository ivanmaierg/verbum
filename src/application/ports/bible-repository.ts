// Why: the port keeps use cases decoupled from HTTP. It is an Effect service:
// use cases `yield* BibleRepository`, and an adapter Layer (HTTP, cache, test
// stub) provides it — R3, ADR 0011.

import { Context } from "effect";
import type { Effect } from "effect";
import type { BookId } from "@/domain/book-id";
import type { Translation, TranslationId } from "@/domain/translations";
import type { Chapter } from "@/domain/passage";
import type { RepoError } from "@/domain/errors";

export interface BibleRepositoryShape {
  readonly getChapter: (
    translationId: TranslationId,
    book: BookId,
    chapter: number,
  ) => Effect.Effect<Chapter, RepoError>;
  // Every translation the source offers, sorted by language then name.
  readonly getTranslations: () => Effect.Effect<ReadonlyArray<Translation>, RepoError>;
}

export class BibleRepository extends Context.Service<BibleRepository, BibleRepositoryShape>()(
  "verbum/BibleRepository",
) {}
