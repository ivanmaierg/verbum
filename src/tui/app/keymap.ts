// Why: one definition of the keys. messageForKey (keys.ts) handles a key
// only through this keymap, and the keys view (CLAVES) lists its rows. So the
// list a reader sees cannot drift from the keys that work: a key is added
// here once, with its label and its description, and both follow.

import type { ReaderAction, ReaderState } from "@/tui/reader/reader-reducer";
import { AppMessage } from "@/tui/app/messages";

export type Screen = "welcome" | "reader";

// Where a key works. The order is the order of the groups in the keys view.
export const KEY_CONTEXTS = ["reading", "palette", "chapter-grid", "verse-grid", "translations", "welcome", "keys"] as const;
export type KeyContext = (typeof KEY_CONTEXTS)[number];

// The group names of the keys view (English: the view's content is scanned).
export const CONTEXT_TITLES: Record<KeyContext, string> = {
  reading: "Reading",
  palette: "Palette",
  "chapter-grid": "Chapter grid",
  "verse-grid": "Verse grid",
  translations: "Translation picker",
  welcome: "Welcome",
  keys: "This list",
};

type Handler = (state: ReaderState) => AppMessage | undefined;

// One row of the keymap: what the reader presses and what it does.
export interface Binding {
  // The keys as the view shows them ("↑ ↓", "Tab Enter").
  readonly label: string;
  readonly description: string;
  // The keys that messageForKey handles, by key name.
  readonly handlers?: Readonly<Record<string, Handler>>;
  // Every printable character (a prompt without an input element).
  readonly printable?: (state: ReaderState, character: string) => AppMessage | undefined;
  // The keys of this row that the focused text input handles itself (typing,
  // Enter). messageForKey leaves them alone. Printable characters are not
  // listed: an input takes every one of them.
  readonly input?: readonly string[];
}

const act = (action: ReaderAction): Handler => () => AppMessage.DispatchedReaderAction({ action });
const send = (message: AppMessage): Handler => () => message;
const ENTER = ["return", "enter"] as const;

const quit: Binding = { label: "q", description: "quit", handlers: { q: send(AppMessage.RequestedQuit()) } };
const showKeys: Binding = { label: "?", description: "show the keys", handlers: { "?": send(AppMessage.OpenedKeys()) } };

const welcomeQuery = (state: ReaderState) => (state.kind === "awaiting" ? state.query : "");

// Where the reader types (the palette, the welcome prompt), q quits only
// while nothing is typed. After the first character it is a letter, so a
// query can hold a q. Ctrl+C quits everywhere (the host handles it).
const quitWhenEmpty: Binding = {
  label: "q",
  description: "quit, when nothing is typed",
  handlers: { q: (state) => (welcomeQuery(state) === "" ? AppMessage.RequestedQuit() : undefined) },
};
// Enter on the welcome prompt opens what was typed; an empty prompt does nothing.
const submitWelcome: Handler = (state) =>
  welcomeQuery(state).trim() === "" ? undefined : AppMessage.DispatchedReaderAction({ action: { type: "QuerySubmitted" } });

