// Why: the palette (INDEX) lists what a query can open, in three sections:
// References, Books, Commands. The list is a pure function of the query, so
// the reducer and the view compute the same rows and the selection is one
// index into them.
//
// Only what the app can serve is listed.

import type { BookSuggestion } from "@/domain/book-suggestions";
import { displayNameFor } from "@/domain/book-suggestions";
import { chaptersForBook } from "@/domain/book-chapters";
import { parseReference } from "@/domain/reference";

import type { ThemeChoice } from "@/core/protocol";

// A Theme command switches to one theme: "theme-terminal", "theme-fresco"...
export type ThemeCommandId = `theme-${ThemeChoice}`;

export type PaletteCommandId = "switch-translation" | "red-letter" | ThemeCommandId | "keys" | "quit";

// themeOfCommand — the theme a command switches to, or undefined when the
// command is not a Theme command.
export function themeOfCommand(id: PaletteCommandId | undefined): ThemeChoice | undefined {
  return id?.startsWith("theme-") === true ? (id.slice("theme-".length) as ThemeChoice) : undefined;
}

export type PaletteItem =
  // A reference to open. `query` is the text that parseReference accepts.
  | { readonly kind: "reference"; readonly label: string; readonly detail: string; readonly query: string }
  // A book to browse: accepting it opens its chapter grid.
  | { readonly kind: "book"; readonly label: string; readonly detail: string; readonly suggestion: BookSuggestion }
  | { readonly kind: "command"; readonly label: string; readonly detail: string; readonly id: PaletteCommandId };

const COMMANDS: ReadonlyArray<{ id: PaletteCommandId; label: string; detail?: string }> = [
  { id: "switch-translation", label: "Switch translation" },
  // Turns the red letter option on or off (the app keeps the option).
  { id: "red-letter", label: "Red letter" },
  // Switch the theme (the app keeps and saves the choice, ADR 0012).
  { id: "theme-terminal", label: "Theme terminal", detail: "the terminal's colors" },
  { id: "theme-fresco", label: "Theme Fresco", detail: "for a dark terminal" },
  { id: "theme-incunable", label: "Theme Incunable", detail: "for a light terminal" },
  { id: "theme-auto", label: "Theme auto", detail: "Fresco or Incunable" },
  // Opens the keys view (CLAVES).
  { id: "keys", label: "Show keybindings" },
  { id: "quit", label: "Quit" },
];

// The chapter and verse part at the end of a query: "3", "3:16", "3:16-18"
// (a range is recognised as a chapter part, but the parser does not open it).
const CHAPTER_PART = /^(.*?)\s*(\d+)((?::\d+(?:-\d+)?)?)$/;

// bookPartOf — the query without its chapter and verse part: "john 3:16" is
// "john". The book suggestions are computed for this part.
export function bookPartOf(query: string): string {
  const typed = CHAPTER_PART.exec(query.trim());
  return typed !== null && typed[1]!.trim() !== "" ? typed[1]! : query;
}

const chapterWord = (n: number) => (n === 1 ? "1 chapter" : `${n} chapters`);

const uniqueBooks = (suggestions: readonly BookSuggestion[]): BookSuggestion[] => {
  const seen = new Set<string>();
  return suggestions.filter((s) => (seen.has(s.canonical) ? false : (seen.add(s.canonical), true)));
};

// paletteItems — the rows for `query`. `books` are the book suggestions for
// the book part of the query (the reducer keeps them in its state).
// `canSwitchTranslation` is false when no chapter is behind the palette.
export function paletteItems(
  query: string,
  books: readonly BookSuggestion[],
  canSwitchTranslation: boolean,
): PaletteItem[] {
  const q = query.trim();
  const matches = uniqueBooks(books);

  // References: the query as typed, when it parses, then the same chapter
  // and verse in the other books that match.
  const references: PaletteItem[] = [];
  const typed = CHAPTER_PART.exec(q);
  if (typed !== null && typed[1]!.trim() !== "") {
    const chapter = Number(typed[2]);
    const verses = typed[3]!;
    // `text` is what parseReference accepts for the book: the query as typed,
    // or a book's alias. (The parser does not accept "1 John 3" with a space,
    // so the label, which shows the book's name, is not always parseable.)
    const add = (canonical: string, text: string) => {
      const total = chaptersForBook(canonical);
      if (chapter < 1 || chapter > total || !parseReference(text).ok) return;
      const label = `${displayNameFor(canonical)} ${chapter}${verses}`;
      if (references.some((r) => r.label === label)) return;
      references.push({ kind: "reference", label, detail: `chapter ${chapter} of ${total}`, query: text });
    };
    const parsed = parseReference(q);
    if (parsed.ok) add(parsed.value.book, q);
    for (const book of matches) add(book.canonical, `${book.alias} ${chapter}${verses}`);
  }

  const bookItems: PaletteItem[] = matches.map((suggestion) => ({
    kind: "book",
    label: suggestion.displayName,
    detail: chapterWord(chaptersForBook(suggestion.canonical)),
    suggestion,
  }));

  // Commands: every command for an empty query; otherwise the ones with a
  // word that starts with the query.
  const lower = q.toLowerCase();
  const commands: PaletteItem[] = COMMANDS.filter(
    (c) =>
      (c.id !== "switch-translation" || canSwitchTranslation) &&
      (lower === "" || c.label.toLowerCase().split(" ").some((word) => word.startsWith(lower))),
  ).map((c) => ({ kind: "command", label: c.label, detail: c.detail ?? "", id: c.id }));

  return [...references, ...bookItems, ...commands];
}

export interface PaletteSection {
  readonly title: "References" | "Books" | "Commands";
  readonly items: ReadonlyArray<{ readonly index: number; readonly item: PaletteItem }>;
}

// paletteSections — the items under their section headers; an empty section
// is hidden. `index` is the item's place in the whole list (the selection).
export function paletteSections(items: readonly PaletteItem[]): PaletteSection[] {
  const rows = items.map((item, index) => ({ index, item }));
  const section = (title: PaletteSection["title"], kind: PaletteItem["kind"]): PaletteSection => ({
    title,
    items: rows.filter((r) => r.item.kind === kind),
  });
  return [section("References", "reference"), section("Books", "book"), section("Commands", "command")].filter(
    (s) => s.items.length > 0,
  );
}
