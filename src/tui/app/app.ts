// Why: the whole TUI as one Effect UI component on @effect/ui-opentui.
// The pure readerReducer still owns every reader transition; this component
// adds what React used to do: the screen switch, keys (a Subscription), the
// fetch (the FetchChapter Command), the spinner tick and the terminal width.

import { Duration, Schema, Stream } from "effect";
import { Subscription } from "effect/ui";
import { OpenTui, OpenTuiCommand, OpenTuiSubscription } from "@effect/ui-opentui";
import {
  initialReaderState,
  readerReducer,
  repaginated,
  selectedPaletteCommand,
  type ReaderAction,
  type ReaderState,
} from "@/tui/reader/reader-reducer";
import { paginateFor } from "@/tui/reader/reader-layout";
import { AppMessage, DimmedPageSchema, ReaderStateSchema } from "@/tui/app/messages";
import { Session } from "@/core/protocol";
import {
  DEFAULT_TRANSLATION,
  dimmedAfter,
  favoritesToSave,
  resumeState,
  sessionToSave,
  translationAfter,
  withCurrentTranslation,
} from "@/tui/app/session";
import { FetchChapter, FetchTranslations, RememberFavorites, RememberSession } from "@/tui/app/fetch-chapter";
import { messageForKey } from "@/tui/app/keys";
import { readerView, screen, welcomeView } from "@/tui/app/view";
import { themeFor } from "@/tui/theme/theme";
import { GLYPHS } from "@/tui/chrome/chrome";

const ThemeNameSchema = Schema.Literals(["fresco", "incunable"]);
const ColorDepthSchema = Schema.Literals(["truecolor", "ansi256", "ansi16", "none"]);
const GlyphModeSchema = Schema.Literals(["rich", "plain"]);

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
// the picker opens, a session save when the position changed, and a
// favorites save when a toggle changed them.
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
    ...((session) => (session === undefined ? [] : [RememberSession.make({ session })]))(
      sessionToSave(prev, next),
    ),
    ...((change) => (change === undefined ? [] : [RememberFavorites.make(change)]))(
      favoritesToSave(prev, next),
    ),
  ];
};

// One frame of the welcome screen's rain (the mock's rate).
export const RAIN_TICK_MS = 110;

// screenAfter — the screen after a reader action.
//   - Enter on the welcome screen's prompt opens the reader (the chapter, or
//     the palette when the query needs one more step).
//   - Escape in a palette with nothing behind it returns to the welcome
//     screen.
export function screenAfter(screen: "welcome" | "reader", prev: ReaderState, action: ReaderAction): "welcome" | "reader" {
  if (screen === "welcome") return action.type === "QuerySubmitted" ? "reader" : "welcome";
  const nothingBehind = prev.kind === "awaiting" && prev.phase === "book" && prev.returnTo === undefined;
  return action.type === "PaletteDismissed" && nothingBehind ? "welcome" : "reader";
}