export const KEYMAP: Record<KeyContext, readonly Binding[]> = {
  reading: [
    { label: "↑ ↓", description: "move one verse", handlers: { up: act({ type: "CursorMovedUp" }), down: act({ type: "CursorMovedDown" }) } },
    { label: "[ ]", description: "previous and next page", handlers: { "[": act({ type: "PageRetreated" }), "]": act({ type: "PageAdvanced" }) } },
    { label: "n p", description: "next and previous chapter", handlers: { n: act({ type: "ChapterAdvanced" }), p: act({ type: "ChapterRetreated" }) } },
    { label: "t", description: "pick a translation", handlers: { t: act({ type: "TranslationPickerOpened" }) } },
    // The option turns only while a chapter is on screen.
    { label: "r", description: "red letter on or off", handlers: { r: (state) => (state.kind === "loaded" ? AppMessage.ToggledRedLetter() : undefined) } },
    { label: "/", description: "open the palette", handlers: { "/": act({ type: "PaletteReopened" }) } },
    showKeys,
    quit,
  ],
  palette: [
    { label: "type", description: "a reference, a book or a command", input: [] },
    { label: "↑ ↓", description: "move through the rows", handlers: { up: act({ type: "SuggestionMovedUp" }), down: act({ type: "SuggestionMovedDown" }) } },
    { label: "Tab", description: "complete the selected row", handlers: { tab: act({ type: "SuggestionAccepted" }) } },
    { label: "Enter", description: "open the selected row", input: ENTER },
    { label: "Esc", description: "return to the view behind", handlers: { escape: act({ type: "PaletteDismissed" }) } },
    quitWhenEmpty,
  ],
  "chapter-grid": [
    {
      label: "← ↑ ↓ →",
      description: "move in the grid",
      handlers: {
        left: act({ type: "ChapterGridMovedLeft" }),
        up: act({ type: "ChapterGridMovedUp" }),
        down: act({ type: "ChapterGridMovedDown" }),
        right: act({ type: "ChapterGridMovedRight" }),
      },
    },
    { label: "type", description: "a chapter number", input: [] },
    { label: "Tab Enter", description: "open the chapter", handlers: { tab: act({ type: "SuggestionAccepted" }) }, input: ENTER },
    { label: "Esc", description: "back to the books", handlers: { escape: act({ type: "PickerBackedOut" }) } },
    // No q: the input holds the book name, so q is always a letter here.
  ],
  "verse-grid": [
    {
      label: "← ↑ ↓ →",
      description: "move in the grid",
      handlers: {
        left: act({ type: "VersePickerMovedLeft" }),
        up: act({ type: "VersePickerMovedUp" }),
        down: act({ type: "VersePickerMovedDown" }),
        right: act({ type: "VersePickerMovedRight" }),
      },
    },
    { label: "Tab Enter", description: "open at the verse", handlers: { tab: act({ type: "VersePickerAccepted" }), return: act({ type: "VersePickerAccepted" }), enter: act({ type: "VersePickerAccepted" }) } },
    { label: "Esc", description: "close the grid", handlers: { escape: act({ type: "VersePickerCancelled" }) } },
    showKeys,
    quit,
  ],
  // The filter takes every letter (q included: Quechua), so q does not quit
  // here, and the favorite is Tab, not a letter.
  translations: [
    { label: "type", description: "filter the list", input: [] },
    { label: "↑ ↓", description: "move through the list", handlers: { up: act({ type: "TranslationPickerMovedUp" }), down: act({ type: "TranslationPickerMovedDown" }) } },
    { label: "Tab", description: "favorite on or off", handlers: { tab: act({ type: "TranslationFavoriteToggled" }) } },
    { label: "Enter", description: "switch to the translation", input: ENTER },
    { label: "Esc", description: "close the picker", handlers: { escape: act({ type: "TranslationPickerDismissed" }) } },
  ],
  // The welcome screen has no input element: the keys type the reference.
  welcome: [
    {
      label: "type",
      description: "a reference",
      printable: (state, character) => AppMessage.DispatchedReaderAction({ action: { type: "QueryTyped", query: welcomeQuery(state) + character } }),
    },
    {
      label: "Backspace",
      description: "remove the last character",
      handlers: {
        backspace: (state) => AppMessage.DispatchedReaderAction({ action: { type: "QueryTyped", query: [...welcomeQuery(state)].slice(0, -1).join("") } }),
      },
    },
    { label: "Enter", description: "open what was typed", handlers: { return: submitWelcome, enter: submitWelcome } },
    {
      label: "/ Tab ↑ ↓",
      description: "open the palette",
      handlers: {
        "/": send(AppMessage.OpenedPaletteFromWelcome()),
        tab: send(AppMessage.OpenedPaletteFromWelcome()),
        up: send(AppMessage.OpenedPaletteFromWelcome()),
        down: send(AppMessage.OpenedPaletteFromWelcome()),
      },
    },
    quitWhenEmpty,
  ],
  keys: [
    { label: "↑ ↓", description: "scroll", handlers: { up: send(AppMessage.ScrolledKeys({ by: -1 })), down: send(AppMessage.ScrolledKeys({ by: 1 })) } },
    { label: "Esc", description: "close this list", handlers: { escape: send(AppMessage.ClosedKeys()) } },
    quit,
  ],
};

// contextFor — where the next key goes. The keys view is over everything.
// The translation picker and the verse grid are over a chapter. A load and
// the error page take the reading keys (the reducer ignores what does not
// apply).
export function contextFor(screen: Screen, state: ReaderState, keysOpen: boolean): KeyContext {
  if (keysOpen) return "keys";
  if (state.kind === "loaded" && state.translationPicker !== null) return "translations";
  if (screen === "welcome") return "welcome";
  if (state.kind === "awaiting") return state.phase === "chapter" ? "chapter-grid" : "palette";
  if (state.kind === "loaded" && state.versePicker !== null) return "verse-grid";
  return "reading";
}

// A row of the keys view: a group name, a key with its description, or a
// blank row between groups.
export type KeysRow =
  | { readonly kind: "header"; readonly title: string }
  | { readonly kind: "binding"; readonly label: string; readonly description: string }
  | { readonly kind: "blank" };

// keysViewRows — the keymap as the rows of the keys view: every context, in
// order, with its name and its bindings.
export function keysViewRows(): KeysRow[] {
  return KEY_CONTEXTS.flatMap((context, i): KeysRow[] => [
    ...(i > 0 ? [{ kind: "blank" } as const] : []),
    { kind: "header", title: CONTEXT_TITLES[context] },
    ...KEYMAP[context].map((b) => ({ kind: "binding", label: b.label, description: b.description }) as const),
  ]);
}

// maxKeysScroll — the last scroll position: the list's last row is then the
// last visible row. Zero when the whole list fits in `capacity` rows.
export function maxKeysScroll(capacity: number): number {
  return Math.max(0, keysViewRows().length - Math.max(1, capacity));
}
