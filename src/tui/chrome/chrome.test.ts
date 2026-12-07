import { describe, it, expect } from "bun:test";
import {
  GLYPHS,
  friezeLayout,
  friezeTitle,
  glyphModeFor,
  hudLayout,
  positionCode,
  tierOf,
} from "@/tui/chrome/chrome";
import { displayWidth } from "@/tui/reader/display-width";

const widthOf = (parts: object) => Object.values(parts).reduce((n, s) => n + displayWidth(s), 0);

describe("friezeTitle", () => {
  it("is the Latin book name and the chapter as a Roman numeral", () => {
    expect(friezeTitle("JHN", 3)).toBe("IOANNES · III");
    expect(friezeTitle("PSA", 119)).toBe("PSALMI · CXIX");
    expect(friezeTitle("1JN", 4)).toBe("I IOANNIS · IV");
  });

  it("a book with no Latin name shows its own name", () => {
    expect(friezeTitle("TOB", 2, "Tobit")).toBe("Tobit · II");
  });
});

describe("friezeLayout (left title, centred genre, right translation)", () => {
  it("fills the width exactly, with the genre centred", () => {
    const f = friezeLayout("IOANNES · III", "E V A N G E L I V M", "Berean Standard Bible", 76);
    expect(widthOf(f)).toBe(76);
    expect(f.left).toBe(" IOANNES · III");
    expect(f.right).toBe("Berean Standard Bible ");
    // The same columns as the approved mock: the genre starts at column 28.
    expect(displayWidth(f.left + f.gapLeft)).toBe(Math.floor((76 - 19) / 2));
  });

  it("drops the genre when the translation name does not fit beside it", () => {
    const f = friezeLayout("PSALMI · CXIX", "S A P I E N T I A", "Berean Standard Bible", 60);
    expect(widthOf(f)).toBe(60);
    expect(f.center).toBe("");
    expect(f.right).toBe("Berean Standard Bible ");
  });

  it("cuts the translation name only when it does not fit beside the title", () => {
    const f = friezeLayout("IOANNES · III", "E V A N G E L I V M", "A translation with a very long name that never ever ends", 60);
    expect(widthOf(f)).toBe(60);
    expect(f.center).toBe("");
    expect(f.left).toBe(" IOANNES · III");
    expect(f.right.trimEnd().endsWith("…")).toBe(true);
    expect(displayWidth(f.gapLeft)).toBeGreaterThanOrEqual(2);
  });

  it("drops the genre when the title leaves no room for it", () => {
    const f = friezeLayout("II AD THESSALONICENSES · III", "E P I S T V L A E", "Berean Standard Bible", 60);
    expect(widthOf(f)).toBe(60);
    expect(f.center).toBe("");
    expect(f.left).toBe(" II AD THESSALONICENSES · III");
    expect(f.right).toBe("Berean Standard Bible ");
  });

  it("keeps the centre when asked (the loading animation), and cuts the translation name for it", () => {
    const hands = "─☞" + " ".repeat(22) + "☜─";
    const f = friezeLayout("IOANNES · III", hands, "Berean Standard Bible", 60, "centre");
    expect(widthOf(f)).toBe(60);
    expect(f.center).toBe(hands);
    expect(f.right.trimEnd().endsWith("…")).toBe(true);
    // At the mock's width nothing is cut.
    expect(friezeLayout("IOANNES · III", hands, "Berean Standard Bible", 76, "centre").right).toBe("Berean Standard Bible ");
  });

  it("never exceeds the width, even when nothing fits", () => {
    const f = friezeLayout("II AD THESSALONICENSES · III", "E P I S T V L A E", "Berean Standard Bible", 24);
    expect(widthOf(f)).toBe(24);
  });
});

describe("positionCode", () => {
  it("is the book, the chapter and the verse, zero-padded", () => {
    expect(positionCode("JHN", 3, 16)).toBe("JHN·03·016");
    expect(positionCode("PSA", 119, 105)).toBe("PSA·119·105");
    expect(positionCode("1JN", 4, 8)).toBe("1JN·04·008");
  });

  it("without a verse it stops at the chapter", () => {
    expect(positionCode("JHN", 3)).toBe("JHN·03");
  });
});

