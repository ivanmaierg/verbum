// Why: I/O in Effect UI is a Command. FetchChapter runs the getChapter use
// case against the app's BibleRepository and answers with a reader action,
// so the pure readerReducer stays the only place that changes reader state.

import { Effect } from "effect";
import { Command } from "effect/ui";
import { getChapter } from "@/application/get-chapter";
import { BibleRepository } from "@/application/ports/bible-repository";
import { AppMessage, ReferenceSchema } from "@/tui/app/messages";

export class FetchChapter extends Command.Service<FetchChapter>()("verbum/FetchChapter", {
  args: { ref: ReferenceSchema },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const repo = yield* BibleRepository;
      return ({ ref }) =>
        getChapter(ref).pipe(
          Effect.provideService(BibleRepository, repo),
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
