import { describe, it, expect } from "bun:test";
import {
  INCIPIT,
  LOGOS,
  rainCells,
  runsOf,
  welcomeContent,
  welcomeGrid,
  type Cell,
  type WelcomeInput,
} from "@/tui/chrome/welcome-grid";
import { GLYPHS } from "@/tui/chrome/chrome";
import { BANNER_GOLD_LINES, BANNER_TEXT_LINES } from "@/cli/banner";

const input = (over: Partial<WelcomeInput> = {}): WelcomeInput => ({
  width: 76,
  rows: 22,
  wordmark: { text: BANNER_TEXT_LINES, gold: BANNER_GOLD_LINES },
  version: "v0.1.0",
  query: "john 3",
  enterHint: "open John 3",
  translationCode: "BSB",
  glyphs: GLYPHS.rich,
  tick: 0,
  ...over,
});

const textOf = (row: readonly Cell[]) => row.map((c) => c.ch).join("");
const styleAt = (grid: Cell[][], y: number, needle: string) => {
  const x = textOf(grid[y]!).indexOf(needle);
  return x === -1 ? undefined : grid[y]![x]!.style;
};

describe("welcomeContent at the mock's size (76x22)", () => {
  const grid = welcomeContent(input());

  it("is exactly the terminal's size", () => {
    expect(grid).toHaveLength(22);
    for (const row of grid) expect(row).toHaveLength(76);
  });

  it("draws the inscription VERBVM on rows 1 to 6: VERB in the text color, VM in gold", () => {
    expect(textOf(grid[1]!).trim()).toBe("██╗   ██╗███████╗██████╗ ██████╗ ██╗   ██╗███╗   ███╗");
    expect(textOf(grid[1]!).indexOf("█")).toBe(11); // centred: (76 - 53) / 2
    expect(grid[1]![11]!.style).toBe("text");
    expect(grid[1]![11 + 33]!.style).toBe("gold");
    expect(textOf(grid[6]!).trim()).toBe("╚═══╝  ╚══════╝╚═╝  ╚═╝╚═════╝   ╚═══╝  ╚═╝     ╚═╝");
    expect(textOf(grid[0]!).trim()).toBe("");
  });

  it("puts the version under the inscription's right edge, as in the mock (column 58)", () => {
    expect(textOf(grid[7]!).indexOf("v0.1.0")).toBe(58);
    expect(styleAt(grid, 7, "v0.1.0")).toBe("dim");
  });

  it("draws the ✦ rule, the incipit and its source, centred", () => {
    expect(textOf(grid[9]!).trim()).toBe("──────────────  ✦  ──────────────");
    expect(styleAt(grid, 9, "✦")).toBe("gold");
    expect(styleAt(grid, 9, "─")).toBe("stone");
    expect(textOf(grid[11]!).trim()).toBe(INCIPIT);
    expect(styleAt(grid, 11, "I N")).toBe("stone");
    expect(textOf(grid[12]!).trim()).toBe("Ioannes I, 1");
  });

  it("shows the prompt with what was typed and the cursor", () => {
    expect(textOf(grid[15]!).trim()).toBe("▸ john 3▌");
    expect(styleAt(grid, 15, "▸")).toBe("signal");
    expect(styleAt(grid, 15, "john 3")).toBe("text");
    expect(styleAt(grid, 15, "▌")).toBe("signal");
  });

  // q quits only an empty prompt; once something is typed, q is a letter.
  it("names what Enter does, and the other keys; q quit only while nothing is typed", () => {
    expect(textOf(grid[17]!).trim()).toBe("↵ open John 3   ·   / palette");
    const empty = welcomeContent(input({ query: "", enterHint: "open" }));
    expect(textOf(empty[17]!).trim()).toBe("↵ open   ·   / palette   ·   q quit");
    expect(styleAt(grid, 17, "↵")).toBe("signal");
    expect(styleAt(grid, 17, "open")).toBe("dim");
  });

  it("ends with the HUD's rule and the HUD", () => {
    expect(textOf(grid[20]!)).toBe("─".repeat(76));
    expect(textOf(grid[21]!)).toBe(" VERBVM │ BSB │ ◆ ready" + " ".repeat(24) + "type a reference, then Enter ");
    expect(styleAt(grid, 21, "VERBVM")).toBe("signal");
    expect(styleAt(grid, 21, "BSB")).toBe("lapis");
  });
});

