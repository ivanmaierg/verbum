import { describe, it, expect } from "bun:test";
import {
  aediculaBox,
  bottomBorder,
  innerRule,
  listRows,
  pickerRowColumns,
  topBorder,
  twoColumns,
  windowRows,
} from "@/tui/chrome/aedicula";
import { displayWidth } from "@/tui/reader/display-width";

describe("aediculaBox", () => {
  it("is the mock's box at the mock's size: a 58-column frame, 3 columns of matte, 3 rows down", () => {
    const box = aediculaBox(76, 22);
    expect(box).toMatchObject({ frameWidth: 58, inner: 56, width: 64, left: 6, top: 3 });
  });

  it("stays 58 columns wide and centred in a wide terminal", () => {
    const box = aediculaBox(120, 40);
    expect(box.frameWidth).toBe(58);
    expect(box.left).toBe(28);
  });

  it("takes the terminal's width, with its matte, at 60 columns", () => {
    const box = aediculaBox(60, 20);
    expect(box).toMatchObject({ frameWidth: 54, inner: 52, width: 60, left: 0, top: 2 });
  });

  // Seen in the captures: a long verse showed one letter beside the frame.
  it("clears the page's whole width on its rows, not only the matte", () => {
    expect(aediculaBox(76, 22)).toMatchObject({ rowLeft: 0, rowWidth: 76 });
    expect(aediculaBox(120, 40)).toMatchObject({ rowLeft: 22, rowWidth: 76 });
    expect(aediculaBox(60, 20)).toMatchObject({ rowLeft: 0, rowWidth: 60 });
  });

  it("over a double page the rows are cleared across both pages; the frame keeps its width", () => {
    expect(aediculaBox(200, 50, true)).toMatchObject({ rowLeft: 22, rowWidth: 156, frameWidth: 58, left: 68 });
    expect(aediculaBox(156, 40, true)).toMatchObject({ rowLeft: 0, rowWidth: 156, frameWidth: 58 });
    // One column below the threshold, and with the switch off: a single page.
    expect(aediculaBox(155, 40, true)).toMatchObject({ rowLeft: 39, rowWidth: 76 });
    expect(aediculaBox(200, 50, false)).toMatchObject({ rowLeft: 62, rowWidth: 76 });
  });

  it("leaves 2 rows above and below", () => {
    expect(aediculaBox(60, 20).maxHeight).toBe(16);
    expect(aediculaBox(96, 32).maxHeight).toBe(28);
  });
});

describe("borders", () => {
  it("the top border carries the title, centred, and is as wide as the frame", () => {
    const b = topBorder("INDEX", 58);
    expect(b.title).toBe(" INDEX ");
    expect(b.left.startsWith("╔")).toBe(true);
    expect(b.right.endsWith("╗")).toBe(true);
    expect(displayWidth(b.left + b.title + b.right)).toBe(58);
    // As in the mock: 24 double lines before the title.
    expect(b.left).toBe("╔" + "═".repeat(24));
  });

  it("the bottom border and the inner rule have the frame's and the inner width", () => {
    expect(displayWidth(bottomBorder(58))).toBe(58);
    expect(innerRule(56)).toBe("  " + "─".repeat(52) + "  ");
  });
});

describe("pickerRowColumns", () => {
  it("fills the row exactly: margins, star, code, name, language", () => {
    for (const inner of [52, 56]) {
      const c = pickerRowColumns(inner);
      expect(2 + 2 + c.code + 1 + c.name + 1 + c.language + 2).toBe(inner);
      expect(c.name).toBeGreaterThan(c.language);
    }
  });
});

describe("listRows and windowRows", () => {
  const sections = [
    { title: "References", items: [{ index: 0, item: "John 3" }, { index: 1, item: "1 John 3" }] },
    { title: "Books", items: [{ index: 2, item: "John" }] },
    { title: "Commands", items: [{ index: 3, item: "Switch translation" }, { index: 4, item: "Quit" }] },
  ];
  const rows = listRows(sections);
  const kinds = (list: typeof rows) => list.map((r) => (r.kind === "item" ? `item:${r.index}` : r.kind));

  it("puts a header before each section and a blank row between sections", () => {
    expect(kinds(rows)).toEqual(["header", "item:0", "item:1", "blank", "header", "item:2", "blank", "header", "item:3", "item:4"]);
  });

  it("shows every row when they fit", () => {
    expect(windowRows(rows, 0, 12)).toEqual(rows);
  });

  it("scrolls so the selected item is the last visible row", () => {
    expect(kinds(windowRows(rows, 0, 5))).toEqual(["header", "item:0", "item:1", "blank", "header"]);
    expect(kinds(windowRows(rows, 4, 5)).at(-1)).toBe("item:4");
    expect(windowRows(rows, 4, 5)).toHaveLength(5);
  });
});

describe("twoColumns", () => {
  it("pads the label and gives the rest to the detail", () => {
    const row = twoColumns("John 3", "chapter 3 of 21", 14, 40);
    expect(row.label).toBe("John 3        ");
    expect(displayWidth(row.label + row.detail)).toBe(40);
  });

  it("a label longer than its column pushes the detail, with a gap", () => {
    const row = twoColumns("2 Thessalonians 3:16", "chapter 3 of 3", 14, 40);
    expect(row.label).toBe("2 Thessalonians 3:16  ");
    expect(row.detail.startsWith("chapter 3 of 3")).toBe(true);
    expect(displayWidth(row.label + row.detail)).toBe(40);
  });

  it("a label with no detail takes the whole row", () => {
    const row = twoColumns("Switch translation", "", 14, 40);
    expect(row.label.trimEnd()).toBe("Switch translation");
    expect(displayWidth(row.label + row.detail)).toBe(40);
  });

  it("cuts a label that is longer than the row", () => {
    const row = twoColumns("A very long label that does not fit", "", 14, 10);
    expect(displayWidth(row.label + row.detail)).toBe(10);
  });
});
