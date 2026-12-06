// Why: I/O in Effect UI is a Command. These ask the core (Verbum) and answer
// with reader actions, so the pure readerReducer stays the only place that
// changes reader state.

import { Effect, Schema } from "effect";
import { makeTranslationId } from "@/domain/translations";
import { Command } from "effect/ui";
import { Verbum } from "@/core/verbum";
import { AppMessage, ReferenceSchema } from "@/tui/app/messages";

export class FetchChapter extends Command.Service<FetchChapter>()("verbum/FetchChapter", {
  args: { ref: ReferenceSchema, translationId: Schema.String },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      return ({ ref, translationId }) =>
        verbum.readChapter(ref, makeTranslationId(translationId)).pipe(
          Effect.match({
            onSuccess: (passage) =>
              AppMessage.SettledChapterFetch({ translationId, action: { type: "PassageFetched", passage } }),
            onFailure: (reason) =>
              AppMessage.SettledChapterFetch({ translationId, action: { type: "FetchFailed", ref, reason } }),
          }),
        );
    }),
  );
}

// FetchTranslations — the list for the translation picker (cached by the core).
export class FetchTranslations extends Command.Service<FetchTranslations>()(
  "verbum/FetchTranslations",
  { success: AppMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      return () =>
        verbum.listTranslations.pipe(
          Effect.match({
            onSuccess: (translations) =>
              AppMessage.DispatchedReaderAction({
                action: { type: "TranslationsFetched", translations: [...translations] },
              }),
            onFailure: () =>
              AppMessage.DispatchedReaderAction({ action: { type: "TranslationFetchFailed" } }),
          }),
        );
    }),
  );
}