describe("welcomeContent in other terminals", () => {
  it("fits 60x20: every row is 60 columns and the HUD is the last row", () => {
    const grid = welcomeContent(input({ width: 60, rows: 20 }));
    expect(grid).toHaveLength(20);
    for (const row of grid) expect(row).toHaveLength(60);
    expect(textOf(grid[19]!)).toContain("VERBVM │ BSB");
    expect(textOf(grid[15]!).trim()).toBe("▸ john 3▌");
    expect(textOf(grid[11]!).trim()).toBe(INCIPIT);
  });

  it("centres the content in a taller terminal", () => {
    const grid = welcomeContent(input({ rows: 32 }));
    expect(textOf(grid[6]!).trim().startsWith("██╗")).toBe(true); // 5 rows down
    expect(textOf(grid[31]!)).toContain("VERBVM │ BSB");
  });

  it("shortens the keys when the long hint does not fit", () => {
    const grid = welcomeContent(input({ width: 60, rows: 20, enterHint: "open 2 Thessalonians 3:16, and much more besides" }));
    expect(textOf(grid[17]!).trim()).toBe("↵ open   ·   / palette");
  });

  it("uses the plain glyphs when asked", () => {
    const grid = welcomeContent(input({ glyphs: GLYPHS.plain }));
    expect(textOf(grid[9]!).trim()).toBe("──────────────  +  ──────────────");
  });
});

describe("the rain (the Greek of John 1:1 at the sides)", () => {
  it("falls only in the side columns, above the HUD's rule", () => {
    for (const tick of [0, 7, 50, 333]) {
      for (const cell of rainCells(76, 20, tick, LOGOS)) {
        expect([1, 3, 5, 7, 68, 70, 72, 74]).toContain(cell.x);
        expect(cell.y).toBeGreaterThanOrEqual(0);
        expect(cell.y).toBeLessThan(20);
        expect(LOGOS).toContain(cell.ch);
      }
    }
  });

  it("the same tick gives the same rain; a later tick moves it", () => {
    expect(rainCells(76, 20, 12, LOGOS)).toEqual(rainCells(76, 20, 12, LOGOS));
    expect(rainCells(76, 20, 13, LOGOS)).not.toEqual(rainCells(76, 20, 40, LOGOS));
  });

  it("a letter stays in its cell while the drop passes: the head moves, the text does not", () => {
    const seen = new Map<string, string>();
    for (let tick = 0; tick < 200; tick++) {
      for (const cell of rainCells(76, 20, tick, LOGOS)) {
        const key = `${cell.x},${cell.y}`;
        if (seen.has(key)) expect(seen.get(key)).toBe(cell.ch);
        seen.set(key, cell.ch);
      }
    }
    expect(seen.size).toBeGreaterThan(100);
  });

  // The rule of the design: the rain only uses blank cells.
  it("never covers a cell of the content, or a cell next to it, at any size or tick", () => {
    for (const [width, rows] of [[76, 22], [60, 20], [76, 32]] as const) {
      const content = welcomeContent(input({ width, rows, query: "a long query that reaches far to the right of the page" }));
      for (let tick = 0; tick < 300; tick += 3) {
        const grid = welcomeGrid(input({ width, rows, tick, query: "a long query that reaches far to the right of the page" }));
        grid.forEach((row, y) =>
          row.forEach((cell, x) => {
            const before = content[y]![x]!;
            if (!cell.style.startsWith("rain")) {
              expect(cell).toEqual(before);
              return;
            }
            // A rain cell was blank, and so were its neighbours in the row.
            expect(before.ch).toBe(" ");
            expect(content[y]![x - 1]?.ch ?? " ").toBe(" ");
            expect(content[y]![x + 1]?.ch ?? " ").toBe(" ");
          }),
        );
      }
    }
  });

  it("rains at both sides of the page in the mock's terminal", () => {
    let left = 0;
    let right = 0;
    for (let tick = 0; tick < 100; tick++) {
      for (const row of welcomeGrid(input({ tick }))) {
        row.forEach((cell, x) => {
          if (cell.style.startsWith("rain")) x < 38 ? left++ : right++;
        });
      }
    }
    expect(left).toBeGreaterThan(50);
    expect(right).toBeGreaterThan(50);
  });

  it("the plain glyph set rains the Latin line", () => {
    const letters = new Set<string>();
    for (let tick = 0; tick < 100; tick++) {
      for (const row of welcomeGrid(input({ glyphs: GLYPHS.plain, tick }))) {
        for (const cell of row) if (cell.style.startsWith("rain")) letters.add(cell.ch);
      }
    }
    expect([...letters].every((ch) => /[A-Z]/.test(ch))).toBe(true);
    expect(letters.size).toBeGreaterThan(3);
  });
});

describe("runsOf", () => {
  it("joins the cells of one style into one run", () => {
    const row: Cell[] = [
      { ch: "a", style: "text" },
      { ch: "b", style: "text" },
      { ch: "c", style: "gold" },
      { ch: " ", style: "text" },
    ];
    expect(runsOf(row)).toEqual([
      { style: "text", text: "ab" },
      { style: "gold", text: "c" },
      { style: "text", text: " " },
    ]);
  });
});