export const App = OpenTui.component({
  name: "VerbumApp",
  // resume: the saved session, if any — the app then skips the welcome screen.
  // theme and colors: what run-tui learned from the terminal (theme.ts).
  props: Schema.Struct({
    columns: Schema.Number,
    rows: Schema.Number,
    resume: Schema.NullOr(Session),
    theme: ThemeNameSchema,
    colors: ColorDepthSchema,
    glyphs: GlyphModeSchema,
    // false: no animation (VERBUM_NO_MOTION, or a terminal that is not interactive).
    motion: Schema.Boolean,
  }),
  model: Schema.Struct({
    screen: Schema.Literals(["welcome", "reader"]),
    reader: ReaderStateSchema,
    // The translation being read; a reference from the palette keeps it.
    translation: Schema.Struct({ id: Schema.String, name: Schema.String }),
    // The previous page, shown dimmed while the next chapter loads.
    dimmed: Schema.NullOr(DimmedPageSchema),
    spinnerFrame: Schema.Number,
    // The terminal size: the views fit it, and the chapter pages follow it.
    columns: Schema.Number,
    rows: Schema.Number,
    // The theme (Fresco or Incunable) and the colors the terminal shows.
    theme: ThemeNameSchema,
    colors: ColorDepthSchema,
    // The glyph set: the design's, or the plain fallbacks (chrome.ts).
    glyphs: GlyphModeSchema,
    // Whether anything moves, and the frame of the welcome screen's rain.
    motion: Schema.Boolean,
    rainTick: Schema.Number,
  }),
  message: AppMessage,
}).make({
  init: ($) => {
    const resume = $.props.resume;
    if (resume === null) {
      return $.set({
        screen: "welcome" as const,
        reader: initialReaderState,
        translation: DEFAULT_TRANSLATION,
        dimmed: null,
        spinnerFrame: 0,
        columns: $.props.columns,
        rows: $.props.rows,
        theme: $.props.theme,
        colors: $.props.colors,
        glyphs: $.props.glyphs,
        motion: $.props.motion,
        rainTick: 0,
      });
    }
    const reader = resumeState(resume);
    return $.set({
      screen: "reader" as const,
      reader,
      translation: { id: resume.translationId, name: resume.translationName },
      dimmed: null,
      spinnerFrame: 0,
      columns: $.props.columns,
      rows: $.props.rows,
      theme: $.props.theme,
      colors: $.props.colors,
      glyphs: $.props.glyphs,
      motion: $.props.motion,
      rainTick: 0,
    }).run(FetchChapter.make({ ref: resume.ref, translationId: resume.translationId }));
  },
  update: {
    OpenedPaletteFromWelcome: ($) => $.evolve({ screen: "reader" as const }),
    DispatchedReaderAction: ($, { action }) => {
      const prev = $.model.reader;
      // Enter on the palette's Quit command: the app exits (the reducer cannot).
      if (action.type === "QuerySubmitted" && selectedPaletteCommand(prev) === "quit") {
        return $.run(OpenTuiCommand.quit());
      }
      const paginate = paginateFor($.model.columns, $.model.rows);
      const next = withCurrentTranslation(prev, readerReducer(prev, action, paginate), $.model.translation);
      return $.evolve({
        screen: screenAfter($.model.screen, prev, action),
        reader: next,
        translation: translationAfter(next, $.model.translation),
        dimmed: dimmedAfter(prev, next, $.model.dimmed),
        spinnerFrame: 0,
      }).run(...commandsFor(prev, next));
    },
    SettledChapterFetch: ($, { action, translationId }) => {
      const prev = $.model.reader;
      if (isStaleResult(prev, action, translationId)) return $.model;
      const next = readerReducer(prev, action, paginateFor($.model.columns, $.model.rows));
      return $.evolve({
        reader: next,
        translation: translationAfter(next, $.model.translation),
        dimmed: dimmedAfter(prev, next, $.model.dimmed),
      }).run(...commandsFor(prev, next));
    },
    TickedSpinner: ($) => $.evolve({ spinnerFrame: (n) => n + 1 }),
    TickedRain: ($) => $.evolve({ rainTick: (n) => n + 1 }),
    // A new size changes the pages: the page start follows the cursor.
    ResizedTerminal: ($, { columns, rows }) =>
      $.evolve({ columns, rows, reader: repaginated($.model.reader, paginateFor(columns, rows)) }),
    RequestedQuit: ($) => $.run(OpenTuiCommand.quit()),
  },
  subscriptions: ({ model }) => [
    OpenTuiSubscription.onKeyPress(
      ({ key, ctrl, meta, sequence }) => messageForKey(model.screen, model.reader, key, { ctrl, meta, sequence }),
      { preventDefault: true },
    ),
    // The spinner ticks only while a chapter loads with nothing to show.
    model.reader.kind === "loading" &&
      model.dimmed === null &&
      Subscription.make(
        "spinner",
        Stream.tick(Duration.millis(80)).pipe(Stream.map(() => AppMessage.TickedSpinner())),
      ),
    // The rain of the welcome screen, unless motion is off.
    model.screen === "welcome" &&
      model.motion &&
      Subscription.make(
        "rain",
        Stream.tick(Duration.millis(RAIN_TICK_MS)).pipe(Stream.map(() => AppMessage.TickedRain())),
      ),
    // A paste on the welcome screen goes into its prompt.
    model.screen === "welcome" &&
      OpenTuiSubscription.onPaste(({ text }) =>
        AppMessage.DispatchedReaderAction({
          action: {
            type: "QueryTyped",
            query: (model.reader.kind === "awaiting" ? model.reader.query : "") + text.replace(/[\r\n]+/g, " "),
          },
        }),
      ),
    OpenTuiSubscription.onResize(({ width, height }) => AppMessage.ResizedTerminal({ columns: width, rows: height })),
  ],
  view: (h, model) => {
    const theme = themeFor(model.theme, model.colors);
    const size = { columns: model.columns, rows: model.rows };
    return screen(
      h,
      size,
      model.screen === "welcome"
        ? welcomeView(h, { theme, glyphs: GLYPHS[model.glyphs] }, size, model.reader, model.translation, model.rainTick)
        : readerView(
            h,
            { theme, glyphs: GLYPHS[model.glyphs] },
            model.reader,
            model.translation,
            model.spinnerFrame,
            size,
            model.dimmed,
          ),
    );
  },
});
