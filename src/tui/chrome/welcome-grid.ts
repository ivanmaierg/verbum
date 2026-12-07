// Why: the welcome screen is a grid of cells, like the approved mock: the
// inscription VERBVM, the ✦ rule, the incipit of John, the reference prompt
// and the HUD, with the Greek text of John 1:1 falling at the sides. The grid
// is pure (a function of the size, the query and the tick), so the rule "the
// rain only uses blank cells" is tested without a terminal.

import { displayWidth, fitHints, truncateWidth } from "@/tui/reader/display-width";
import { GLYPHS, HUD_HINT_SEPARATOR, type Glyphs } from "@/tui/chrome/chrome";

// The style of a cell: a theme token, base text, or a level of the rain
// (0 is the head of a drop, 2 its fading tail).
export type CellStyle = "text" | "stone" | "dim" | "gold" | "lapis" | "signal" | "rain0" | "rain1" | "rain2";

export interface Cell {
  readonly ch: string;
  readonly style: CellStyle;
}

export interface Run {
  readonly style: CellStyle;
  readonly text: string;
}

export const INCIPIT = "I N · P R I N C I P I O · E R A T · V E R B V M";
export const INCIPIT_SOURCE = "Ioannes I, 1";
// The letters of the rain: John 1:1 in Greek capitals, without spaces ("In
// the beginning was the Word, and the Word was with God"). The plain glyph
// set has the same verse in Latin capitals (chrome.ts).
export const LOGOS = GLYPHS.rich.rain;

// The rows the content needs above the HUD's rule (the mock's rows 0 to 17).
export const WELCOME_CONTENT_ROWS = 18;

export interface WelcomeInput {
  // The page: at most 76 columns, and the terminal's rows.
  readonly width: number;
  readonly rows: number;
  readonly wordmark: { readonly text: readonly string[]; readonly gold: readonly string[] };
  readonly version: string;
  // What the reader typed, and what Enter will do with it ("open John 3").
  readonly query: string;
  readonly enterHint: string;
  readonly translationCode: string;
  readonly glyphs: Glyphs;
  // The animation frame of the rain; the same tick gives the same grid.
  readonly tick: number;
}

type Segment = readonly [style: CellStyle, text: string];

const segmentsWidth = (segments: readonly Segment[]) => segments.reduce((n, [, text]) => n + displayWidth(text), 0);

const blankRow = (width: number): Cell[] => Array.from({ length: width }, () => ({ ch: " ", style: "text" as const }));

function put(row: Cell[], x: number, segments: readonly Segment[]): void {
  let at = x;
  for (const [style, text] of segments) {
    for (const ch of text) {
      if (at >= 0 && at < row.length) row[at] = { ch, style };
      at++;
    }
  }
}

const centred = (width: number, segments: readonly Segment[]) => Math.max(0, Math.floor((width - segmentsWidth(segments)) / 2));

// welcomeContent — the grid without the rain: every cell of the screen.
export function welcomeContent(input: WelcomeInput): Cell[][] {
  const { width, rows, glyphs } = input;
  const grid = Array.from({ length: rows }, () => blankRow(width));
  // The content is centred in the rows above the HUD; in the mock's 22 rows
  // and in 20 rows it starts at the top.
  const top = Math.max(0, Math.floor((rows - 22) / 2));
  const row = (n: number) => grid[top + n];

  // Rows 1 to 6: the inscription, VERB in the text color and VM in gold.
  const wordmarkRows = input.wordmark.text.filter((line, i) => (line + (input.wordmark.gold[i] ?? "")).trim() !== "");
  const wordmarkWidth = displayWidth(input.wordmark.text[0] ?? "") + displayWidth(input.wordmark.gold[0] ?? "");
  const wordmarkLeft = Math.max(0, Math.floor((width - wordmarkWidth) / 2));
  wordmarkRows.forEach((line, i) => {
    const target = row(1 + i);
    if (target !== undefined) put(target, wordmarkLeft, [["text", line], ["gold", input.wordmark.gold[i] ?? ""]]);
  });
  // Row 7: the version, under the inscription's right edge.
  const versionRow = row(7);
  if (versionRow !== undefined) {
    put(versionRow, Math.max(0, wordmarkLeft + wordmarkWidth - displayWidth(input.version)), [["dim", input.version]]);
  }
  // Row 9: the ✦ rule. Row 11: the incipit. Row 12: its source.
  const line = "─".repeat(14);
  const motif: Segment[] = [["stone", line], ["text", "  "], ["gold", glyphs.motif], ["text", "  "], ["stone", line]];
  const place = (n: number, segments: readonly Segment[]) => {
    const target = row(n);
    if (target !== undefined) put(target, centred(width, segments), segments);
  };
  place(9, motif);
  place(11, [["stone", truncateWidth(INCIPIT, width - 2)]]);
  place(12, [["dim", INCIPIT_SOURCE]]);
  // Row 15: the prompt, with its cursor. Row 17: the keys.
  place(15, [["signal", "▸ "], ["text", truncateWidth(input.query, Math.max(0, width - 8))], ["signal", "▌"]]);
  const separator: Segment = ["dim", "   ·   "];
  // q quits only an empty prompt; once something is typed, q is a letter.
  const quit: Segment[] = input.query === "" ? [separator, ["signal", "q"], ["dim", " quit"]] : [];
  const full: Segment[] = [["signal", "↵"], ["dim", ` ${input.enterHint}`], separator, ["signal", "/"], ["dim", " palette"], ...quit];
  const short: Segment[] = [["signal", "↵"], ["dim", " open"], separator, ["signal", "/"], ["dim", " palette"], ...quit];
  place(17, segmentsWidth(full) <= width - 2 ? full : short);

  // The last two rows: the HUD's rule and the HUD.
  const ruleRow = grid[rows - 2];
  if (ruleRow !== undefined) put(ruleRow, 0, [["stone", "─".repeat(width)]]);
  const hudRow = grid[rows - 1];
  if (hudRow !== undefined) {
    const left: Segment[] = [
      ["signal", "VERBVM"],
      ["dim", " │ "],
      ["lapis", input.translationCode],
      ["dim", " │ "],
      ["signal", glyphs.memory],
      ["dim", " ready"],
    ];
    put(hudRow, 1, left);
    const room = width - 1 - segmentsWidth(left) - 2 - 1;
    const hint = fitHints(["type a reference, then Enter"], room, HUD_HINT_SEPARATOR);
    put(hudRow, width - 1 - displayWidth(hint), [["dim", hint]]);
  }
  return grid;
}

