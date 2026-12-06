// Why: Ivan's choices (2026-12-06) as pure functions of the reader state:
//   - remember the last translation and position, reopen there (option B);
//   - keep the current chapter visible and dimmed while the next one loads.
// The app component wires them; these stay testable without a terminal.

import type { Session } from "@/core/protocol";
import type { DimmedPage } from "@/tui/app/messages";
import type { ReaderState } from "@/tui/reader/reader-reducer";
import { DEFAULT_TRANSLATION_ID, makeTranslationId } from "@/domain/translations";

export type CurrentTranslation = { readonly id: string; readonly name: string };

export const DEFAULT_TRANSLATION: CurrentTranslation = {
  id: DEFAULT_TRANSLATION_ID,
  name: "Berean Standard Bible",
};

// The page shown dimmed while the next chapter loads (its Schema is in messages.ts).
export type { DimmedPage } from "@/tui/app/messages";

// sessionOf — what to save for a loaded chapter: the chapter, the verse at
// the cursor, and the translation. Nothing for other states.
export function sessionOf(state: ReaderState): Session | undefined {
  if (state.kind !== "loaded") return undefined;
  const verse = state.passage.verses[state.cursorIndex]?.number ?? state.ref.verses.start;
  return {
    ref: { book: state.ref.book, chapter: state.ref.chapter, verses: { start: verse, end: verse } },
    translationId: state.translationId,
    translationName: state.translationName,
  };
}

const sameSession = (a: Session | undefined, b: Session | undefined) =>
  a !== undefined &&
  b !== undefined &&
  a.ref.book === b.ref.book &&
  a.ref.chapter === b.ref.chapter &&
  a.ref.verses.start === b.ref.verses.start &&
  a.translationId === b.translationId;

// sessionToSave — the session to write after a transition, or undefined when
// nothing changed (no write per key press that does not move).
export function sessionToSave(prev: ReaderState, next: ReaderState): Session | undefined {
  const after = sessionOf(next);
  return after !== undefined && !sameSession(sessionOf(prev), after) ? after : undefined;
}

export type FavoriteChange = { readonly translationId: string; readonly favorite: boolean };

// favoritesToSave — the change to write after a transition: the one id a
// toggle added or removed, undefined otherwise. A change, not the whole list,
// so a picker with a stale list (another verbum process saved since) never
// erases what the file holds. Loading the saved favorites into the picker
// (status loading → ready) is not a change to write.
export function favoritesToSave(prev: ReaderState, next: ReaderState): FavoriteChange | undefined {
  if (prev.kind !== "loaded" || next.kind !== "loaded") return undefined;
  const before = prev.translationPicker;
  const after = next.translationPicker;
  if (before === null || after === null || before.status !== "ready") return undefined;
  const added = after.favorites.find((id) => !before.favorites.includes(id));
  if (added !== undefined) return { translationId: added, favorite: true };
  const removed = before.favorites.find((id) => !after.favorites.includes(id));
  return removed === undefined ? undefined : { translationId: removed, favorite: false };
}

// withCurrentTranslation — a reference opened from the palette keeps the
// translation being read (the reducer seeds the default one).
export function withCurrentTranslation(
  prev: ReaderState,
  next: ReaderState,
  current: CurrentTranslation,
): ReaderState {
  if (prev.kind === "awaiting" && next.kind === "loading") {
    return { ...next, translationId: makeTranslationId(current.id), translationName: current.name };
  }
  return next;
}

// translationAfter — the translation being read after a transition.
export function translationAfter(next: ReaderState, current: CurrentTranslation): CurrentTranslation {
  return next.kind === "loaded" ? { id: next.translationId, name: next.translationName } : current;
}

// dimmedAfter — keep the page on screen while its successor loads (n, p, a
// new translation); drop it once anything else is shown.
export function dimmedAfter(
  prev: ReaderState,
  next: ReaderState,
  current: DimmedPage | null,
): DimmedPage | null {
  if (next.kind !== "loading") return null;
  if (prev.kind === "loaded") {
    return { passage: prev.passage, cursorIndex: prev.cursorIndex, pageStartIndex: prev.pageStartIndex };
  }
  return prev.kind === "loading" ? current : null;
}

// resumeState — the reader state that reopens a saved session.
export function resumeState(session: Session): ReaderState {
  return {
    kind: "loading",
    ref: session.ref,
    intent: "view",
    translationId: makeTranslationId(session.translationId),
    translationName: session.translationName,
  };
}
