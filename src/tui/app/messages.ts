// Why: the Effect UI component needs Schemas for its Model and messages. The
// reader's state and actions have full Schemas (reader-state.ts), so every
// message and every Model value encodes to JSON for the message log, replay
// and devtools.

import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { PassageSchema } from "@/core/protocol";
import { ReaderActionSchema } from "@/tui/reader/reader-state";

export { ReaderActionSchema, ReaderStateSchema } from "@/tui/reader/reader-state";
export { ReferenceSchema } from "@/core/protocol";

// The page shown dimmed while the next chapter loads.
export const DimmedPageSchema = Schema.Struct({
  passage: PassageSchema,
  cursorIndex: Schema.Number,
  pageStartIndex: Schema.Number,
});

export type DimmedPage = typeof DimmedPageSchema.Type;

// Messages are facts, past tense, verb first (Effect UI naming).
export const AppMessage = UiSchema.TaggedEnum({
  // The palette was opened from the welcome screen ("/", Tab or an arrow).
  OpenedPaletteFromWelcome: {},
  // A reader action, from a key or an input.
  DispatchedReaderAction: { action: ReaderActionSchema },
  // A chapter fetch finished (PassageFetched or FetchFailed) for this translation.
  SettledChapterFetch: { translationId: Schema.String, action: ReaderActionSchema },
  // The loading spinner advanced one frame.
  TickedSpinner: {},
  // The rain of the welcome screen advanced one frame.
  TickedRain: {},
  // The terminal window changed size.
  ResizedTerminal: { columns: Schema.Number, rows: Schema.Number },
  RequestedQuit: {},
});

export type AppMessage = typeof AppMessage.Type;
