// Why: a terminal lays text out in columns, not in UTF-16 units. A wide
// character takes 2 columns and a combining mark takes none, so padding and
// truncating with String.length shifts everything to the right of the text
// (the translation picker's right border, defect A5).

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// displayWidth — the columns `text` takes in a terminal.
export function displayWidth(text: string): number {
  return Bun.stringWidth(text);
}

// fitWidth — `text` in exactly `width` columns: padded with spaces, or cut at
// a grapheme boundary with an ellipsis. A wide character that would be split
// is dropped and its column padded.
export function fitWidth(text: string, width: number): string {
  if (width <= 0) return "";
  const full = displayWidth(text);
  if (full <= width) return text + " ".repeat(width - full);
  let out = "";
  let used = 0;
  for (const { segment } of segmenter.segment(text)) {
    const w = displayWidth(segment);
    if (used + w > width - 1) break;
    out += segment;
    used += w;
  }
  return out + "…" + " ".repeat(width - used - 1);
}

export const HINT_SEPARATOR = "  •  ";

// fitHints — the key hints joined, dropping hints from the left until the
// rest fits in `width` columns. The last hints are the ones a reader needs
// most (palette, quit).
export function fitHints(hints: readonly string[], width: number, separator: string = HINT_SEPARATOR): string {
  for (let from = 0; from < hints.length; from++) {
    const line = hints.slice(from).join(separator);
    if (displayWidth(line) <= width) return line;
  }
  return "";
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
