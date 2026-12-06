// Why: the Effect UI component needs Schemas for its Model and messages. The
// reader's state and actions are already plain, well-typed data owned by the
// pure readerReducer, so they are declared as opaque Schemas here instead of
// being described a second time field by field (follow-up: full Schemas if
// the message log or devtools need to encode them).

import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import type { ReaderAction, ReaderState } from "@/tui/reader/reader-reducer";
import type { DimmedPage } from "@/tui/app/session";

const isObjectWith =
  (key: string) =>
  (u: unknown): boolean =>
    typeof u === "object" && u !== null && key in u;

export const ReaderStateSchema = Schema.declare(
  (u): u is ReaderState => isObjectWith("kind")(u),
);

export const DimmedPageSchema = Schema.declare(
  (u): u is DimmedPage => isObjectWith("passage")(u),
);

export const ReaderActionSchema = Schema.declare(
  (u): u is ReaderAction => isObjectWith("type")(u),
);

export { ReferenceSchema } from "@/core/protocol";

// Messages are facts, past tense, verb first (Effect UI naming).
export const AppMessage = UiSchema.TaggedEnum({
  // Any key on the welcome screen opens the reader.
  PressedKeyOnWelcome: {},
  // A reader action, from a key or an input.
  DispatchedReaderAction: { action: ReaderActionSchema },
  // A chapter fetch finished (PassageFetched or FetchFailed) for this translation.
  SettledChapterFetch: { translationId: Schema.String, action: ReaderActionSchema },
  // The loading spinner advanced one frame.
  TickedSpinner: {},
  // The terminal window changed width.
  ResizedTerminal: { columns: Schema.Number },
  RequestedQuit: {},
});

export type AppMessage = typeof AppMessage.Type;
