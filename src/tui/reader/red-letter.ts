// Why: the red letter option draws the words of Jesus in the rubric color.
// A verse knows them as spans of its text (Verse.wordsOfJesus). The page
// wraps the text by words, so the wrap must remember where each word was:
// then every line splits into the parts that are His words and the parts
// that are not.

import type { TextSpan } from "@/domain/passage";
import { displayWidth } from "@/tui/reader/display-width";

// A word of a wrapped line, with its place in the verse's text.
export interface WrappedWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

// wrapWords — the text wrapped by words to `width` columns, like wordWrap
// (reader-text.ts, which is built on this), keeping each word's offsets.
// An empty text is one empty line.
export function wrapWords(text: string, width: number): WrappedWord[][] {
  const words = [...text.matchAll(/\S+/g)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
  if (words.length === 0) return [[]];
  if (width <= 0) return [words];
  const lines: WrappedWord[][] = [];
  let current: WrappedWord[] = [];
  let used = 0;
  for (const word of words) {
    const w = displayWidth(word.text);
    if (current.length === 0) {
      current = [word];
      used = w;
    } else if (used + 1 + w <= width) {
      current.push(word);
      used += 1 + w;
    } else {
      lines.push(current);
      current = [word];
      used = w;
    }
  }
  lines.push(current);
  return lines;
}

// A run of a line in one color.
export interface LinePart {
  readonly text: string;
  readonly jesus: boolean;
}

// lineParts — a wrapped line as runs: the words inside a span are the words
// of Jesus. The words of a run are joined with one space; the space between
// two runs goes to the run that is not His words.
export function lineParts(line: readonly WrappedWord[], spans: ReadonlyArray<TextSpan> | undefined): LinePart[] {
  const inside = (word: WrappedWord) => (spans ?? []).some((span) => word.start >= span.start && word.end <= span.end);
  const parts: Array<{ text: string; jesus: boolean }> = [];
  for (const word of line) {
    const jesus = inside(word);
    const last = parts[parts.length - 1];
    if (last === undefined) parts.push({ text: word.text, jesus });
    else if (last.jesus === jesus) last.text += " " + word.text;
    else if (last.jesus) parts.push({ text: " " + word.text, jesus });
    else {
      last.text += " ";
      parts.push({ text: word.text, jesus });
    }
  }
  return parts;
}
