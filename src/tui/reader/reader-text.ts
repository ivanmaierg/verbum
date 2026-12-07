// Why: the reader's strings and text layout are pure functions of the state,
// shared by the view and tested without a terminal.

import type { ReaderState } from "@/tui/reader/reader-reducer";
import { HINT_SEPARATOR, displayWidth, fitHints } from "@/tui/reader/display-width";

export const PAGE_MAX_WIDTH = 70;

// boxWidth — the reading box is at most 70 columns, at least 40, and keeps a
// 2-column margin on each side of the terminal.
export function boxWidthFor(terminalColumns: number): number {
  return Math.min(PAGE_MAX_WIDTH, Math.max(40, terminalColumns - 4));
}

export function titleFor(state: ReaderState): string {
  switch (state.kind) {
    case "awaiting":
      return " verbum ";
    case "loading":
    case "loaded":
    case "network-error":
      return ` ${state.ref.book} ${state.ref.chapter} — ${state.translationName} `;
  }
}

// hintsFor — the key hints of a state, least needed first: when the frame is
// narrow, hints are dropped from the left (fitHints).
export function hintsFor(state: ReaderState): string[] {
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
      "q quit",
    ];
  }
  if (state.kind === "loading") {
    return ["loading…", "q quit"];
  }
  if (state.kind === "loaded") {
    if (state.translationPicker !== null) {
      return ["type to filter", "↑↓ navigate", "Tab ★ favorite", "Enter select", "Esc dismiss"];
    }
    if (state.versePicker !== null) {
      return ["Pick a verse", "↑↓ row", "←→ cell", "Tab accept", "Esc cancel"];
    }
    return ["↑↓ verse", "[ ] page", "n p chapter", "t translation", "/ palette", "q quit"];
  }
  return ["/ palette", "q quit"];
}

// bottomTitleFor — the hints in the frame's bottom border. `width` is the
// columns the border has for them; without it every hint is kept.
export function bottomTitleFor(state: ReaderState, width = Number.POSITIVE_INFINITY): string {
  const hints = hintsFor(state);
  const line = fitHints(hints, width - 2);
  // A single hint that does not fit (a long book name) is cut, not dropped.
  const shown = line === "" && hints.length > 0 ? truncateWidth(hints[hints.length - 1]!, Math.max(0, width - 2)) : line;
  return shown === "" ? "" : ` ${shown} `;
}

// truncateWidth — `text` cut to at most `width` columns, with an ellipsis.
export function truncateWidth(text: string, width: number): string {
  if (displayWidth(text) <= width) return text;
  let out = "";
  for (const ch of text) {
    if (displayWidth(out + ch) > width - 1) break;
    out += ch;
  }
  return width <= 0 ? "" : out + "…";
}

export { HINT_SEPARATOR };

// Prefix layout matches docs/ui-sketches.md Reading view (line 122):
//   "▶ 16 For God..." or "  16 For God..." — 5 chars before text, 5-space continuation.
export const PREFIX_LEN = 5;
export const CONTINUATION_INDENT = " ".repeat(PREFIX_LEN);

export function wordWrap(text: string, width: number): string[] {
  if (width <= 0) return [text];
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (current.length === 0) {
      current = word;
    } else if (displayWidth(current) + 1 + displayWidth(word) <= width) {
      current += " " + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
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
