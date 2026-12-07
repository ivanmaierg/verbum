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
import { AppMessage, ReaderStateSchema } from "@/tui/app/messages";
import { Session, ThemeChoice } from "@/core/protocol";
import {
  DEFAULT_TRANSLATION,
  favoritesToSave,
  resumeState,
  sessionToSave,
  translationAfter,
  withCurrentTranslation,
} from "@/tui/app/session";
import {
  FetchChapter,
  FetchTranslations,
  RememberFavorites,
  RememberRedLetter,
  RememberSession,
  RememberTheme,
} from "@/tui/app/fetch-chapter";
import { messageForKey } from "@/tui/app/keys";
import { maxKeysScroll } from "@/tui/app/keymap";
import { keysCapacity } from "@/tui/app/overlay-view";
import { readerView, screen, welcomeView } from "@/tui/app/view";
import { themeFor, themeNameFor } from "@/tui/theme/theme";
import { themeOfCommand } from "@/tui/reader/palette-items";
import { GLYPHS } from "@/tui/chrome/chrome";
import { ARRIVAL_TICKS, LOAD_TICK_MS, isLoadVisible } from "@/tui/chrome/loading";

// The terminal's theme mode: dark, light, or null when it does not say.
const TerminalModeSchema = Schema.NullOr(Schema.Literals(["dark", "light"]));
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

// startsLoad — a transition that begins a new load: another book, chapter or
// translation than the one already loading.
export const startsLoad = (prev: ReaderState, next: ReaderState): boolean =>
  next.kind === "loading" &&
  (prev.kind !== "loading" ||
    prev.ref.book !== next.ref.book ||
    prev.ref.chapter !== next.ref.chapter ||
    prev.translationId !== next.translationId);

// The live state of a load: the frames it has lasted (it shows only after
// about 150 ms), and the frames the joined manicules still show after it.
export interface LoadClock {
  readonly loadTicks: number;
  readonly arrival: number;
}

// clockAfterKey — a new load starts its clock; any key ends the arrival.
export const clockAfterKey = (prev: ReaderState, next: ReaderState, clock: LoadClock): LoadClock => ({
  loadTicks: startsLoad(prev, next) ? 0 : clock.loadTicks,
  arrival: 0,
});

// clockAfterFetch — a chapter that lands after a visible load shows the
// joined manicules for a moment; a load that was not visible shows nothing.
// A failed load shows nothing either: its notice says what happened.
export const clockAfterFetch = (prev: ReaderState, next: ReaderState, clock: LoadClock, motion: boolean): LoadClock => {
  const landed = prev.kind === "loading" && next.kind === "loaded" && next.notice === undefined;
  return { loadTicks: 0, arrival: landed && motion && isLoadVisible(clock.loadTicks) ? ARRIVAL_TICKS : 0 };
};

// clockAfterTick — one frame: a running load is one frame older, and the
// arrival one frame shorter.
export const clockAfterTick = (reader: ReaderState, clock: LoadClock): LoadClock => ({
  loadTicks: reader.kind === "loading" ? clock.loadTicks + 1 : clock.loadTicks,
  arrival: Math.max(0, clock.arrival - 1),
});

