// Why: the reader's strings and text layout are pure functions of the state,
// shared by the view and tested without a terminal.

import type { ReaderState } from "@/tui/reader/reader-reducer";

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

export function bottomTitleFor(state: ReaderState): string {
  if (state.kind === "awaiting") {
    if (state.phase === "chapter") {
      return ` Pick a chapter — ${state.bookChosen?.displayName ?? ""} `;
    }
    return " Tab complete  •  ↑↓ suggest  •  Enter open  •  q quit ";
  }
  if (state.kind === "loading") {
    return " loading…  •  q quit ";
  }
  if (state.kind === "loaded") {
    if (state.translationPicker !== null) {
      return " ↑↓ navigate  •  Enter select  •  Esc dismiss  •  type to filter ";
    }
    if (state.versePicker !== null) {
      return " Pick a verse  •  ↑↓ row  •  ←→ cell  •  Tab accept  •  Esc cancel ";
    }
    return " ↑↓ verse  •  [ ] page  •  n p chapter  •  t translation  •  / palette  •  q quit ";
  }
  return " / palette  •  q quit ";
}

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
    } else if (current.length + 1 + word.length <= width) {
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
