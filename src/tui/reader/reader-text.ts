// Why: the reader's strings and text layout are pure functions of the state,
// shared by the view and tested without a terminal.

import type { ReaderState } from "@/tui/reader/reader-reducer";
import { displayWidth } from "@/tui/reader/display-width";
import { wrapWords } from "@/tui/reader/red-letter";
import { GLYPHS, type Glyphs } from "@/tui/chrome/chrome";

export { truncateWidth } from "@/tui/reader/display-width";

// The page (the frieze, the verses and the HUD) is at most 76 columns, the
// width of the approved mock; a narrower terminal gives it every column.
export const PAGE_MAX_WIDTH = 76;

export function pageWidthFor(terminalColumns: number): number {
  return Math.min(PAGE_MAX_WIDTH, terminalColumns);
}

// hintsFor — the key hints of a state, least needed first: when the frame is
// narrow, hints are dropped from the left (fitHints).
export function hintsFor(state: ReaderState, glyphs: Glyphs = GLYPHS.rich): string[] {
  if (state.kind === "awaiting") {
    if (state.phase === "chapter") {
      return [`Pick a chapter — ${state.bookChosen?.displayName ?? ""}`];
    }
    return [
      "Tab complete",
      "↑↓ suggest",
      "Enter open",
      // Escape returns to the view the palette opened over, when there is one.
      ...(state.returnTo !== undefined ? ["Esc close"] : []),
      // q quits only while nothing is typed; then it is a letter (keymap.ts).
      ...(state.query === "" ? ["q quit"] : []),
    ];
  }
  if (state.kind === "loading") {
    // Another translation of the chapter on screen: name the translation.
    const otherTranslation = state.returnTo !== undefined && state.returnTo.translationId !== state.translationId;
    return [otherTranslation ? `loading ${state.translationName}` : `loading chapter ${state.ref.chapter}`];
  }
  if (state.kind === "loaded") {
    if (state.translationPicker !== null) {
      return ["type to filter", "↑↓ navigate", `Tab ${glyphs.star} favorite`, "Enter select", "Esc dismiss"];
    }
    if (state.versePicker !== null) {
      return ["Pick a verse", "↑↓ row", "←→ cell", "Tab accept", "Esc cancel"];
    }
    return ["r red letter", "↑↓ verse", "[ ] page", "n p chapter", "t translation", "? keys", "/ palette", "q quit"];
  }
  return ["/ palette", "q quit"];
}

// The verse prefix of the approved mock: four columns of margin, the manicule,
// a blank column, the number in three columns, two blank columns. The text
// and its continuation rows start at column 11.
export const PREFIX_LEN = 11;
export const CONTINUATION_INDENT = " ".repeat(PREFIX_LEN);

// wordWrap — the text wrapped by words to `width` columns. With no room
// (width 0 or less) the text is returned as it is.
export function wordWrap(text: string, width: number): string[] {
  if (width <= 0) return [text];
  return wrapWords(text, width).map((line) => line.map((word) => word.text).join(" "));
}

// numberGridRows — the chapter / verse picker as rows of 10 cells.
export const GRID_COLUMNS = 10;

export function numberGridRows(items: readonly number[]): number[][] {
  const rows: number[][] = [];
  for (let i = 0; i < items.length; i += GRID_COLUMNS) {
    rows.push(items.slice(i, i + GRID_COLUMNS));
  }
  return rows;
}
