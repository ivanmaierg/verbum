import { describe, it, expect } from "bun:test";
import { TextAttributes } from "@opentui/core";
import {
  PALETTES,
  TESTED_BACKGROUNDS,
  TOKEN_NAMES,
  colorDepthFor,
  contrastRatio,
  mixHex,
  nearestAnsi256,
  themeFor,
  themeNameFor,
  type ColorDepth,
  type ThemeName,
} from "@/tui/theme/theme";

describe("themeNameFor (Fresco on a dark terminal, Incunable on a light one)", () => {
  it("follows the terminal's theme mode", () => {
    expect(themeNameFor({ mode: "dark" })).toBe("fresco");
    expect(themeNameFor({ mode: "light" })).toBe("incunable");
  });

  it("is Fresco when the terminal does not say", () => {
    expect(themeNameFor({ mode: null })).toBe("fresco");
  });

  it("VERBUM_THEME overrides the terminal", () => {
    expect(themeNameFor({ mode: "dark", override: "incunable" })).toBe("incunable");
    expect(themeNameFor({ mode: "light", override: "fresco" })).toBe("fresco");
    expect(themeNameFor({ mode: "light", override: "FRESCO" })).toBe("fresco");
  });

  it("ignores a value that is not a theme", () => {
    expect(themeNameFor({ mode: "light", override: "solarized" })).toBe("incunable");
    expect(themeNameFor({ mode: "dark", override: "" })).toBe("fresco");
  });
});

describe("colorDepthFor", () => {
  it("NO_COLOR with any value turns colors off", () => {
    expect(colorDepthFor({ NO_COLOR: "1", COLORTERM: "truecolor" })).toBe("none");
    expect(colorDepthFor({ NO_COLOR: "", COLORTERM: "truecolor" })).toBe("truecolor");
  });

  it("COLORTERM truecolor or 24bit is truecolor", () => {
    expect(colorDepthFor({ COLORTERM: "truecolor", TERM: "xterm-256color" })).toBe("truecolor");
    expect(colorDepthFor({ COLORTERM: "24bit" })).toBe("truecolor");
  });

  it("a 256color TERM is 256 colors", () => {
    expect(colorDepthFor({ TERM: "xterm-256color" })).toBe("ansi256");
    expect(colorDepthFor({ TERM: "tmux-256color" })).toBe("ansi256");
  });

  it("any other terminal has 16 colors; a dumb one has none", () => {
    expect(colorDepthFor({ TERM: "xterm" })).toBe("ansi16");
    expect(colorDepthFor({})).toBe("ansi16");
    expect(colorDepthFor({ TERM: "dumb" })).toBe("none");
  });
});

