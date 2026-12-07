import { parseReference } from "@/domain/reference";
import { suggestBooks } from "@/domain/book-suggestions";
import { chaptersForBook } from "@/domain/book-chapters";
import { bookIdFromCanonical } from "@/domain/book-id";
import { displayNameFor } from "@/domain/book-suggestions";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";
import type { Translation, TranslationId } from "@/domain/translations";
// The state and action types come from their Schemas (reader-state.ts).
import type { ReaderAction, ReaderState } from "@/tui/reader/reader-state";
import { fixedPages, pageEndFor, pageStartFor, type Paginate } from "@/tui/reader/reader-layout";
import { bookPartOf, paletteItems, themeOfCommand, type PaletteCommandId, type PaletteItem } from "@/tui/reader/palette-items";

export type { ReaderAction, ReaderState, TranslationPickerSubState } from "@/tui/reader/reader-state";

export const VERSES_PER_PAGE = 15;

type TranslationFields = { translationId: TranslationId; translationName: string };

const MAX_VISIBLE = 50;

// recomputeVisible — the picker rows: the translations that match the query,
// favorites first, then the translation being read, then the rest (every
// group keeps the list's order), at most 50. The list is sorted by language,
// so without this order it opens on 'Auhelawa and Abau.
export function recomputeVisible(
  items: Translation[],
  query: string,
  favorites: readonly TranslationId[] = [],
  current?: TranslationId,
): Translation[] {
  const q = query.trim().toLowerCase();
  const matches =
    q === "" ? items : items.filter((t) => `${t.name} ${t.languageEnglishName}`.toLowerCase().includes(q));
  const isFavorite = (t: Translation) => favorites.includes(t.id);
  const isCurrent = (t: Translation) => t.id === current && !isFavorite(t);
  return [
    ...matches.filter(isFavorite),
    ...matches.filter(isCurrent),
    ...matches.filter((t) => !isFavorite(t) && !isCurrent(t)),
  ].slice(0, MAX_VISIBLE);
}

// The default paging: pages of 15 verses. The app passes the paging of the
// terminal instead (pages that fit its height).
const DEFAULT_PAGES = fixedPages(VERSES_PER_PAGE);

// repaginated — the same chapter and cursor under another paging (after a
// resize): the page start moves to the page that holds the cursor.
export function repaginated(state: ReaderState, paginate: Paginate): ReaderState {
  if (state.kind !== "loaded") return state;
  const pageStartIndex = pageStartFor(paginate(state.passage.verses), state.cursorIndex);
  return pageStartIndex === state.pageStartIndex ? state : { ...state, pageStartIndex };
}

export function withTranslation<T extends TranslationFields>(base: T, src: TranslationFields): T {
  return { ...base, translationId: src.translationId, translationName: src.translationName };
}

type Awaiting = Extract<ReaderState, { kind: "awaiting" }>;
type Loaded = Extract<ReaderState, { kind: "loaded" }>;

// A chapter with its pickers closed and no notice: the page a load leaves.
const pageOf = (s: Loaded): Loaded => {
  const { notice: _notice, ...page } = s;
  return { ...page, versePicker: null, translationPicker: null };
};

// The load of another chapter or translation from a chapter on screen. The
// chapter stays behind the load (returnTo).
const loadFrom = (s: Loaded, chapter: number, translation: TranslationFields): ReaderState => ({
  kind: "loading",
  ref: chapter === s.ref.chapter ? s.ref : { ...s.ref, chapter, verses: { start: 1, end: 1 } },
  intent: "view",
  returnTo: pageOf(s),
  translationId: translation.translationId,
  translationName: translation.translationName,
});

// failureNotice — what the HUD says when a load from a chapter on screen fails.
const failureNotice = (a: Extract<ReaderAction, { type: "FetchFailed" }>, translationName: string): string => {
  const chapter = `${displayNameFor(a.ref.book)} ${a.ref.chapter}`;
  if (a.reason._tag === "ChapterNotFound" || a.reason._tag === "BookNotFound") return `${chapter} is not in ${translationName}`;
  if (a.reason._tag === "NetworkError") return `could not load ${chapter}: network unreachable`;
  return `could not load ${chapter}`;
};

