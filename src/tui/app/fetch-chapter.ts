// Why: I/O in Effect UI is a Command. FetchChapter asks the core (Verbum) for
// a chapter and answers with a reader action, so the pure readerReducer stays
// the only place that changes reader state.

import { Effect } from "effect";
import { Command } from "effect/ui";
import { Verbum } from "@/core/verbum";
import { AppMessage, ReferenceSchema } from "@/tui/app/messages";

export class FetchChapter extends Command.Service<FetchChapter>()("verbum/FetchChapter", {
  args: { ref: ReferenceSchema },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      return ({ ref }) =>
        verbum.readChapter(ref).pipe(
          Effect.match({
            onSuccess: (passage) =>
              AppMessage.DispatchedReaderAction({ action: { type: "PassageFetched", passage } }),
            onFailure: (reason) =>
              AppMessage.DispatchedReaderAction({ action: { type: "FetchFailed", ref, reason } }),
          }),
        );
    }),
  );
}