// ─── The rain ─────────────────────────────────────────────────────────────────

interface Drop {
  readonly x: number;
  readonly start: number;
  readonly speed: number;
  readonly length: number;
  readonly offset: number;
}

// The drops fall in four columns at each side of the page. Their start,
// speed and length come from a fixed seed (the mock's), so the rain is the
// same on every run.
function dropsFor(width: number, letters: number): Drop[] {
  let seed = 11;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const columns = [1, 3, 5, 7, width - 8, width - 6, width - 4, width - 2].filter((x) => x >= 0 && x < width);
  return columns.map((x) => ({
    x,
    start: random() * 26 - 4,
    speed: 0.22 + random() * 0.4,
    length: 5 + Math.floor(random() * 8),
    offset: Math.floor(random() * letters),
  }));
}

export interface RainCell {
  readonly x: number;
  readonly y: number;
  readonly ch: string;
  readonly level: 0 | 1 | 2;
}

// rainCells — where the rain is at `tick`: the cells of each drop, from its
// head (level 0) to its tail (level 2). `rainRows` is the number of rows the
// rain falls through (the rows above the HUD's rule). A drop that leaves the
// bottom comes back at the top.
export function rainCells(width: number, rainRows: number, tick: number, letters: string): RainCell[] {
  const cells: RainCell[] = [];
  for (const drop of dropsFor(width, letters.length)) {
    const cycle = rainRows + drop.length + 6;
    const head = Math.floor(((((drop.start + 4 + drop.speed * tick) % cycle) + cycle) % cycle) - 4);
    for (let k = 0; k < drop.length; k++) {
      const y = head - k;
      if (y < 0 || y >= rainRows) continue;
      cells.push({ x: drop.x, y, ch: letters[(drop.offset + y) % letters.length]!, level: k === 0 ? 0 : k < 3 ? 1 : 2 });
    }
  }
  return cells;
}

// welcomeGrid — the content with the rain over it. The rain only uses blank
// cells: a drop skips a row where its column is inside the row's content, or
// next to it.
export function welcomeGrid(input: WelcomeInput): Cell[][] {
  const grid = welcomeContent(input);
  const rainRows = Math.max(0, input.rows - 2);
  const extent = grid.map((row) => {
    const first = row.findIndex((cell) => cell.ch !== " ");
    if (first === -1) return null;
    let last = row.length - 1;
    while (row[last]!.ch === " ") last--;
    return { first, last };
  });
  for (const cell of rainCells(input.width, rainRows, input.tick, input.glyphs.rain)) {
    const used = extent[cell.y];
    if (used !== null && used !== undefined && cell.x >= used.first - 1 && cell.x <= used.last + 1) continue;
    const row = grid[cell.y];
    if (row !== undefined) row[cell.x] = { ch: cell.ch, style: `rain${cell.level}` };
  }
  return grid;
}

// runsOf — a row of cells as runs of one style, for the view to draw.
export function runsOf(row: readonly Cell[]): Run[] {
  const runs: Run[] = [];
  for (const cell of row) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.style === cell.style) runs[runs.length - 1] = { style: last.style, text: last.text + cell.ch };
    else runs.push({ style: cell.style, text: cell.ch });
  }
  return runs;
}