// paletteItemsOf — the palette's rows (References, Books, Commands) for a
// palette in its book phase; empty for every other state. The selection
// (selectedIndex) is an index into this list.
export function paletteItemsOf(state: ReaderState): PaletteItem[] {
  if (state.kind !== "awaiting" || state.phase !== "book") return [];
  return paletteItems(state.query, state.suggestions, state.returnTo?.kind === "loaded");
}

// selectedPaletteCommand — the command on the palette's selected row, if the
// row is a command. The app runs "quit" itself: the reducer cannot exit.
export function selectedPaletteCommand(state: ReaderState): PaletteCommandId | undefined {
  if (state.kind !== "awaiting") return undefined;
  const item = paletteItemsOf(state)[state.selectedIndex];
  return item?.kind === "command" ? item.id : undefined;
}

// A new query in the book phase: the book suggestions for its book part, and
// the top row selected (fzf-style), except for an empty query: Enter on an
// empty palette must not run a command.
const withQuery = (s: Awaiting, query: string): Awaiting => {
  const next: Awaiting = {
    ...s,
    query,
    parseError: null,
    suggestions: suggestBooks(bookPartOf(query)),
    selectedIndex: -1,
    phase: "book",
    bookChosen: null,
    chapters: [],
  };
  return query.trim() !== "" && paletteItemsOf(next).length > 0 ? { ...next, selectedIndex: 0 } : next;
};

// The chapter grid of a book (the palette's second phase).
const chapterPhaseOf = (s: Awaiting, chosen: Awaiting["suggestions"][number]): Awaiting => {
  const chapters = Array.from({ length: chaptersForBook(chosen.canonical) }, (_, i) => i + 1);
  return { ...s, phase: "chapter", bookChosen: chosen, chapters, selectedIndex: 0, suggestions: [], query: `${chosen.displayName} ` };
};