describe("palettes", () => {
  it("hold the measured hex values of the approved design", () => {
    expect(PALETTES.fresco).toEqual({
      stone: "#a08e72",
      dim: "#978c7a",
      gold: "#d9b24c",
      lapis: "#8eaaf5",
      rubric: "#e59a80",
      signal: "#5fe8d2",
      amber: "#f2a93b",
    });
    expect(PALETTES.incunable).toEqual({
      stone: "#857052",
      dim: "#6f634a",
      gold: "#7d5a0c",
      lapis: "#2a4b9b",
      rubric: "#a8321e",
      signal: "#00665f",
      amber: "#8f5100",
    });
  });

  // The stone token draws rules and frames, not text: its measured contrast
  // is lower (3:1 is the bar for non-text). Every text token is 4.2:1 or more.
  it("every text color is 4.2:1 or better on the backgrounds tested", () => {
    const failures: string[] = [];
    for (const name of ["fresco", "incunable"] as const) {
      for (const bg of TESTED_BACKGROUNDS[name]) {
        for (const token of TOKEN_NAMES) {
          const ratio = contrastRatio(PALETTES[name][token], bg);
          const bar = token === "stone" ? 3 : 4.2;
          if (ratio < bar) failures.push(`${name}.${token} on ${bg}: ${ratio.toFixed(2)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});

describe("themeFor (the styles a view spreads into an element)", () => {
  const every: Array<[ThemeName, ColorDepth]> = [
    ["fresco", "truecolor"],
    ["fresco", "ansi256"],
    ["fresco", "ansi16"],
    ["fresco", "none"],
    ["incunable", "truecolor"],
    ["incunable", "ansi256"],
    ["incunable", "ansi16"],
    ["incunable", "none"],
  ];

  it("truecolor uses the palette's hex", () => {
    const t = themeFor("fresco", "truecolor");
    expect(t.signal.fg.intent).toBe("rgb");
    expect(t.signal.fg.toInts().slice(0, 3)).toEqual([0x5f, 0xe8, 0xd2]);
    expect(themeFor("incunable", "truecolor").gold.fg.toInts().slice(0, 3)).toEqual([0x7d, 0x5a, 0x0c]);
  });

  it("base text is the terminal's default foreground at every depth and in both themes", () => {
    for (const [name, depth] of every) {
      const t = themeFor(name, depth);
      expect(t.text.fg.intent).toBe("default");
      expect(t.text.attributes).toBe(TextAttributes.NONE);
    }
  });

  it("256 and 16 colors use the terminal's palette, never an rgb value", () => {
    for (const depth of ["ansi256", "ansi16"] as const) {
      for (const name of ["fresco", "incunable"] as const) {
        const t = themeFor(name, depth);
        for (const token of ["gold", "lapis", "rubric", "signal", "amber"] as const) {
          expect(t[token].fg.intent).toBe("indexed");
        }
      }
    }
    // 16 colors: slots 0-15 only.
    for (const name of ["fresco", "incunable"] as const) {
      const t = themeFor(name, "ansi16");
      for (const token of ["gold", "lapis", "rubric", "signal", "amber"] as const) {
        expect(t[token].fg.slot).toBeLessThan(16);
      }
    }
  });

  it("without colors every token is the default foreground; attributes carry the structure", () => {
    for (const name of ["fresco", "incunable"] as const) {
      const t = themeFor(name, "none");
      for (const token of TOKEN_NAMES) expect(t[token].fg.intent).toBe("default");
      expect(t.dim.attributes).toBe(TextAttributes.DIM);
      expect(t.stone.attributes).toBe(TextAttributes.DIM);
      expect(t.signal.attributes).toBe(TextAttributes.BOLD);
      expect(t.gold.attributes).toBe(TextAttributes.BOLD);
    }
  });

  it("the selected row is the signal color behind text in the terminal's ground color", () => {
    const fresco = themeFor("fresco", "truecolor").selection;
    expect(fresco.bg?.toInts().slice(0, 3)).toEqual([0x5f, 0xe8, 0xd2]);
    expect(fresco.fg.toInts().slice(0, 3)).toEqual([0x1e, 0x1e, 0x1e]);
    const incunable = themeFor("incunable", "truecolor").selection;
    expect(incunable.bg?.toInts().slice(0, 3)).toEqual([0x00, 0x66, 0x5f]);
    expect(incunable.fg.toInts().slice(0, 3)).toEqual([0xff, 0xff, 0xff]);
    // The text on the selection is as readable as the signal on the ground.
    expect(contrastRatio(PALETTES.fresco.signal, TESTED_BACKGROUNDS.fresco[0]!)).toBeGreaterThanOrEqual(4.2);
    expect(contrastRatio(PALETTES.incunable.signal, TESTED_BACKGROUNDS.incunable[0]!)).toBeGreaterThanOrEqual(4.2);
  });

  it("without colors the selected row is inverse video, with no color", () => {
    const s = themeFor("fresco", "none").selection;
    expect(s.attributes).toBe(TextAttributes.INVERSE);
    expect(s.fg.intent).toBe("default");
    expect(s.bg).toBeUndefined();
  });

  it("with 16 colors the selected row uses palette slots only", () => {
    const s = themeFor("incunable", "ansi16").selection;
    expect(s.fg.intent).toBe("indexed");
    expect(s.bg?.intent).toBe("indexed");
  });

  it("the rain fades from the signal color into the ground", () => {
    const [head, mid, tail] = themeFor("fresco", "truecolor").rain;
    expect(head).toBe(themeFor("fresco", "truecolor").signal);
    // 55% and 26% of #5fe8d2 over #1e1e1e, as the mock's color-mix.
    expect(mid.fg.toInts().slice(0, 3)).toEqual([0x42, 0x8d, 0x81]);
    expect(tail.fg.toInts().slice(0, 3)).toEqual([0x2f, 0x53, 0x4d]);
    expect(mixHex("#ffffff", "#000000", 0.5)).toBe("#808080");
  });

  it("without colors the rain is bold, plain and dim; with 16 colors its tail is the dimmed signal slot", () => {
    const none = themeFor("fresco", "none").rain;
    expect(none.map((s) => s.attributes)).toEqual([TextAttributes.BOLD, TextAttributes.NONE, TextAttributes.DIM]);
    expect(none.every((s) => s.fg.intent === "default")).toBe(true);
    const sixteen = themeFor("fresco", "ansi16").rain;
    expect(sixteen[1].fg.intent).toBe("indexed");
    expect(sixteen[1].attributes).toBe(TextAttributes.DIM);
  });

  it("the same theme is built once", () => {
    expect(themeFor("fresco", "truecolor")).toBe(themeFor("fresco", "truecolor"));
  });
});

describe("nearestAnsi256", () => {
  it("maps a hex to the closest slot of the 256-color palette", () => {
    expect(nearestAnsi256("#000000")).toBe(16);
    expect(nearestAnsi256("#ffffff")).toBe(231);
    expect(nearestAnsi256("#808080")).toBe(244);
    expect(nearestAnsi256("#ff0000")).toBe(196);
  });
});
