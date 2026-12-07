import { parseReference } from "@/domain/reference";
import { suggestBooks } from "@/domain/book-suggestions";
import { chaptersForBook } from "@/domain/book-chapters";
import { bookIdFromCanonical } from "@/domain/book-id";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";
import type { Translation, TranslationId } from "@/domain/translations";
// The state and action types come from their Schemas (reader-state.ts).
import type { ReaderAction, ReaderState } from "@/tui/reader/reader-state";
import { fixedPages, pageEndFor, pageStartFor, type Paginate } from "@/tui/reader/reader-layout";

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
    // Book phase: re-suggest and auto-highlight the top match so Tab/Enter
    // accept the obvious choice without arrow-down first (fzf-style).
    const suggestions = suggestBooks(a.query);
    return {
      ...s,
      query: a.query,
      parseError: null,
      suggestions,
      selectedIndex: suggestions.length > 0 ? 0 : -1,
      phase: "book",
      bookChosen: null,
      chapters: [],
    };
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
    // Book phase: try parseReference; on failure, fall back to picking the
    // highlighted suggestion so "john" + Enter enters chapter phase for John.
    const result = parseReference(s.query);
    if (result.ok) return { kind: "loading", ref: result.value, intent: "view", ...seedTranslation };
    if (s.suggestions.length > 0 && s.selectedIndex >= 0) {
      const chosen = s.suggestions[s.selectedIndex];
      const n = chaptersForBook(chosen.canonical);
      const chapters = Array.from({ length: n }, (_, i) => i + 1);
      return { ...s, phase: "chapter", bookChosen: chosen, chapters, selectedIndex: 0, suggestions: [], query: `${chosen.displayName} ` };
    }
    return { ...s, parseError: result.error };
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

  FetchFailed: (s: ReaderState, a: Extract<ReaderAction, { type: "FetchFailed" }>): ReaderState =>
    s.kind === "loading"
      ? { kind: "network-error", ref: a.ref, reason: a.reason, translationId: s.translationId, translationName: s.translationName }
      : s,

  ChapterAdvanced: (s: ReaderState, _a: Extract<ReaderAction, { type: "ChapterAdvanced" }>): ReaderState =>
    s.kind === "loaded"
      ? { kind: "loading", ref: { ...s.ref, chapter: s.ref.chapter + 1, verses: { start: 1, end: 1 } }, intent: "view", translationId: s.translationId, translationName: s.translationName }
      : s,

  ChapterRetreated: (s: ReaderState, _a: Extract<ReaderAction, { type: "ChapterRetreated" }>): ReaderState => {
    if (s.kind !== "loaded") return s;
    if (s.ref.chapter <= 1) return s;
    return { kind: "loading", ref: { ...s.ref, chapter: s.ref.chapter - 1, verses: { start: 1, end: 1 } }, intent: "view", translationId: s.translationId, translationName: s.translationName };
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

  SuggestionMovedDown: (s: ReaderState, _a: Extract<ReaderAction, { type: "SuggestionMovedDown" }>): ReaderState => {
    if (s.kind !== "awaiting" || s.suggestions.length === 0) return s;
    const next = Math.min(s.selectedIndex + 1, s.suggestions.length - 1);
    return { ...s, selectedIndex: next };
  },

  SuggestionMovedUp: (s: ReaderState, _a: Extract<ReaderAction, { type: "SuggestionMovedUp" }>): ReaderState => {
    if (s.kind !== "awaiting" || s.suggestions.length === 0) return s;
    const next = Math.max(s.selectedIndex - 1, 0);
    return { ...s, selectedIndex: next };
  },

  SuggestionAccepted: (s: ReaderState, _a: Extract<ReaderAction, { type: "SuggestionAccepted" }>): ReaderState => {
    if (s.kind !== "awaiting" || s.selectedIndex < 0) return s;
    const seedTranslation: TranslationFields = { translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };
    if (s.phase === "book") {
      const chosen = s.suggestions[s.selectedIndex];
      const n = chaptersForBook(chosen.canonical);
      const chapters = Array.from({ length: n }, (_, i) => i + 1);
      return { ...s, phase: "chapter", bookChosen: chosen, chapters, selectedIndex: 0, suggestions: [], query: `${chosen.displayName} ` };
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
    const chosen = s.suggestions[s.selectedIndex];
    const n = chaptersForBook(chosen.canonical);
    const chapters = Array.from({ length: n }, (_, i) => i + 1);
    return { ...s, phase: "chapter", bookChosen: chosen, chapters, selectedIndex: 0, suggestions: [], query: `${chosen.displayName} ` };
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
    return { kind: "loading", ref: s.ref, intent: "view", translationId: chosen.id, translationName: chosen.name };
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

// paginate — how the chapter splits into pages; the app passes the paging of
// the terminal (reader-layout.ts).
export function readerReducer(
  state: ReaderState,
  action: ReaderAction,
  paginate: Paginate = DEFAULT_PAGES,
): ReaderState {
  return (handlers[action.type] as (s: ReaderState, a: ReaderAction, p: Paginate) => ReaderState)(
    state,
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