const handlers = {
  QueryTyped: (s: ReaderState, a: Extract<ReaderAction, { type: "QueryTyped" }>): ReaderState => {
    if (s.kind !== "awaiting") return s;
    // Stay in chapter phase when the new query is the chosen book's display
    // name, optionally followed by a space and/or digits (e.g. "John", "John ",
    // "John 1", "John1"). Deleting just the trailing space must NOT kick the
    // user back to book phase — that hides the chapter grid mid-edit and is
    // what produced the "sometimes the chapter menu doesn't show up" bug.
    if (s.phase === "chapter" && s.bookChosen !== null) {
      const dn = s.bookChosen.displayName.toLowerCase();
      const q = a.query.toLowerCase();
      if (q.startsWith(dn)) {
        const rest = q.slice(dn.length);
        if (rest === "" || rest.startsWith(" ") || /^\d/.test(rest)) {
          // Decode digit suffix → grid selection. Optional space between name
          // and digits; multi-digit naturally works ("John 10" / "John10").
          const afterBook = a.query.slice(s.bookChosen.displayName.length);
          const digitMatch = /^\s*(\d+)/.exec(afterBook);
          let selectedIndex = s.selectedIndex;
          if (digitMatch) {
            const n = parseInt(digitMatch[1], 10);
            if (n >= 1 && n <= s.chapters.length) selectedIndex = n - 1;
          }
          return { ...s, query: a.query, parseError: null, selectedIndex };
        }
      }
    }
    // Book phase: list what the query can open and highlight the top row, so
    // Tab and Enter accept the obvious choice without arrow-down first.
    return withQuery(s, a.query);
  },

  QuerySubmitted: (s: ReaderState, _a: Extract<ReaderAction, { type: "QuerySubmitted" }>): ReaderState => {
    if (s.kind !== "awaiting") return s;
    const seedTranslation: TranslationFields = { translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };
    // Chapter phase: Enter commits the highlighted chapter into the verse picker,
    // UNLESS the user typed a colon — in which case they want a direct ref.
    if (s.phase === "chapter" && s.bookChosen !== null) {
      if (s.query.includes(":")) {
        const result = parseReference(s.query);
        return result.ok
          ? { kind: "loading", ref: result.value, intent: "view", ...seedTranslation }
          : { ...s, parseError: result.error };
      }
      if (s.selectedIndex < 0) return s;
      const chapter = s.chapters[s.selectedIndex];
      return {
        kind: "loading",
        ref: { book: bookIdFromCanonical(s.bookChosen.canonical), chapter, verses: { start: 1, end: 1 } },
        intent: "pick-verse",
        ...seedTranslation,
      };
    }
    // Book phase: Enter acts on the selected row. With no row selected, the
    // query itself is tried as a reference.
    const item = paletteItemsOf(s)[s.selectedIndex];
    if (item === undefined || item.kind === "reference") {
      const result = parseReference(item === undefined ? s.query : item.query);
      return result.ok
        ? { kind: "loading", ref: result.value, intent: "view", ...seedTranslation }
        : { ...s, parseError: result.error };
    }
    if (item.kind === "book") return chapterPhaseOf(s, item.suggestion);
    // Commands. Quit is run by the app (the reducer has no way to exit).
    // Red letter is an option of the app: the palette closes, and the app
    // turns the option.
    // Show keybindings is the app's too: the palette closes, and the app
    // opens the keys view. So is a Theme command: the app switches the theme.
    if (item.id === "red-letter" || item.id === "keys" || themeOfCommand(item.id) !== undefined) return s.returnTo ?? s;
    if (item.id === "switch-translation" && s.returnTo?.kind === "loaded") {
      return {
        ...s.returnTo,
        translationPicker: { status: "loading", query: "", items: [], visibleItems: [], selectedIndex: 0, favorites: [] },
      };
    }
    return s;
  },

  PassageFetched: (s: ReaderState, a: Extract<ReaderAction, { type: "PassageFetched" }>, paginate: Paginate): ReaderState => {
    if (s.kind !== "loading") return s;
    const targetVerse = s.ref.verses.start;
    const foundIndex = a.passage.verses.findIndex((v) => v.number === targetVerse);
    const cursorIndex = foundIndex >= 0 ? foundIndex : 0;
    const pageStartIndex = pageStartFor(paginate(a.passage.verses), cursorIndex);
    const versePicker = s.intent === "pick-verse" ? { selectedIndex: 0 } : null;
    return { kind: "loaded", passage: a.passage, ref: s.ref, cursorIndex, pageStartIndex, versePicker, translationPicker: null, translationId: s.translationId, translationName: s.translationName };
  },

  // A failed load returns to the chapter it left, with a notice. Only a load
  // with no chapter behind it (a first reference) becomes the error page.
  FetchFailed: (s: ReaderState, a: Extract<ReaderAction, { type: "FetchFailed" }>): ReaderState => {
    if (s.kind !== "loading") return s;
    if (s.returnTo !== undefined) return { ...s.returnTo, notice: failureNotice(a, s.translationName) };
    return { kind: "network-error", ref: a.ref, reason: a.reason, translationId: s.translationId, translationName: s.translationName };
  },

  // n and p stop at the ends of the book: the chapter stays, and a notice
  // says why. A chapter number the book does not have is never requested.
  ChapterAdvanced: (s: ReaderState, _a: Extract<ReaderAction, { type: "ChapterAdvanced" }>): ReaderState => {
    if (s.kind !== "loaded") return s;
    if (s.ref.chapter >= chaptersForBook(s.ref.book)) return { ...s, notice: "last chapter reached" };
    return loadFrom(s, s.ref.chapter + 1, s);
  },

  ChapterRetreated: (s: ReaderState, _a: Extract<ReaderAction, { type: "ChapterRetreated" }>): ReaderState => {
    if (s.kind !== "loaded") return s;
    if (s.ref.chapter <= 1) return { ...s, notice: "first chapter reached" };
    return loadFrom(s, s.ref.chapter - 1, s);
  },

  // The palette remembers the view it opened over, so Escape can return to it.
  PaletteReopened: (s: ReaderState, _a: Extract<ReaderAction, { type: "PaletteReopened" }>): ReaderState => {
    if (s.kind !== "loaded" && s.kind !== "network-error") return s;
    const returnTo = s.kind === "loaded" ? { ...s, versePicker: null, translationPicker: null } : s;
    return { kind: "awaiting", query: "", parseError: null, suggestions: [], selectedIndex: -1, phase: "book", chapters: [], bookChosen: null, returnTo };
  },

  // Escape in the palette: back to the view behind it, if there is one.
  PaletteDismissed: (s: ReaderState, _a: Extract<ReaderAction, { type: "PaletteDismissed" }>): ReaderState =>
    s.kind === "awaiting" && s.returnTo !== undefined ? s.returnTo : s,

  // The cursor moves inside its page; past the page's last verse it opens the
  // next page, and before its first verse the previous one.
  CursorMovedDown: (s: ReaderState, _a: Extract<ReaderAction, { type: "CursorMovedDown" }>, paginate: Paginate): ReaderState => {
    if (s.kind !== "loaded") return s;
    const total = s.passage.verses.length;
    const pageEnd = pageEndFor(paginate(s.passage.verses), s.pageStartIndex, total);
    if (s.cursorIndex < pageEnd - 1) {
      return { ...s, cursorIndex: s.cursorIndex + 1 };
    }
    if (pageEnd >= total) return s;
    return { ...s, pageStartIndex: pageEnd, cursorIndex: pageEnd };
  },

  CursorMovedUp: (s: ReaderState, _a: Extract<ReaderAction, { type: "CursorMovedUp" }>, paginate: Paginate): ReaderState => {
    if (s.kind !== "loaded") return s;
    if (s.cursorIndex === 0 && s.pageStartIndex === 0) return s;
    if (s.cursorIndex > s.pageStartIndex) {
      return { ...s, cursorIndex: s.cursorIndex - 1 };
    }
    const previous = s.pageStartIndex - 1;
    return { ...s, pageStartIndex: pageStartFor(paginate(s.passage.verses), previous), cursorIndex: previous };
  },

  PageAdvanced: (s: ReaderState, _a: Extract<ReaderAction, { type: "PageAdvanced" }>, paginate: Paginate): ReaderState => {
    if (s.kind !== "loaded") return s;
    const total = s.passage.verses.length;
    const nextPageStart = pageEndFor(paginate(s.passage.verses), s.pageStartIndex, total);
    if (nextPageStart >= total) return s;
    return { ...s, pageStartIndex: nextPageStart, cursorIndex: nextPageStart };
  },

  PageRetreated: (s: ReaderState, _a: Extract<ReaderAction, { type: "PageRetreated" }>, paginate: Paginate): ReaderState => {
    if (s.kind !== "loaded") return s;
    if (s.pageStartIndex === 0) return s;
    const newPageStart = pageStartFor(paginate(s.passage.verses), s.pageStartIndex - 1);
    return { ...s, pageStartIndex: newPageStart, cursorIndex: newPageStart };
  },

  // Down and Up move through the palette's rows (every section).
  SuggestionMovedDown: (s: ReaderState, _a: Extract<ReaderAction, { type: "SuggestionMovedDown" }>): ReaderState => {
    const count = paletteItemsOf(s).length;
    if (s.kind !== "awaiting" || count === 0) return s;
    return { ...s, selectedIndex: Math.min(s.selectedIndex + 1, count - 1) };
  },

  SuggestionMovedUp: (s: ReaderState, _a: Extract<ReaderAction, { type: "SuggestionMovedUp" }>): ReaderState => {
    if (s.kind !== "awaiting" || paletteItemsOf(s).length === 0) return s;
    return { ...s, selectedIndex: Math.max(s.selectedIndex - 1, 0) };
  },

  SuggestionAccepted: (s: ReaderState, _a: Extract<ReaderAction, { type: "SuggestionAccepted" }>): ReaderState => {
    if (s.kind !== "awaiting" || s.selectedIndex < 0) return s;
    const seedTranslation: TranslationFields = { translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };
    if (s.phase === "book") {
      // Tab completes the selected row: a book opens its chapter grid, a
      // reference becomes the query, a command is left alone.
      const item = paletteItemsOf(s)[s.selectedIndex];
      if (item === undefined || item.kind === "command") return s;
      return item.kind === "book" ? chapterPhaseOf(s, item.suggestion) : withQuery(s, item.query);
    }
    if (s.phase === "chapter") {
      if (s.bookChosen === null) return s;
      const chapter = s.chapters[s.selectedIndex];
      return {
        kind: "loading",
        ref: { book: bookIdFromCanonical(s.bookChosen.canonical), chapter, verses: { start: 1, end: 1 } },
        intent: "pick-verse",
        ...seedTranslation,
      };
    }
    return s;
  },

  BookChosen: (s: ReaderState, _a: Extract<ReaderAction, { type: "BookChosen" }>): ReaderState => {
    if (s.kind !== "awaiting" || s.phase !== "book" || s.selectedIndex < 0) return s;
    const item = paletteItemsOf(s)[s.selectedIndex];
    return item?.kind === "book" ? chapterPhaseOf(s, item.suggestion) : s;
  },

  ChapterChosen: (s: ReaderState, _a: Extract<ReaderAction, { type: "ChapterChosen" }>): ReaderState => {
    if (s.kind !== "awaiting" || s.phase !== "chapter" || s.bookChosen === null || s.selectedIndex < 0) return s;
    const chapter = s.chapters[s.selectedIndex];
    return {
      kind: "loading",
      ref: { book: bookIdFromCanonical(s.bookChosen.canonical), chapter, verses: { start: 1, end: 1 } },
      intent: "pick-verse",
      translationId: DEFAULT_TRANSLATION_ID,
      translationName: "Berean Standard Bible",
    };
  },

  VersePickerMovedDown: (s: ReaderState, _a: Extract<ReaderAction, { type: "VersePickerMovedDown" }>): ReaderState => {
    if (s.kind !== "loaded" || s.versePicker === null) return s;
    const max = s.passage.verses.length - 1;
    return { ...s, versePicker: { selectedIndex: Math.min(s.versePicker.selectedIndex + 10, max) } };
  },

  VersePickerMovedUp: (s: ReaderState, _a: Extract<ReaderAction, { type: "VersePickerMovedUp" }>): ReaderState => {
    if (s.kind !== "loaded" || s.versePicker === null) return s;
    return { ...s, versePicker: { selectedIndex: Math.max(s.versePicker.selectedIndex - 10, 0) } };
  },

  VersePickerMovedRight: (s: ReaderState, _a: Extract<ReaderAction, { type: "VersePickerMovedRight" }>): ReaderState => {
    if (s.kind !== "loaded" || s.versePicker === null) return s;
    const max = s.passage.verses.length - 1;
    return { ...s, versePicker: { selectedIndex: Math.min(s.versePicker.selectedIndex + 1, max) } };
  },

  VersePickerMovedLeft: (s: ReaderState, _a: Extract<ReaderAction, { type: "VersePickerMovedLeft" }>): ReaderState => {
    if (s.kind !== "loaded" || s.versePicker === null) return s;
    return { ...s, versePicker: { selectedIndex: Math.max(s.versePicker.selectedIndex - 1, 0) } };
  },

  VersePickerAccepted: (s: ReaderState, _a: Extract<ReaderAction, { type: "VersePickerAccepted" }>, paginate: Paginate): ReaderState => {
    if (s.kind !== "loaded" || s.versePicker === null) return s;
    const cursorIndex = s.versePicker.selectedIndex;
    const pageStartIndex = pageStartFor(paginate(s.passage.verses), cursorIndex);
    return { ...s, cursorIndex, pageStartIndex, versePicker: null };
  },

  VersePickerCancelled: (s: ReaderState, _a: Extract<ReaderAction, { type: "VersePickerCancelled" }>): ReaderState => {
    if (s.kind !== "loaded" || s.versePicker === null) return s;
    return { ...s, versePicker: null };
  },

  PickerBackedOut: (s: ReaderState, _a: Extract<ReaderAction, { type: "PickerBackedOut" }>): ReaderState => {
    if (s.kind !== "awaiting" || s.phase !== "chapter") return s;
    return { ...s, phase: "book", bookChosen: null, chapters: [], selectedIndex: -1, suggestions: suggestBooks(s.query) };
  },

  ChapterGridMovedUp: (s: ReaderState, _a: Extract<ReaderAction, { type: "ChapterGridMovedUp" }>): ReaderState => {
    if (s.kind !== "awaiting" || s.phase !== "chapter" || s.chapters.length === 0) return s;
    return { ...s, selectedIndex: Math.max(s.selectedIndex - 10, 0) };
  },

  ChapterGridMovedDown: (s: ReaderState, _a: Extract<ReaderAction, { type: "ChapterGridMovedDown" }>): ReaderState => {
    if (s.kind !== "awaiting" || s.phase !== "chapter" || s.chapters.length === 0) return s;
    return { ...s, selectedIndex: Math.min(s.selectedIndex + 10, s.chapters.length - 1) };
  },

  ChapterGridMovedLeft: (s: ReaderState, _a: Extract<ReaderAction, { type: "ChapterGridMovedLeft" }>): ReaderState => {
    if (s.kind !== "awaiting" || s.phase !== "chapter" || s.chapters.length === 0) return s;
    return { ...s, selectedIndex: Math.max(s.selectedIndex - 1, 0) };
  },

  ChapterGridMovedRight: (s: ReaderState, _a: Extract<ReaderAction, { type: "ChapterGridMovedRight" }>): ReaderState => {
    if (s.kind !== "awaiting" || s.phase !== "chapter" || s.chapters.length === 0) return s;
    return { ...s, selectedIndex: Math.min(s.selectedIndex + 1, s.chapters.length - 1) };
  },

  TranslationPickerOpened: (s: ReaderState, _a: Extract<ReaderAction, { type: "TranslationPickerOpened" }>): ReaderState => {
    if (s.kind !== "loaded" || s.translationPicker !== null) return s;
    return { ...s, translationPicker: { status: "loading", query: "", items: [], visibleItems: [], selectedIndex: 0, favorites: [] } };
  },

  TranslationsFetched: (s: ReaderState, a: Extract<ReaderAction, { type: "TranslationsFetched" }>): ReaderState => {
    if (s.kind !== "loaded" || s.translationPicker === null) return s;
    const visibleItems = recomputeVisible(a.translations, "", a.favorites, s.translationId);
    return {
      ...s,
      translationPicker: { status: "ready", query: "", items: a.translations, visibleItems, selectedIndex: 0, favorites: a.favorites },
    };
  },

  TranslationFetchFailed: (s: ReaderState, _a: Extract<ReaderAction, { type: "TranslationFetchFailed" }>): ReaderState => {
    if (s.kind !== "loaded" || s.translationPicker === null) return s;
    return { ...s, translationPicker: { ...s.translationPicker, status: "error" } };
  },

  TranslationPickerQueryTyped: (s: ReaderState, a: Extract<ReaderAction, { type: "TranslationPickerQueryTyped" }>): ReaderState => {
    if (s.kind !== "loaded" || s.translationPicker === null) return s;
    const visibleItems = recomputeVisible(s.translationPicker.items, a.query, s.translationPicker.favorites, s.translationId);
    return { ...s, translationPicker: { ...s.translationPicker, query: a.query, visibleItems, selectedIndex: 0 } };
  },

  TranslationPickerMovedUp: (s: ReaderState, _a: Extract<ReaderAction, { type: "TranslationPickerMovedUp" }>): ReaderState => {
    if (s.kind !== "loaded" || s.translationPicker === null || s.translationPicker.status !== "ready") return s;
    return { ...s, translationPicker: { ...s.translationPicker, selectedIndex: Math.max(s.translationPicker.selectedIndex - 1, 0) } };
  },

  TranslationPickerMovedDown: (s: ReaderState, _a: Extract<ReaderAction, { type: "TranslationPickerMovedDown" }>): ReaderState => {
    if (s.kind !== "loaded" || s.translationPicker === null || s.translationPicker.status !== "ready") return s;
    const max = s.translationPicker.visibleItems.length - 1;
    return { ...s, translationPicker: { ...s.translationPicker, selectedIndex: Math.min(s.translationPicker.selectedIndex + 1, max) } };
  },

  TranslationPickerAccepted: (s: ReaderState, _a: Extract<ReaderAction, { type: "TranslationPickerAccepted" }>): ReaderState => {
    if (s.kind !== "loaded" || s.translationPicker === null || s.translationPicker.status !== "ready") return s;
    if (s.translationPicker.visibleItems.length === 0) return s;
    const chosen = s.translationPicker.visibleItems[s.translationPicker.selectedIndex]!;
    return loadFrom(s, s.ref.chapter, { translationId: chosen.id, translationName: chosen.name });
  },

  TranslationPickerDismissed: (s: ReaderState, _a: Extract<ReaderAction, { type: "TranslationPickerDismissed" }>): ReaderState => {
    if (s.kind !== "loaded" || s.translationPicker === null) return s;
    return { ...s, translationPicker: null };
  },

  // Adds or removes the highlighted translation from the favorites. The
  // picker stays open; the highlight follows the translation to its new row.
  TranslationFavoriteToggled: (s: ReaderState, _a: Extract<ReaderAction, { type: "TranslationFavoriteToggled" }>): ReaderState => {
    if (s.kind !== "loaded" || s.translationPicker === null || s.translationPicker.status !== "ready") return s;
    const picker = s.translationPicker;
    const chosen = picker.visibleItems[picker.selectedIndex];
    if (chosen === undefined) return s;
    const favorites = picker.favorites.includes(chosen.id)
      ? picker.favorites.filter((id) => id !== chosen.id)
      : [...picker.favorites, chosen.id];
    const visibleItems = recomputeVisible(picker.items, picker.query, favorites, s.translationId);
    const selectedIndex = Math.max(visibleItems.findIndex((t) => t.id === chosen.id), 0);
    return { ...s, translationPicker: { ...picker, favorites, visibleItems, selectedIndex } };
  },
} satisfies {
  [K in ReaderAction["type"]]: (
    state: ReaderState,
    action: Extract<ReaderAction, { type: K }>,
    paginate: Paginate,
  ) => ReaderState;
};

const withoutNotice = (s: Loaded): Loaded => {
  const { notice: _notice, ...rest } = s;
  return rest;
};

// paginate — how the chapter splits into pages; the app passes the paging of
// the terminal (reader-layout.ts).
export function readerReducer(
  state: ReaderState,
  action: ReaderAction,
  paginate: Paginate = DEFAULT_PAGES,
): ReaderState {
  // A notice lasts until the next action: it is cleared before the action is
  // handled, and the handler may set a new one.
  const current = state.kind === "loaded" && state.notice !== undefined ? withoutNotice(state) : state;
  return (handlers[action.type] as (s: ReaderState, a: ReaderAction, p: Paginate) => ReaderState)(
    current,
    action,
    paginate,
  );
}

export const initialReaderState: ReaderState = {
  kind: "awaiting",
  query: "",
  parseError: null,
  suggestions: [],
  selectedIndex: -1,
  phase: "book",
  chapters: [],
  bookChosen: null,
};