// The Commands a reader transition needs: a chapter load when a new load
// starts (another book, chapter or translation), the translation list when
// the picker opens, a session save when the position changed, and a
// favorites save when a toggle changed them.
const commandsFor = (prev: ReaderState, next: ReaderState) => {
  const opensPicker =
    next.kind === "loaded" &&
    next.translationPicker !== null &&
    next.translationPicker.status === "loading" &&
    !(prev.kind === "loaded" && prev.translationPicker !== null);
  return [
    ...(startsLoad(prev, next) && next.kind === "loading"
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
  // theme: the theme to start with (VERBUM_THEME, the saved choice, or the
  // terminal theme). colors and terminalMode: what run-tui learned from the
  // terminal (theme.ts). Without a terminalMode, auto draws Fresco.
  props: Schema.Struct({
    columns: Schema.Number,
    rows: Schema.Number,
    resume: Schema.NullOr(Session),
    theme: ThemeChoice,
    terminalMode: Schema.optionalKey(TerminalModeSchema),
    colors: ColorDepthSchema,
    glyphs: GlyphModeSchema,
    // false: no animation (VERBUM_NO_MOTION, or a terminal that is not interactive).
    motion: Schema.Boolean,
    // The saved red letter option (off by default).
    redLetter: Schema.Boolean,
    // false: a single page at any width (VERBUM_SPREAD=off).
    spread: Schema.Boolean,
  }),
  model: Schema.Struct({
    screen: Schema.Literals(["welcome", "reader"]),
    reader: ReaderStateSchema,
    // The translation being read; a reference from the palette keeps it.
    translation: Schema.Struct({ id: Schema.String, name: Schema.String }),
    // The frames the current load has lasted, and the frames the joined
    // manicules still show after a load (chrome/loading.ts).
    loadTicks: Schema.Number,
    arrival: Schema.Number,
    // The terminal size: the views fit it, and the chapter pages follow it.
    columns: Schema.Number,
    rows: Schema.Number,
    // The double page is allowed: a terminal of 156 columns or more then
    // shows two pages (reader-layout.ts).
    spread: Schema.Boolean,
    // The theme choice (a Theme command of the palette changes it), the
    // terminal's mode (for auto) and the colors the terminal shows.
    theme: ThemeChoice,
    terminalMode: TerminalModeSchema,
    colors: ColorDepthSchema,
    // The glyph set: the design's, or the plain fallbacks (chrome.ts).
    glyphs: GlyphModeSchema,
    // Whether anything moves, and the frame of the welcome screen's rain.
    motion: Schema.Boolean,
    rainTick: Schema.Number,
    // The red letter option: the words of Jesus in the rubric color.
    redLetter: Schema.Boolean,
    // The keys view (CLAVES): open over the screen at this scroll position,
    // or null when it is closed.
    keys: Schema.NullOr(Schema.Struct({ scroll: Schema.Number })),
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
        loadTicks: 0,
        arrival: 0,
        columns: $.props.columns,
        rows: $.props.rows,
        spread: $.props.spread,
        theme: $.props.theme,
        terminalMode: $.props.terminalMode ?? null,
        colors: $.props.colors,
        glyphs: $.props.glyphs,
        motion: $.props.motion,
        rainTick: 0,
        redLetter: $.props.redLetter,
        keys: null,
      });
    }
    const reader = resumeState(resume);
    return $.set({
      screen: "reader" as const,
      reader,
      translation: { id: resume.translationId, name: resume.translationName },
      loadTicks: 0,
      arrival: 0,
      columns: $.props.columns,
      rows: $.props.rows,
      spread: $.props.spread,
      theme: $.props.theme,
      terminalMode: $.props.terminalMode ?? null,
      colors: $.props.colors,
      glyphs: $.props.glyphs,
      motion: $.props.motion,
      rainTick: 0,
      redLetter: $.props.redLetter,
      keys: null,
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
      const paginate = paginateFor($.model.columns, $.model.rows, $.model.spread);
      const next = withCurrentTranslation(prev, readerReducer(prev, action, paginate), $.model.translation);
      // Enter on the palette's Red letter command: the option turns, and the
      // palette closes (the reducer returned to the view behind it).
      const turnsRedLetter = action.type === "QuerySubmitted" && selectedPaletteCommand(prev) === "red-letter";
      const redLetter = turnsRedLetter ? !$.model.redLetter : $.model.redLetter;
      // Enter on the palette's Show keybindings command: the keys view opens.
      const opensKeys = action.type === "QuerySubmitted" && selectedPaletteCommand(prev) === "keys";
      // Enter on a Theme command: the theme switches at once and is saved.
      const chosenTheme = action.type === "QuerySubmitted" ? themeOfCommand(selectedPaletteCommand(prev)) : undefined;
      return $.evolve({
        screen: screenAfter($.model.screen, prev, action),
        reader: next,
        translation: translationAfter(next, $.model.translation),
        redLetter,
        theme: chosenTheme ?? $.model.theme,
        keys: opensKeys ? { scroll: 0 } : $.model.keys,
        ...clockAfterKey(prev, next, $.model),
      }).run(
        ...commandsFor(prev, next),
        ...(turnsRedLetter ? [RememberRedLetter.make({ on: redLetter })] : []),
        ...(chosenTheme !== undefined ? [RememberTheme.make({ theme: chosenTheme })] : []),
      );
    },
    SettledChapterFetch: ($, { action, translationId }) => {
      const prev = $.model.reader;
      if (isStaleResult(prev, action, translationId)) return $.model;
      const next = readerReducer(prev, action, paginateFor($.model.columns, $.model.rows, $.model.spread));
      return $.evolve({
        reader: next,
        translation: translationAfter(next, $.model.translation),
        ...clockAfterFetch(prev, next, $.model, $.model.motion),
      }).run(...commandsFor(prev, next));
    },
    OpenedKeys: ($) => $.evolve({ keys: { scroll: 0 } }),
    ClosedKeys: ($) => $.evolve({ keys: null }),
    // The scroll stops at the first row and when the last row is on screen.
    ScrolledKeys: ($, { by }) =>
      $.evolve({
        keys:
          $.model.keys === null
            ? null
            : { scroll: Math.min(Math.max(0, $.model.keys.scroll + by), maxKeysScroll(keysCapacity($.model.columns, $.model.rows))) },
      }),
    ToggledRedLetter: ($) =>
      $.evolve({ redLetter: !$.model.redLetter }).run(RememberRedLetter.make({ on: !$.model.redLetter })),
    TickedLoad: ($) => $.evolve(clockAfterTick($.model.reader, $.model)),
    TickedRain: ($) => $.evolve({ rainTick: (n) => n + 1 }),
    // A new size changes the pages: the page start follows the cursor.
    ResizedTerminal: ($, { columns, rows }) =>
      $.evolve({ columns, rows, reader: repaginated($.model.reader, paginateFor(columns, rows, $.model.spread)) }),
    RequestedQuit: ($) => $.run(OpenTuiCommand.quit()),
  },
  subscriptions: ({ model }) => [
    OpenTuiSubscription.onKeyPress(
      ({ key, ctrl, meta, sequence }) =>
        messageForKey(model.screen, model.reader, key, { ctrl, meta, sequence }, model.keys !== null),
      { preventDefault: true },
    ),
    // The load clock ticks while a chapter loads (a load shows only after
    // about 150 ms) and while the joined manicules show after it.
    (model.reader.kind === "loading" || model.arrival > 0) &&
      Subscription.make(
        "load",
        Stream.tick(Duration.millis(LOAD_TICK_MS)).pipe(Stream.map(() => AppMessage.TickedLoad())),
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
    const theme = themeFor(themeNameFor(model.theme, model.terminalMode), model.colors);
    const size = { columns: model.columns, rows: model.rows, spread: model.spread };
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
            size,
            { loadTicks: model.loadTicks, arrival: model.arrival, motion: model.motion },
            model.redLetter,
            model.keys === null ? null : model.keys.scroll,
          ),
    );
  },
});