describe("tierOf (the cache tier of the chapter on screen)", () => {
  it("names memory, disk and network", () => {
    expect(tierOf("memory", GLYPHS.rich)).toEqual({ glyph: "◆", label: "mem" });
    expect(tierOf("disk", GLYPHS.rich)).toEqual({ glyph: "◇", label: "disk" });
    expect(tierOf("network", GLYPHS.rich)).toEqual({ glyph: "○", label: "net" });
  });

  it("is absent when the source is not known", () => {
    expect(tierOf(undefined, GLYPHS.rich)).toBeUndefined();
  });
});

describe("hudLayout (the status line)", () => {
  const hints = ["↑↓ verse", "[ ] page", "n p chapter", "t translation", "/ palette", "q quit"];

  it("puts the hints at the right and fills the width exactly", () => {
    const h = hudLayout({ leftWidth: 24, hints, width: 76 });
    expect(h.hints).toBe("n p chapter  t translation  / palette  q quit");
    expect(24 + displayWidth(h.gap) + displayWidth(h.hints) + 1).toBe(76);
  });

  it("drops hints from the left in a narrow terminal", () => {
    const h = hudLayout({ leftWidth: 24, hints, width: 60 });
    expect(h.hints).toBe("t translation  / palette  q quit");
    expect(24 + displayWidth(h.gap) + displayWidth(h.hints) + 1).toBe(60);
  });

  it("keeps at least two columns between the state and the hints", () => {
    const h = hudLayout({ leftWidth: 40, hints, width: 60 });
    expect(displayWidth(h.gap)).toBeGreaterThanOrEqual(2);
    expect(40 + displayWidth(h.gap) + displayWidth(h.hints) + 1).toBe(60);
  });
});

describe("hudLayout with a hint that is too long", () => {
  it("cuts the last hint when there is room to read it", () => {
    const h = hudLayout({ leftWidth: 33, hints: ["loading King James Version + Apocrypha"], width: 60 });
    expect(h.hints).toBe("loading King James Vers…");
    expect(33 + displayWidth(h.gap) + displayWidth(h.hints) + 1).toBe(60);
  });

  it("drops it when there is no room", () => {
    expect(hudLayout({ leftWidth: 52, hints: ["loading King James Version"], width: 60 }).hints).toBe("");
  });
});

describe("glyphs", () => {
  it("the rich set is the design's; the plain set uses common glyphs", () => {
    expect(GLYPHS.rich.manicule).toBe("☞");
    expect(GLYPHS.rich.maniculeLeft).toBe("☜");
    expect(GLYPHS.rich.star).toBe("★");
    expect(GLYPHS.rich.motif).toBe("✦");
    expect(GLYPHS.rich.tab).toBe("⇥");
    expect(GLYPHS.plain.manicule).toBe("▶");
    expect(GLYPHS.plain.maniculeLeft).toBe("◀");
    expect(GLYPHS.plain.star).toBe("*");
    expect(GLYPHS.plain.motif).toBe("+");
    expect(GLYPHS.plain.tab).toBe("Tab");
  });

  it("every glyph of both sets is one column wide, except the Tab word", () => {
    for (const set of [GLYPHS.rich, GLYPHS.plain]) {
      for (const [name, glyph] of Object.entries(set)) {
        if ((name === "tab" && glyph === "Tab") || name === "rain") continue;
        expect(displayWidth(glyph)).toBe(1);
      }
    }
  });

  it("VERBUM_GLYPHS chooses the set; a console or dumb terminal gets the plain one", () => {
    expect(glyphModeFor({})).toBe("rich");
    expect(glyphModeFor({ VERBUM_GLYPHS: "plain" })).toBe("plain");
    expect(glyphModeFor({ VERBUM_GLYPHS: "rich", TERM: "linux" })).toBe("rich");
    expect(glyphModeFor({ TERM: "linux" })).toBe("plain");
    expect(glyphModeFor({ TERM: "dumb" })).toBe("plain");
    expect(glyphModeFor({ VERBUM_GLYPHS: "fancy" })).toBe("rich");
  });
});
