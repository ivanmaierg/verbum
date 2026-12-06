// Why: the whole TUI as one Effect UI component on @effect/ui-opentui.
// The pure readerReducer still owns every reader transition; this component
// adds what React used to do: the screen switch, keys (a Subscription), the
// fetch (the FetchChapter Command), the spinner tick and the terminal width.

import { Duration, Schema, Stream } from "effect";
import { Subscription } from "effect/ui";
import { OpenTui, OpenTuiCommand, OpenTuiSubscription } from "@effect/ui-opentui";
import { initialReaderState, readerReducer, type ReaderAction, type ReaderState } from "@/tui/reader/reader-reducer";
import { boxWidthFor } from "@/tui/reader/reader-text";
import { AppMessage, ReaderStateSchema } from "@/tui/app/messages";
import { FetchChapter } from "@/tui/app/fetch-chapter";
import { messageForKey } from "@/tui/app/keys";
import { readerView, welcomeView } from "@/tui/app/view";

const sameRef = (a: ReaderState, ref: { book: string; chapter: number }) =>
  a.kind === "loading" && a.ref.book === ref.book && a.ref.chapter === ref.chapter;

// A fetch result applies only to the load it answers. The user can open the
// palette and start another load before the first one returns.
export const isStaleResult = (state: ReaderState, action: ReaderAction): boolean => {
  if (action.type === "PassageFetched") return !sameRef(state, action.passage.reference);
  if (action.type === "FetchFailed") return !sameRef(state, action.ref);
  return false;
};

export const App = OpenTui.component({
  name: "VerbumApp",
  props: Schema.Struct({ columns: Schema.Number }),
  model: Schema.Struct({
    screen: Schema.Literals(["welcome", "reader"]),
    reader: ReaderStateSchema,
    spinnerFrame: Schema.Number,
    columns: Schema.Number,
  }),
  message: AppMessage,
}).make({
  init: ($) => ({
    screen: "welcome" as const,
    reader: initialReaderState,
    spinnerFrame: 0,
    columns: $.props.columns,
  }),
  update: {
    PressedKeyOnWelcome: ($) => $.evolve({ screen: "reader" as const }),
    DispatchedReaderAction: ($, { action }) => {
      const prev = $.model.reader;
      if (isStaleResult(prev, action)) return $.model;
      const next = readerReducer(prev, action);
      const startsLoad =
        next.kind === "loading" &&
        (prev.kind !== "loading" ||
          prev.ref.book !== next.ref.book ||
          prev.ref.chapter !== next.ref.chapter);
      const updated = $.evolve({ reader: next, spinnerFrame: 0 });
      return startsLoad && next.kind === "loading"
        ? updated.run(FetchChapter.make({ ref: next.ref }))
        : updated;
    },
    TickedSpinner: ($) => $.evolve({ spinnerFrame: (n) => n + 1 }),
    ResizedTerminal: ($, { columns }) => $.evolve({ columns }),
    RequestedQuit: ($) => $.run(OpenTuiCommand.quit()),
  },
  subscriptions: ({ model }) => [
    OpenTuiSubscription.onKeyPress(
      ({ key, ctrl, meta }) => messageForKey(model.screen, model.reader, key, { ctrl, meta }),
      { preventDefault: true },
    ),
    // The spinner ticks only while a chapter loads.
    model.reader.kind === "loading" &&
      Subscription.make(
        "spinner",
        Stream.tick(Duration.millis(80)).pipe(Stream.map(() => AppMessage.TickedSpinner())),
      ),
    OpenTuiSubscription.onResize(({ width }) => AppMessage.ResizedTerminal({ columns: width })),
  ],
  view: (h, model) =>
    model.screen === "welcome"
      ? welcomeView(h)
      : readerView(h, model.reader, model.spinnerFrame, boxWidthFor(model.columns)),
});
