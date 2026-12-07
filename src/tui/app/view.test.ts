import { describe, it, expect } from "bun:test";
import { bookVerseRows, pickerColumns } from "@/tui/app/view";
import { displayWidth } from "@/tui/reader/reader-layout";
import { GENESIS_1_1_TEXT, JOHN_3_16_TEXT } from "@/cli/welcome-content";

describe("bookVerseRows (the welcome screen's open book)", () => {
  const rows = bookVerseRows(GENESIS_1_1_TEXT, JOHN_3_16_TEXT);

  // Defect A3: the text was sliced every 33 characters ("that H" / "e gave").
  it("wraps by words: no word is cut", () => {
    const right = rows.map(([, r]) => r.trim()).filter((r) => r !== "");
    expect(right.join(" ")).toBe(JOHN_3_16_TEXT);
    expect(right[0]).toBe("For God so loved the world that");
    const left = rows.map(([l]) => l.trim()).filter((l) => l !== "");
    expect(left.join(" ")).toBe(GENESIS_1_1_TEXT);
  });

  // Defect A3: rows with text were wider than the book, so the right border
  // was shifted.
  it("pads every page to the same width, so the border stays in place", () => {
    for (const [l, r] of rows) {
      expect(displayWidth(l)).toBe(33);
      expect(displayWidth(r)).toBe(33);
    }
  });
});

describe("pickerColumns", () => {
  it("splits a row into the name and the language, inside the row", () => {
    for (const inner of [50, 64, 66]) {
      const { name, language } = pickerColumns(inner);
      expect(4 + name + 2 + language).toBe(inner);
      expect(name).toBeGreaterThan(language);
    }
  });
});
