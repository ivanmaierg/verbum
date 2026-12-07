// Why: I/O in Effect UI is a Command. These ask the core (Verbum) and answer
// with reader actions, so the pure readerReducer stays the only place that
// changes reader state.

import { Effect, Schema } from "effect";
import { makeTranslationId } from "@/domain/translations";
import { Command, Component } from "effect/ui";
import { Session, ThemeChoice } from "@/core/protocol";
import type { PreferencesError } from "@/domain/errors";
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

// FetchTranslations — the list for the translation picker (cached by the
// core) and the saved favorites, which the picker shows first.
export class FetchTranslations extends Command.Service<FetchTranslations>()(
  "verbum/FetchTranslations",
  { success: AppMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      return () =>
        Effect.all([verbum.listTranslations, verbum.favoriteTranslations]).pipe(
          Effect.match({
            onSuccess: ([translations, favorites]) =>
              AppMessage.DispatchedReaderAction({
                action: { type: "TranslationsFetched", translations: [...translations], favorites: [...favorites] },
              }),
            onFailure: () =>
              AppMessage.DispatchedReaderAction({ action: { type: "TranslationFetchFailed" } }),
          }),
        );
    }),
  );
}

// A save that fails (PreferencesError) is not worth an error on screen, but
// it leaves a debug log entry (R4-002), which VERBUM_DEBUG_LOG writes to a
// file (run-tui.ts).
const traceFailedSave =
  (what: string) =>
  <A, R>(save: Effect.Effect<A, PreferencesError, R>): Effect.Effect<void, never, R> =>
    save.pipe(
      Effect.asVoid,
      Effect.catch((error) => Effect.logDebug(`${what} not saved`, error)),
    );

// RememberSession — save where the reader is (Ivan, option B). Never fails.
export class RememberSession extends Command.Service<RememberSession>()("verbum/RememberSession", {
  args: { session: Session },
  // Saves run one at a time, in the order they were issued (R3-003).
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      return ({ session }) =>
        verbum.rememberSession(session).pipe(traceFailedSave("session"), Effect.as(Component.noop));
    }),
  );
}

// RememberFavorites — save one toggle (add or remove one translation). A
// failed save is not worth an error on screen.
export class RememberFavorites extends Command.Service<RememberFavorites>()("verbum/RememberFavorites", {
  args: { translationId: Schema.String, favorite: Schema.Boolean },
  // One at a time, in issue order: a slow earlier toggle never lands after
  // a newer one (R3-003).
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      return ({ translationId, favorite }) =>
        verbum
          .setFavoriteTranslation(makeTranslationId(translationId), favorite)
          .pipe(traceFailedSave("favorite"), Effect.as(Component.noop));
    }),
  );
}

// RememberRedLetter — save the red letter option after a toggle. A failed
// save is not worth an error on screen.
export class RememberRedLetter extends Command.Service<RememberRedLetter>()("verbum/RememberRedLetter", {
  args: { on: Schema.Boolean },
  // One at a time, in issue order: two quick toggles end on the last one.
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      return ({ on }) => verbum.setRedLetter(on).pipe(traceFailedSave("red letter"), Effect.as(Component.noop));
    }),
  );
}

// RememberTheme — save the theme choice after a Theme command of the palette.
// A failed save is not worth an error on screen.
export class RememberTheme extends Command.Service<RememberTheme>()("verbum/RememberTheme", {
  args: { theme: ThemeChoice },
  // One at a time, in issue order: two quick switches end on the last one.
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      return ({ theme }) => verbum.setTheme(theme).pipe(traceFailedSave("theme"), Effect.as(Component.noop));
    }),
  );
}
