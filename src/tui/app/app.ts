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
import { FetchChapter, FetchTranslations } from "@/tui/app/fetch-chapter";
import { messageForKey } from "@/tui/app/keys";
import { readerView, welcomeView } from "@/tui/app/view";

const sameLoad = (s: ReaderState, ref: { book: string; chapter: number }, translationId: string) =>
  s.kind === "loading" &&
  s.ref.book === ref.book &&
  s.ref.chapter === ref.chapter &&
  s.translationId === translationId;

// A fetch result applies only to the load it answers (book, chapter and
// translation). The user can open the palette or pick another translation
// and start another load before the first one returns.
export const isStaleResult = (
  state: ReaderState,
  action: ReaderAction,
  translationId: string,
): boolean => {
  if (action.type === "PassageFetched") return !sameLoad(state, action.passage.reference, translationId);
  if (action.type === "FetchFailed") return !sameLoad(state, action.ref, translationId);
  return false;
};

// The Commands a reader transition needs: a chapter load when a new load
// starts (another book, chapter or translation), the translation list when
// the picker opens.
const commandsFor = (prev: ReaderState, next: ReaderState) => {
  const startsLoad =
    next.kind === "loading" &&
    (prev.kind !== "loading" ||
      prev.ref.book !== next.ref.book ||
      prev.ref.chapter !== next.ref.chapter ||
      prev.translationId !== next.translationId);
  const opensPicker =
    next.kind === "loaded" &&
    next.translationPicker !== null &&
    next.translationPicker.status === "loading" &&
    !(prev.kind === "loaded" && prev.translationPicker !== null);
  return [
    ...(startsLoad && next.kind === "loading"
      ? [FetchChapter.make({ ref: next.ref, translationId: next.translationId })]
      : []),
    ...(opensPicker ? [FetchTranslations.make({})] : []),
  ];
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
      const next = readerReducer(prev, action);
      return $.evolve({ reader: next, spinnerFrame: 0 }).run(...commandsFor(prev, next));
    },
    SettledChapterFetch: ($, { action, translationId }) => {
      const prev = $.model.reader;
      if (isStaleResult(prev, action, translationId)) return $.model;
      return $.evolve({ reader: readerReducer(prev, action) });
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
