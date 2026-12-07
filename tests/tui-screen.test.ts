// Why: what the screen looks like, on OpenTUI's test renderer: the colors the
// frame carries, and that every view fits the terminal. The app runs over the
// real adapter with a stub fetch (John 3 exists; other chapters 404).

import { describe, it, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { OpenTuiTest } from "@effect/ui-opentui/testing";
import { App } from "@/tui/app/app";
import { Verbum } from "@/core/verbum";
import { FetchChapter, FetchTranslations, RememberFavorites, RememberRedLetter, RememberSession, RememberTheme } from "@/tui/app/fetch-chapter";
import { HelloAoBibleRepositoryLayer } from "@/api/hello-ao-bible-repository";
import { jsonResponse, stubFetch, verbumOver } from "@/testing/stub-layers";
import { displayWidth } from "@/tui/reader/reader-layout";
import { PALETTES, type ColorDepth, type TerminalMode, type ThemeChoice } from "@/tui/theme/theme";
import { keysViewRows } from "@/tui/app/keymap";
import { TextAttributes } from "@opentui/core";
import fixtureJson from "@/api/__fixtures__/john-3-bsb.json" with { type: "json" };
import translationsJson from "@/api/__fixtures__/available-translations.json" with { type: "json" };

const fetch = stubFetch((url) =>
  url.endsWith("/available_translations.json")
    ? jsonResponse(translationsJson)
    : url.endsWith("/JHN/3.json")
      ? jsonResponse(fixtureJson)
      : jsonResponse({}, 404),
);
const appCommands = Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer, RememberRedLetter.layer, RememberTheme.layer);
const appLayer = appCommands.pipe(
  Layer.provide(verbumOver(HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer)))),
);

type Look = {
  readonly theme: ThemeChoice;
  readonly colors: ColorDepth;
  readonly glyphs?: "rich" | "plain";
  readonly terminalMode?: TerminalMode;
};
const FRESCO: Look = { theme: "fresco", colors: "truecolor" };

const mountAt = (width: number, height: number, look: Look = FRESCO, spread = true) =>
  OpenTuiTest.mount(App, { columns: width, rows: height, resume: null, glyphs: "rich", motion: false, redLetter: false, spread, ...look }, { width, height });
type Mounted = Effect.Success<ReturnType<typeof mountAt>>;

const runAt = <A>(
  width: number,
  height: number,
  script: (app: Mounted) => Effect.Effect<A>,
  look: Look = FRESCO,
  spread = true,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const app = yield* mountAt(width, height, look, spread);
      return yield* script(app);
    }).pipe(Effect.scoped, Effect.provide(appLayer)),
  );

const frameWith = (app: Mounted, text: string) =>
  Effect.gen(function* () {
    for (let i = 0; i < 200; i++) {
      const frame = yield* app.render;
      if (frame.includes(text)) return frame;
      yield* Effect.sleep("20 millis");
    }
    const last = yield* app.render;
    throw new Error(`timed out waiting for "${text}" in the frame:\n${last}`);
  });

const openJohn3 = (app: Mounted) =>
  Effect.gen(function* () {
    yield* app.typeText("john 3");
    yield* app.pressEnter;
    return yield* frameWith(app, "Nicodemus");
  });

// The frame's rows, without the trailing blank rows.
const usedRows = (frame: string) => {
  const rows = frame.split("\n");
  while (rows.length > 0 && rows[rows.length - 1]!.trim() === "") rows.pop();
  return rows;
};

const SIZES: ReadonlyArray<readonly [number, number]> = [
  [60, 20],
  [80, 24],
  [96, 32],
];

// The rows of an overlay's list: the frame rows between its two inner rules.
const overlayListRows = (frame: string) => {
  const framed = frame.split("\n").filter((l) => l.includes("║"));
  const rules = framed.flatMap((l, i) => (l.includes("║  ──") ? [i] : []));
  return framed.slice((rules[0] ?? -1) + 1, rules[1] ?? framed.length);
};

describe("TUI colors", () => {
  // Defect A1: the text was emitted as rgb(255,255,255), unreadable on a
  // light terminal. Base text uses the terminal's default foreground.
  it("never forces white: text uses the terminal's default foreground", async () => {
    const spans = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        return app.setup.captureSpans().lines.flatMap((line) => line.spans);
      }),
    );
    const visible = spans.filter((s) => s.text.trim() !== "");
    // Verse 2: verse 1 has the cursor and its accent color.
    const verse = visible.find((s) => s.text.includes("He came to Jesus"));
    expect(verse?.fg.intent).toBe("default");
    // Blank cells too: the backdrop gives them the default foreground.
    const forcedWhite = spans.filter((s) => s.fg.intent === "rgb" && s.fg.toInts().slice(0, 3).join() === "255,255,255");
    expect(forcedWhite.map((s) => s.text)).toEqual([]);
  });
});

describe("welcome screen", () => {
  const hexOf = (fg: { toInts(): number[] }) =>
    "#" + fg.toInts().slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");

  it("shows the inscription, the incipit, the prompt and the HUD, in the terminal's size", async () => {
    for (const [width, height] of SIZES) {
      const frame = await runAt(width, height, (app) => app.render);
      const rows = usedRows(frame);
      expect(rows).toHaveLength(height);
      expect(frame).toContain("██╗   ██╗███████╗██████╗ ██████╗ ██╗   ██╗███╗   ███╗");
      expect(frame).toContain("I N · P R I N C I P I O · E R A T · V E R B V M");
      expect(frame).toContain("Ioannes I, 1");
      expect(frame).toContain("▸ ▌");
      expect(rows[height - 1]).toContain("VERBVM │ BSB │ ◆ ready");
    }
  });

  it("the keys type the reference in the prompt; Backspace removes; Enter opens it", async () => {
    const frames = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* app.typeText("john 4");
        yield* app.settle;
        const typed = yield* app.render;
        yield* app.pressKey("\u007f");
        yield* app.typeText("3");
        yield* app.settle;
        const corrected = yield* app.render;
        yield* app.pressEnter;
        const opened = yield* frameWith(app, "Nicodemus");
        return { typed, corrected, opened };
      }),
    );
    expect(frames.typed).toContain("▸ john 4▌");
    expect(frames.typed).toContain("↵ open John 4");
    expect(frames.corrected).toContain("▸ john 3▌");
    expect(frames.opened).toContain("IOANNES · III");
  });

  it("Escape in the palette opened from the welcome screen returns to it, with what was typed", async () => {
    const frames = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* app.typeText("jo");
        yield* app.pressKey("/");
        const palette = yield* frameWith(app, "INDEX");
        yield* app.pressEscape;
        const back = yield* frameWith(app, "I N · P R I N C I P I O");
        return { palette, back };
      }),
    );
    expect(frames.palette).toContain("Books");
    expect(frames.back).not.toContain("INDEX");
    expect(frames.back).toContain("▸ jo▌");
  });

  it("uses the tokens and the terminal's own text color: VERB default, VM gold, no fixed white", async () => {
    const spans = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* app.settle;
        return app.setup.captureSpans().lines.flatMap((line) => line.spans);
      }),
    );
    const white = spans.filter((s) => s.fg.intent === "rgb" && s.fg.toInts().slice(0, 3).join() === "255,255,255");
    expect(white.map((s) => s.text)).toEqual([]);
    const verb = spans.find((s) => s.text.includes("██╗   ██╗███████╗"));
    expect(verb?.fg.intent).toBe("default");
    const vm = spans.find((s) => s.text.includes("███╗   ███╗"));
    expect(hexOf(vm!.fg)).toBe(PALETTES.fresco.gold);
    expect(hexOf(spans.find((s) => s.text.includes("I N · P R"))!.fg)).toBe(PALETTES.fresco.stone);
    expect(hexOf(spans.find((s) => s.text.includes("▸"))!.fg)).toBe(PALETTES.fresco.signal);
  });

  it("with motion the rain moves; without motion it stands still", async () => {
    const rainOf = (frame: string) => frame.split("\n").map((row) => row.replace(/[^Α-Ω]/g, " ")).join("\n");
    const framesWith = (motion: boolean) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const app = yield* OpenTuiTest.mount(
            App,
            { columns: 96, rows: 32, resume: null, glyphs: "rich", motion, redLetter: false, spread: true, ...FRESCO },
            { width: 96, height: 32 },
          );
          const first = rainOf(yield* app.render);
          yield* Effect.sleep("700 millis");
          return { first, later: rainOf(yield* app.render) };
        }).pipe(Effect.scoped, Effect.provide(appLayer)),
      );
    const moving = await framesWith(true);
    expect(moving.first).toMatch(/[Α-Ω]/);
    expect(moving.later).not.toBe(moving.first);
    const still = await framesWith(false);
    expect(still.first).toMatch(/[Α-Ω]/);
    expect(still.later).toBe(still.first);
  });
});

describe("TUI themes", () => {
  const spansOfJohn3 = (look: Look) =>
    runAt(
      96,
      32,
      (app) =>
        Effect.gen(function* () {
          yield* openJohn3(app);
          return app.setup.captureSpans().lines.flatMap((line) => line.spans);
        }),
      look,
    );
  const hexOf = (fg: { toInts(): number[] }) =>
    "#" + fg.toInts().slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");

  for (const theme of ["fresco", "incunable"] as const) {
    it(`${theme}: every token is where the design puts it`, async () => {
      const spans = await spansOfJohn3({ theme, colors: "truecolor" });
      const palette = PALETTES[theme];
      const colorOf = (needle: string) => hexOf(spans.find((s) => s.text.includes(needle))!.fg);
      // Ghost: the cursor and the position are the signal color.
      expect(colorOf("☞")).toBe(palette.signal);
      expect(colorOf("JHN·03·001")).toBe(palette.signal);
      // Shell: rules are stone, the Latin title gold, the genre stone, the
      // translation name and code lapis.
      expect(colorOf("═")).toBe(palette.stone);
      expect(colorOf("IOANNES · III")).toBe(palette.gold);
      expect(colorOf("E V A N G E L I V M")).toBe(palette.stone);
      expect(colorOf("Berean Standard Bible")).toBe(palette.lapis);
      expect(colorOf("BSB")).toBe(palette.lapis);
      // A verse number that has no focus is dimmed gold.
      const number = spans.find((s) => /^\s+2\s+$/.test(s.text));
      expect(hexOf(number!.fg)).toBe(palette.gold);
      expect(number!.attributes & TextAttributes.DIM).toBe(TextAttributes.DIM);
      // The verse text is the terminal's own color.
      const verse = spans.find((s) => s.text.includes("He came to Jesus"));
      expect(verse?.fg.intent).toBe("default");
    });
  }

  it("the focused verse's text is not recolored: only its marker and number are", async () => {
    const spans = await spansOfJohn3(FRESCO);
    const focusedText = spans.find((s) => s.text.includes("Nicodemus"));
    expect(focusedText?.fg.intent).toBe("default");
    // The manicule and the number share one style, so they are one span.
    const focus = spans.find((s) => s.text.includes("☞"));
    expect(focus?.text).toMatch(/☞\s+1  /);
    expect(hexOf(focus!.fg)).toBe(PALETTES.fresco.signal);
  });

  it("NO_COLOR: no color at all; the frame still draws", async () => {
    const spans = await spansOfJohn3({ theme: "fresco", colors: "none" });
    expect(spans.filter((s) => s.fg.intent !== "default").map((s) => s.text)).toEqual([]);
    expect(spans.some((s) => s.text.includes("═"))).toBe(true);
    expect(spans.some((s) => s.text.includes("☞"))).toBe(true);
  });

  it("16 colors: only the terminal's own palette slots", async () => {
    const spans = await spansOfJohn3({ theme: "fresco", colors: "ansi16" });
    expect(spans.filter((s) => s.fg.intent === "rgb").map((s) => s.text)).toEqual([]);
    expect(spans.find((s) => s.text.includes("☞"))?.fg.intent).toBe("indexed");
  });
});

describe("theme choice (ADR 0012)", () => {
  const hexOf = (fg: { toInts(): number[] }) =>
    "#" + fg.toInts().slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");
  const spansOf = (app: Mounted) => app.setup.captureSpans().lines.flatMap((line) => line.spans);
  const styleOf = (app: Mounted, needle: string) => {
    const span = spansOf(app).find((s) => s.text.includes(needle))!;
    return { intent: span.fg.intent, slot: span.fg.slot, hex: hexOf(span.fg), dim: (span.attributes & TextAttributes.DIM) !== 0 };
  };

  it("terminal: every token is a slot of the terminal's own palette, where the design puts it", async () => {
    const spans = await runAt(
      96,
      32,
      (app) =>
        Effect.gen(function* () {
          yield* openJohn3(app);
          return {
            rgb: spansOf(app).filter((s) => s.fg.intent === "rgb" && s.text.trim() !== "").map((s) => s.text),
            cursor: styleOf(app, "☞"),
            position: styleOf(app, "JHN·03·001"),
            title: styleOf(app, "IOANNES · III"),
            translation: styleOf(app, "Berean Standard Bible"),
            rule: styleOf(app, "═"),
            verse: styleOf(app, "He came to Jesus"),
          };
        }),
      { theme: "terminal", colors: "truecolor" },
    );
    // No hex value at all, even on a truecolor terminal.
    expect(spans.rgb).toEqual([]);
    // Ghost: the signal slot. Shell: gold and lapis slots, stone is dimmed text.
    expect([spans.cursor.intent, spans.cursor.slot]).toEqual(["indexed", 6]);
    expect([spans.position.intent, spans.position.slot]).toEqual(["indexed", 6]);
    expect([spans.title.intent, spans.title.slot]).toEqual(["indexed", 3]);
    expect([spans.translation.intent, spans.translation.slot]).toEqual(["indexed", 4]);
    expect([spans.rule.intent, spans.rule.dim]).toEqual(["default", true]);
    expect([spans.verse.intent, spans.verse.dim]).toEqual(["default", false]);
  });

  it("auto draws Incunable on a light terminal", async () => {
    const title = await runAt(96, 32, (app) => Effect.andThen(openJohn3(app), Effect.sync(() => styleOf(app, "IOANNES · III"))), {
      theme: "auto",
      colors: "truecolor",
      terminalMode: "light",
    });
    expect(title.hex).toBe(PALETTES.incunable.gold);
  });

  it("a Theme command of the palette switches the colors at once and saves the choice", async () => {
    const { before, after, saved } = await Effect.runPromise(
      Effect.gen(function* () {
        const app = yield* mountAt(96, 32, { theme: "terminal", colors: "truecolor" });
        yield* openJohn3(app);
        const before = styleOf(app, "IOANNES · III");
        yield* app.pressKey("/");
        yield* frameWith(app, "INDEX");
        yield* app.typeText("fresco");
        yield* frameWith(app, "Theme Fresco");
        // "fresco" matches no book: the command is the only row.
        yield* app.pressEnter;
        yield* frameWith(app, "Nicodemus");
        yield* app.settle;
        const after = styleOf(app, "IOANNES · III");
        const verbum = yield* Verbum;
        let saved = yield* verbum.theme;
        for (let i = 0; i < 100 && saved === undefined; i++) {
          yield* Effect.sleep("20 millis");
          saved = yield* verbum.theme;
        }
        return { before, after, saved };
      }).pipe(
        Effect.scoped,
        Effect.provide(appCommands.pipe(Layer.provideMerge(verbumOver(HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer)))))),
      ),
    );
    expect([before.intent, before.slot]).toEqual(["indexed", 3]);
    expect(after.hex).toBe(PALETTES.fresco.gold);
    expect(after.intent).toBe("rgb");
    expect(saved).toBe("fresco");
  });

  it("the details of the Theme commands line up in one column", async () => {
    const frame = await runAt(80, 24, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressKey("/");
        yield* frameWith(app, "INDEX");
        yield* app.typeText("theme");
        return yield* frameWith(app, "Theme auto");
      }),
    );
    const details = ["the terminal's colors", "for a dark terminal", "for a light terminal", "Fresco or Incunable"];
    const columns = details.map((detail) => frame.split("\n").find((row) => row.includes(detail))!.indexOf(detail));
    expect(new Set(columns).size).toBe(1);
  });

  it("the selected row of an overlay is reverse video in the terminal theme", async () => {
    const selected = await runAt(
      96,
      32,
      (app) =>
        Effect.gen(function* () {
          yield* openJohn3(app);
          yield* app.pressKey("/");
          yield* frameWith(app, "INDEX");
          yield* app.typeText("john 3");
          yield* frameWith(app, "John 3");
          return spansOf(app).find((s) => s.text.includes("John 3") && (s.attributes & TextAttributes.INVERSE) !== 0);
        }),
      { theme: "terminal", colors: "truecolor" },
    );
    expect(selected).toBeDefined();
    // The cell goes out as the signal slot on the default background, with
    // the reverse attribute: the terminal draws the signal color behind text
    // in its own background color. A signal background here hides the text.
    expect([selected!.fg.intent, selected!.fg.slot]).toEqual(["indexed", 6]);
    expect(selected!.bg.intent).toBe("default");
  });
});

describe("TUI fits the terminal", () => {
  // Defect A2: at 96x32 the bottom border and the key hints were off screen.
  for (const [width, height] of SIZES) {
    it(`reading view at ${width}x${height}: the key hints are the last row used`, async () => {
      const frame = await runAt(width, height, openJohn3);
      const rows = usedRows(frame);
      expect(rows.length).toBeLessThanOrEqual(height);
      expect(rows[rows.length - 1]).toContain("q quit");
    });

    it(`translation picker at ${width}x${height}: the whole overlay is on screen, over the page`, async () => {
      const frame = await runAt(width, height, (app) =>
        Effect.gen(function* () {
          yield* openJohn3(app);
          yield* app.pressKey("t");
          return yield* frameWith(app, "World English Bible");
        }),
      );
      const rows = usedRows(frame);
      expect(rows.length).toBeLessThanOrEqual(height);
      // The overlay: its title, its key hints and its bottom border.
      expect(frame).toContain("TRANSLATIONES");
      expect(frame).toContain("esc close");
      expect(rows.findIndex((row) => row.includes("╝"))).toBeGreaterThan(0);
      // The page behind: its HUD is still the last row.
      expect(rows[rows.length - 1]).toContain("q quit");
    });
  }

  it("the chapter grid of a long book stays inside the frame at 60x20", async () => {
    const frame = await runAt(60, 20, (app) =>
      Effect.gen(function* () {
        // Enter on the welcome prompt: Psalms is a book, so its chapter grid opens.
        yield* app.typeText("psalms");
        yield* app.pressEnter;
        yield* frameWith(app, "Pick a chapter");
        // Down 14 rows: chapter 141, the last row of the 150 chapters.
        for (let i = 0; i < 14; i++) yield* app.pressArrow("down");
        yield* app.settle;
        return yield* app.render;
      }),
    );
    expect(frame).toContain("☞141");
    const rows = usedRows(frame);
    expect(rows.findIndex((row) => row.includes("╝"))).toBeGreaterThan(0);
    expect(rows.findIndex((row) => row.includes("╝"))).toBeLessThan(19);
  });

  it("every verse of the chapter is reachable with the cursor at 60x20", async () => {
    const seen = await runAt(60, 20, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        for (let i = 0; i < 40; i++) yield* app.pressArrow("down");
        yield* app.settle;
        return yield* app.render;
      }),
    );
    // John 3 has 36 verses; the cursor ends on the last one, on screen.
    expect(seen).toMatch(/☞\s+36  /);
    expect(seen).toContain("JHN·03·036");
    expect(usedRows(seen).at(-1)).toContain("q quit");
  });
});

describe("palette", () => {
  // Defect A4: Escape did not close the palette.
  it("Escape returns to the chapter that was open, at the same verse", async () => {
    const frames = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressArrow("down");
        yield* app.pressArrow("down");
        yield* app.settle;
        yield* app.pressKey("/");
        const palette = yield* frameWith(app, "INDEX");
        yield* app.pressEscape;
        const back = yield* frameWith(app, "Nicodemus");
        return { palette, back };
      }),
    );
    expect(frames.palette).toContain("esc cancel");
    // The chapter stays on screen behind the palette.
    expect(frames.palette).toContain("IOANNES · III");
    expect(frames.back).toMatch(/☞\s+3  /);
    expect(frames.back).not.toContain("INDEX");
  });
});

describe("keys view (CLAVES)", () => {
  const hexOf = (fg: { toInts(): number[] }) =>
    "#" + fg.toInts().slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");
  // The text of the overlay's rows, between the frame's borders.
  const framedText = (frame: string) =>
    frame
      .split("\n")
      .filter((row) => row.includes("║"))
      .map((row) => row.slice(row.indexOf("║") + 1, row.lastIndexOf("║")).trimEnd());
  const everyRow = keysViewRows().flatMap((r) => (r.kind === "binding" ? [`${r.label}|${r.description}`] : r.kind === "header" ? [`#${r.title}`] : []));
  // A row of the view as text: "    ↑ ↓           move one verse" or "  Reading".
  const rowKey = (text: string) => {
    const binding = /^    (\S.*?) {2,}(\S.*)$/.exec(text);
    if (binding !== null) return `${binding[1]}|${binding[2]}`;
    const header = /^  (\S.*)$/.exec(text);
    return header !== null ? `#${header[1]}` : undefined;
  };

  it("? opens it over the dimmed chapter; Escape returns to the chapter at the same verse", async () => {
    const frames = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressArrow("down");
        yield* app.pressKey("?");
        const open = yield* frameWith(app, "CLAVES");
        const spans = app.setup.captureSpans().lines.flatMap((line) => line.spans);
        yield* app.pressEscape;
        yield* app.settle;
        return { open, spans, closed: yield* app.render };
      }),
    );
    expect(frames.open).toContain("IOANNES · III"); // the chapter stays behind
    expect(framedText(frames.open)).toContain("  Reading");
    expect(framedText(frames.open).some((row) => /^    n p +next and previous chapter$/.test(row))).toBe(true);
    expect(frames.open).toContain("esc close");
    // The key is the signal color, its description the terminal's text color,
    // the group name dim, the title gold.
    expect(hexOf(frames.spans.find((s) => s.text.startsWith("n p"))!.fg)).toBe(PALETTES.fresco.signal);
    expect(frames.spans.find((s) => s.text.includes("next and previous chapter"))?.fg.intent).toBe("default");
    expect(hexOf(frames.spans.find((s) => s.text.includes("  Reading"))!.fg)).toBe(PALETTES.fresco.dim);
    expect(hexOf(frames.spans.find((s) => s.text.includes(" CLAVES "))!.fg)).toBe(PALETTES.fresco.gold);
    expect(frames.closed).not.toContain("CLAVES");
    expect(frames.closed).toMatch(/☞\s+2  /);
  });

  it("while it is open the reading keys do nothing", async () => {
    const frame = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressKey("?");
        yield* frameWith(app, "CLAVES");
        yield* app.pressKey("n");
        yield* app.pressKey("t");
        yield* app.pressKey("/");
        yield* app.settle;
        yield* app.pressEscape;
        yield* app.settle;
        return yield* app.render;
      }),
    );
    expect(frame).toContain("JHN·03·001");
    expect(frame).not.toContain("INDEX");
    expect(frame).not.toContain("TRANSLATIONES");
  });

  it("the palette's Show keybindings command opens it; Escape returns to the chapter", async () => {
    const frames = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressKey("/");
        yield* frameWith(app, "Show keybindings"); // listed under Commands
        yield* app.typeText("show");
        yield* app.settle;
        yield* app.pressEnter;
        const open = yield* frameWith(app, "CLAVES");
        yield* app.pressEscape;
        yield* app.settle;
        return { open, closed: yield* app.render };
      }),
    );
    expect(frames.open).not.toContain("INDEX");
    expect(frames.closed).not.toContain("CLAVES");
    expect(frames.closed).not.toContain("INDEX");
    expect(frames.closed).toContain("Nicodemus");
  });

  it("from a palette with nothing behind it, Escape returns to that palette", async () => {
    const frames = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* app.pressKey("/");
        yield* frameWith(app, "INDEX");
        yield* app.typeText("show");
        yield* app.settle;
        yield* app.pressEnter;
        const open = yield* frameWith(app, "CLAVES");
        yield* app.pressEscape;
        const back = yield* frameWith(app, "INDEX");
        return { open, back };
      }),
    );
    expect(frames.open).not.toContain("INDEX");
    expect(frames.back).not.toContain("CLAVES");
  });

  it("? opens it from the verse grid, and Escape returns to the grid", async () => {
    const frames = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* app.typeText("john");
        yield* app.pressEnter; // the chapter grid
        yield* frameWith(app, "Pick a chapter");
        yield* app.pressArrow("right");
        yield* app.pressArrow("right");
        yield* app.pressEnter; // John 3, then the verse grid
        yield* frameWith(app, "Pick a verse");
        yield* app.pressKey("?");
        const open = yield* frameWith(app, "CLAVES");
        yield* app.pressEscape;
        const back = yield* frameWith(app, "Pick a verse");
        return { open, back };
      }),
    );
    expect(frames.open).not.toContain("Pick a verse");
    expect(frames.back).not.toContain("CLAVES");
  });

  for (const [width, height] of SIZES) {
    it(`at ${width}x${height} it fits, scrolls to the end, and no key is cut off`, async () => {
      const result = await runAt(width, height, (app) =>
        Effect.gen(function* () {
          yield* openJohn3(app);
          yield* app.pressKey("?");
          const frames = [yield* frameWith(app, "CLAVES")];
          for (let i = 0; i < 60; i++) {
            yield* app.pressArrow("down");
            yield* app.settle;
            frames.push(yield* app.render);
          }
          return frames;
        }),
      );
      const seen = new Set<string>();
      for (const frame of result) {
        const rows = usedRows(frame);
        // The whole frame is on screen, above the page's HUD.
        expect(rows.length).toBe(height);
        expect(rows.findIndex((row) => row.includes("╔"))).toBeGreaterThan(0);
        expect(rows.findIndex((row) => row.includes("╝"))).toBeLessThan(height - 1);
        expect(rows[height - 1]).toContain("q quit");
        for (const text of framedText(frame)) {
          expect(text).not.toContain("…"); // nothing is cut
          const key = rowKey(text);
          if (key !== undefined) seen.add(key);
        }
      }
      // Every group and every key of the keymap was on screen at some scroll.
      expect(everyRow.filter((row) => !seen.has(row))).toEqual([]);
      // The scroll stops when the last row is on screen.
      const last = result[result.length - 1]!;
      expect(last).toBe(result[result.length - 2]!);
      expect(framedText(last).some((row) => /^    q +quit$/.test(row))).toBe(true);
      expect(last).toContain(`of ${keysViewRows().length}`);
      // The first frame starts at the top.
      expect(framedText(result[0]!)[0]).toBe("  Reading");
    });
  }
});

describe("red letter option", () => {
  const hexOf = (fg: { toInts(): number[] }) =>
    "#" + fg.toInts().slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");
  // John 3:3: "Jesus replied," is the narrator; "“Truly, truly…" is Jesus.
  const colorsOf = (app: Mounted) => {
    const spans = app.setup.captureSpans().lines.flatMap((line) => line.spans);
    const narrator = spans.find((s) => s.text.includes("Jesus replied,"));
    const jesus = spans.find((s) => s.text.includes("“Truly, truly, I tell you, no one can see"));
    return { narrator, jesus, frame: app.captureFrame() };
  };
  const mountWith = <A>(redLetter: boolean, look: Look, script: (app: Mounted) => Effect.Effect<A>) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const app = yield* OpenTuiTest.mount(
          App,
          { columns: 96, rows: 32, resume: null, glyphs: "rich", motion: false, redLetter, spread: true, ...look },
          { width: 96, height: 32 },
        );
        yield* openJohn3(app);
        return yield* script(app);
      }).pipe(Effect.scoped, Effect.provide(appLayer)),
    );

  it("is off by default: the words of Jesus are the terminal's text color, like every verse", async () => {
    const { narrator, jesus, frame } = await mountWith(false, FRESCO, (app) => Effect.sync(() => colorsOf(app)));
    expect(jesus?.fg.intent ?? narrator?.fg.intent).toBe("default");
    expect(narrator?.fg.intent).toBe("default");
    expect(frame).not.toContain("red letter │");
    expect(frame).toMatch(/JHN·03·001 │ BSB( │|  )/);
  });

  it("r turns it on: His words are the rubric color, the narrator's are not, and the HUD says so", async () => {
    for (const theme of ["fresco", "incunable"] as const) {
      const { narrator, jesus, frame } = await mountWith(false, { theme, colors: "truecolor" }, (app) =>
        Effect.gen(function* () {
          yield* app.pressKey("r");
          yield* app.settle;
          return colorsOf(app);
        }),
      );
      expect(hexOf(jesus!.fg)).toBe(PALETTES[theme].rubric);
      expect(narrator?.fg.intent).toBe("default");
      expect(frame).toContain("│ red letter");
    }
  });

  it("r again turns it off", async () => {
    const { jesus, frame } = await mountWith(false, FRESCO, (app) =>
      Effect.gen(function* () {
        yield* app.pressKey("r");
        yield* app.pressKey("r");
        yield* app.settle;
        return colorsOf(app);
      }),
    );
    expect(jesus === undefined || jesus.fg.intent === "default").toBe(true);
    expect(frame).not.toContain("│ red letter");
  });

  it("a saved option is on from the start", async () => {
    const { jesus } = await mountWith(true, FRESCO, (app) => Effect.sync(() => colorsOf(app)));
    expect(hexOf(jesus!.fg)).toBe(PALETTES.fresco.rubric);
  });

  it("without colors His words are italic", async () => {
    const { narrator, jesus } = await mountWith(true, { theme: "fresco", colors: "none" }, (app) => Effect.sync(() => colorsOf(app)));
    expect(jesus!.fg.intent).toBe("default");
    expect(jesus!.attributes & TextAttributes.ITALIC).toBe(TextAttributes.ITALIC);
    expect(narrator!.attributes & TextAttributes.ITALIC).toBe(0);
  });

  it("the Red letter command of the palette turns it on and closes the palette", async () => {
    const { jesus, frame } = await mountWith(false, FRESCO, (app) =>
      Effect.gen(function* () {
        yield* app.pressKey("/");
        yield* frameWith(app, "INDEX");
        yield* app.typeText("red");
        yield* frameWith(app, "Red letter");
        // "red" matches no book: the command is the only row.
        yield* app.pressEnter;
        yield* frameWith(app, "│ red letter");
        return colorsOf(app);
      }),
    );
    expect(frame).not.toContain("INDEX");
    expect(hexOf(jesus!.fg)).toBe(PALETTES.fresco.rubric);
  });

  it("the page behind an overlay has no rubric color", async () => {
    const spans = await mountWith(true, FRESCO, (app) =>
      Effect.gen(function* () {
        yield* app.pressKey("t");
        yield* frameWith(app, "TRANSLATIONES");
        return app.setup.captureSpans().lines.flatMap((line) => line.spans);
      }),
    );
    expect(spans.filter((s) => hexOf(s.fg) === PALETTES.fresco.rubric).map((s) => s.text)).toEqual([]);
  });
});

describe("errors", () => {
  // A first reference with no network and no cache: the error page.
  const offline = stubFetch(() => {
    throw new Error("connect ECONNREFUSED");
  });
  const offlineLayer = Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer, RememberRedLetter.layer, RememberTheme.layer).pipe(
    Layer.provide(verbumOver(HelloAoBibleRepositoryLayer.pipe(Layer.provide(offline.httpLayer)))),
  );
  const openOffline = (width: number, height: number) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const app = yield* mountAt(width, height);
        yield* app.typeText("john 3");
        yield* app.pressEnter;
        const frame = yield* frameWith(app, "Could not load this chapter.");
        return { frame, spans: app.setup.captureSpans().lines.flatMap((line) => line.spans) };
      }).pipe(Effect.scoped, Effect.provide(offlineLayer)),
    );
  const hexOf = (fg: { toInts(): number[] }) =>
    "#" + fg.toInts().slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");

  it("no network and no cache: says what happened and what to try", async () => {
    const { frame } = await openOffline(96, 32);
    expect(frame).toContain("⚠  Could not load this chapter.");
    expect(frame).toContain("The Bible API is unreachable, and this chapter is not in the");
    expect(frame).toContain("Try");
    expect(frame).toContain("• Check your network");
    expect(frame).toContain("• Run verbum sync BSB to read offline");
    expect(frame).toContain("IOANNES · III");
    const rows = usedRows(frame);
    expect(rows[rows.length - 1]).toContain("JHN·03 │ BSB │ ○ net  unreachable");
    expect(rows[rows.length - 1]).toContain("/ palette  q quit");
  });

  it("the ⚠ and the network state are amber; the text keeps the terminal's color", async () => {
    const { spans } = await openOffline(96, 32);
    expect(hexOf(spans.find((s) => s.text.includes("⚠"))!.fg)).toBe(PALETTES.fresco.amber);
    expect(hexOf(spans.find((s) => s.text.includes("○ net"))!.fg)).toBe(PALETTES.fresco.amber);
    expect(spans.find((s) => s.text.includes("Could not load this chapter."))?.fg.intent).toBe("default");
    expect(spans.find((s) => s.text.includes("Check your network"))?.fg.intent).toBe("default");
    expect(hexOf(spans.find((s) => s.text.includes("verbum sync BSB"))!.fg)).toBe(PALETTES.fresco.lapis);
  });

  it("the error page fits 60x20, with the HUD as the last row", async () => {
    const { frame } = await openOffline(60, 20);
    const rows = usedRows(frame);
    expect(rows.length).toBe(20);
    expect(rows[19]).toContain("JHN·03 │ BSB │ ○ net  unreachable");
    expect(frame).toContain("• Run verbum sync BSB to read offline");
  });

  // Seen in the captures: at the end of a book the page was titled with a
  // chapter that does not exist.
  it("n on the last chapter of a book keeps the chapter and says 'last chapter reached'", async () => {
    const john21 = stubFetch((url) => (url.endsWith("/JHN/21.json") ? jsonResponse(fixtureJson) : jsonResponse({}, 404)));
    const layer = Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer, RememberRedLetter.layer, RememberTheme.layer).pipe(
      Layer.provide(verbumOver(HelloAoBibleRepositoryLayer.pipe(Layer.provide(john21.httpLayer)))),
    );
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const app = yield* mountAt(96, 32);
        yield* app.typeText("john 21");
        yield* app.pressEnter;
        yield* frameWith(app, "IOANNES · XXI");
        yield* app.pressKey("n");
        const noticed = yield* frameWith(app, "last chapter reached");
        yield* app.pressArrow("down");
        yield* app.settle;
        return { noticed, after: yield* app.render, requested: [...john21.requested] };
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
    expect(result.noticed).toContain("IOANNES · XXI");
    expect(result.noticed).not.toContain("XXII");
    expect(result.noticed).toContain("JHN·21·001 │ BSB │ ⚠ last chapter reached");
    expect(result.noticed).toContain("Nicodemus"); // the chapter's text stays
    // No request for a chapter the book does not have.
    expect(result.requested.some((url) => url.includes("/JHN/22"))).toBe(false);
    // The notice lasts until the next key.
    expect(result.after).not.toContain("last chapter reached");
  });
});

describe("palette (INDEX)", () => {
  it("lists References and Books for a book and a chapter, over the dimmed chapter", async () => {
    const frame = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressKey("/");
        yield* frameWith(app, "INDEX");
        yield* app.typeText("john 3");
        return yield* frameWith(app, "References");
      }),
    );
    // The text between the frame's borders (the page shows at its sides).
    const list = overlayListRows(frame).map((row) => row.slice(row.indexOf("║") + 1, row.lastIndexOf("║")).trim());
    expect(list[0]).toBe("References");
    expect(list[1]).toMatch(/^▸ John 3\s+chapter 3 of 21$/);
    expect(list[2]).toMatch(/^1 John 3\s+chapter 3 of 5$/);
    expect(list).toContain("Books");
    expect(frame).not.toContain("Show keybindings"); // no keybindings view yet
  });

  it("Down then Enter opens the second reference, not the typed one", async () => {
    const frame = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressKey("/");
        yield* frameWith(app, "INDEX");
        yield* app.typeText("john 3");
        yield* frameWith(app, "References");
        yield* app.pressArrow("down");
        yield* app.pressEnter;
        // The stub API has no 1 John: John 3 stays on screen, and the HUD
        // names the chapter that could not be opened.
        return yield* frameWith(app, "1 John 3 is not in Berean Standard Bible");
      }),
    );
    expect(frame).toContain("IOANNES · III");
    expect(frame).not.toContain("I IOANNIS");
  });

  it("the Switch translation command opens the translation picker over the chapter", async () => {
    const frame = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressKey("/");
        yield* frameWith(app, "Switch translation");
        yield* app.pressArrow("down");
        yield* app.pressEnter;
        return yield* frameWith(app, "World English Bible");
      }),
    );
    expect(frame).toContain("TRANSLATIONES");
    expect(frame).not.toContain("INDEX");
    expect(frame).toContain("IOANNES · III");
  });

  // Seen in the captures: one letter of a long verse showed beside the frame.
  it("the overlay's rows hide the page from edge to edge: nothing shows beside the frame", async () => {
    const frame = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressKey("/");
        yield* frameWith(app, "INDEX");
        yield* app.typeText("john 3");
        return yield* frameWith(app, "References");
      }),
    );
    const framed = frame.split("\n").filter((row) => /[╔║╚]/.test(row));
    expect(framed.length).toBeGreaterThan(8);
    for (const row of framed) {
      const start = row.search(/[╔║╚]/);
      const end = Math.max(row.lastIndexOf("╗"), row.lastIndexOf("║"), row.lastIndexOf("╝"));
      expect((row.slice(0, start) + row.slice(end + 1)).trim()).toBe("");
    }
  });

  it("the page behind an overlay is dimmed: no signal color outside the overlay", async () => {
    const spans = await runAt(96, 32, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressKey("/");
        yield* frameWith(app, "INDEX");
        return app.setup.captureSpans().lines.map((line) => line.spans);
      }),
    );
    const hexOf = (fg: { toInts(): number[] }) =>
      "#" + fg.toInts().slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");
    // The HUD row (the last one) and the frieze row are behind the overlay.
    const behind = [...spans[1]!, ...spans[spans.length - 1]!].filter((s) => s.text.trim() !== "");
    expect(behind.length).toBeGreaterThan(0);
    for (const span of behind) expect(hexOf(span.fg)).toBe(PALETTES.fresco.dim);
  });
});

describe("translation picker", () => {
  const openPicker = (width: number, height: number) =>
    runAt(width, height, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressKey("t");
        return yield* frameWith(app, "World English Bible");
      }),
    );

  // Defect A5: the list opened on 'Auhelawa; the current one was not marked.
  it("lists the translation being read first, marked (current)", async () => {
    const frame = await openPicker(96, 32);
    const first = overlayListRows(frame)[0];
    expect(first).toContain("BSB");
    expect(first).toContain("Berean Standard Bible (current)");
  });

  // Defect A5: rows with other scripts shifted the frame's right border.
  for (const [width, height] of SIZES) {
    it(`every row keeps the frame's right border in place at ${width}x${height}`, async () => {
      const frame = await openPicker(width, height);
      // The fixture's translations, one of them in Arabic script.
      const list = overlayListRows(frame);
      expect(list.length).toBeGreaterThan(3);
      // The right border of every row is at the same column.
      const borderColumns = new Set(list.map((row) => displayWidth(row.slice(0, row.lastIndexOf("║")))));
      expect([...borderColumns]).toHaveLength(1);
    });
  }
});

// The double page: a terminal of 156 columns or more shows two pages of 76
// columns with a blank gutter of 4, like an open book.
describe("double page", () => {
  // At 200 columns the spread (156) starts at column 22: the left page is
  // columns 22-97, the gutter 98-101, the right page 102-177.
  const LEFT = 22;
  const RIGHT = LEFT + 76 + 4;
  const ruleOf = (frame: string) => frame.split("\n")[0]!;
  // The verse numbers of a page, top to bottom: the number is right-aligned
  // in columns 6-8 of the page.
  const numbersAt = (frame: string, pageLeft: number) =>
    frame.split("\n").flatMap((row) => {
      const m = /^ {4}[☞ ] ( {0,2}\d{1,3}) {2}\S/.exec(row.slice(pageLeft, pageLeft + 76));
      return m === null ? [] : [Number(m[1])];
    });
  // The column of the manicule of the focused verse.
  const manicule = (frame: string) => frame.split("\n").map((row) => row.indexOf("☞")).find((c) => c >= 0);
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

  it("at 200 columns: two pages, a blank gutter, one frieze and one HUD across both", async () => {
    const frame = await runAt(200, 30, openJohn3);
    const rows = usedRows(frame);
    // The rules are as wide as both pages and the gutter, centred.
    expect(ruleOf(frame).trim()).toBe("═".repeat(156));
    expect(ruleOf(frame).indexOf("═")).toBe(LEFT);
    expect(rows.filter((r) => r.includes("IOANNES"))).toHaveLength(1);
    expect(rows.filter((r) => r.includes("JHN·03"))).toHaveLength(1);
    expect(rows[rows.length - 1]).toContain("JHN·03·001");
    expect(rows).toHaveLength(30);
    // The text goes down the left page, then down the right page.
    const left = numbersAt(frame, LEFT);
    const right = numbersAt(frame, RIGHT);
    expect(left[0]).toBe(1);
    expect([...left, ...right]).toEqual(range(1, right[right.length - 1]!));
    expect(right.length).toBeGreaterThan(0);
    // The gutter is blank on every row of the body.
    expect(rows.slice(3, -2).map((r) => r.slice(LEFT + 76, RIGHT).trim())).toEqual(rows.slice(3, -2).map(() => ""));
    // A line of text is no longer than on a single page (60 columns).
    for (const r of rows.slice(3, -2)) expect(r.slice(LEFT, LEFT + 76).trimEnd().length).toBeLessThanOrEqual(11 + 60);
  });

  it("↓ and ↑ cross from one page to the other; the focus mark is on the page of the verse", async () => {
    const result = await runAt(200, 30, (app) =>
      Effect.gen(function* () {
        const first = yield* openJohn3(app);
        const lastLeft = numbersAt(first, LEFT).length;
        for (let i = 0; i < lastLeft; i++) yield* app.pressArrow("down");
        const crossed = yield* app.render;
        yield* app.pressArrow("up");
        const back = yield* app.render;
        return { first, lastLeft, crossed, back };
      }),
    );
    expect(manicule(result.first)).toBe(LEFT + 4);
    // The first verse of the right page has the focus; the spread is the same.
    expect(manicule(result.crossed)).toBe(RIGHT + 4);
    expect(usedRows(result.crossed).at(-1)).toContain(`JHN·03·${String(result.lastLeft + 1).padStart(3, "0")}`);
    expect(numbersAt(result.crossed, LEFT)).toEqual(numbersAt(result.first, LEFT));
    expect(manicule(result.back)).toBe(LEFT + 4);
    expect(usedRows(result.back).at(-1)).toContain(`JHN·03·${String(result.lastLeft).padStart(3, "0")}`);
  });

  it("] and [ turn a whole spread", async () => {
    const result = await runAt(200, 30, (app) =>
      Effect.gen(function* () {
        const first = yield* openJohn3(app);
        yield* app.pressKey("]");
        const next = yield* app.render;
        yield* app.pressKey("[");
        const back = yield* app.render;
        return { first, next, back };
      }),
    );
    const shown = [...numbersAt(result.first, LEFT), ...numbersAt(result.first, RIGHT)];
    // The next spread starts after the last verse of the right page.
    expect(numbersAt(result.next, LEFT)[0]).toBe(shown[shown.length - 1]! + 1);
    expect(manicule(result.next)).toBe(LEFT + 4);
    expect(numbersAt(result.back, LEFT)[0]).toBe(1);
  });

  it("at the end of the chapter the rest stays blank: the next chapter is not pulled into view", async () => {
    const frame = await runAt(200, 30, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        for (let i = 0; i < 5; i++) yield* app.pressKey("]");
        return yield* app.render;
      }),
    );
    const shown = [...numbersAt(frame, LEFT), ...numbersAt(frame, RIGHT)];
    // John 3 has 36 verses. The last spread ends there.
    expect(shown).toEqual(range(shown[0]!, 36));
    expect(usedRows(frame).filter((r) => r.includes("IOANNES · III"))).toHaveLength(1);
    // The right page is blank here: the last verses fit the left page.
    expect(numbersAt(frame, RIGHT)).toEqual([]);
    expect(usedRows(frame).slice(3, -2).every((r) => r.slice(RIGHT).trim() === "")).toBe(true);
  });

  it("one column below the threshold is a single page", async () => {
    const frame = await runAt(155, 30, openJohn3);
    expect(ruleOf(frame).trim()).toBe("═".repeat(76));
    const single = await runAt(100, 30, openJohn3);
    expect(usedRows(frame).map((r) => r.trim())).toEqual(usedRows(single).map((r) => r.trim()));
  });

  it("at exactly 156 columns the spread fills the terminal", async () => {
    const frame = await runAt(156, 30, openJohn3);
    expect(ruleOf(frame)).toBe("═".repeat(156));
    expect(numbersAt(frame, 80).length).toBeGreaterThan(0);
  });

  it("the switch keeps a single page at any width", async () => {
    const frame = await runAt(200, 30, openJohn3, FRESCO, false);
    expect(ruleOf(frame).trim()).toBe("═".repeat(76));
    const single = await runAt(100, 30, openJohn3);
    expect(usedRows(frame).map((r) => r.trim())).toEqual(usedRows(single).map((r) => r.trim()));
  });

  it("a resize across the threshold switches between one page and two, and keeps the focused verse on screen", async () => {
    const result = await runAt(200, 30, (app) =>
      Effect.gen(function* () {
        const first = yield* openJohn3(app);
        // Two verses into the right page.
        const target = numbersAt(first, LEFT).length + 2;
        for (let i = 1; i < target; i++) yield* app.pressArrow("down");
        const code = `JHN·03·${String(target).padStart(3, "0")}`;
        const wide = yield* frameWith(app, code);
        yield* app.resize(155, 30);
        const narrow = yield* frameWith(app, "═".repeat(76) + " ");
        yield* app.resize(156, 30);
        const again = yield* frameWith(app, "═".repeat(156));
        return { target, code, wide, narrow, again };
      }),
    );
    const focusedVerse = (frame: string) => {
      const row = frame.split("\n").find((r) => r.includes("☞"))!;
      return Number(/☞ +(\d+)/.exec(row)![1]);
    };
    expect(manicule(result.wide)).toBe(RIGHT + 4);
    // One page: the page is the one that holds the verse.
    expect(ruleOf(result.narrow).trim()).toBe("═".repeat(76));
    expect(focusedVerse(result.narrow)).toBe(result.target);
    expect(usedRows(result.narrow).at(-1)).toContain(result.code);
    // Two pages again: the verse is on the right page of the first spread.
    expect(focusedVerse(result.again)).toBe(result.target);
    expect(manicule(result.again)).toBe(80 + 4);
    expect(usedRows(result.again).at(-1)).toContain(result.code);
  });

  it("an overlay stays centred with its own width, and clears its rows across both pages", async () => {
    const frame = await runAt(200, 30, (app) =>
      Effect.gen(function* () {
        yield* openJohn3(app);
        yield* app.pressKey("/");
        return yield* frameWith(app, "INDEX");
      }),
    );
    const framed = frame.split("\n").filter((r) => r.includes("║") || r.includes("╔") || r.includes("╚"));
    expect(framed.length).toBeGreaterThan(3);
    for (const r of framed) {
      expect(r.trim().length).toBe(58);
      expect(r.length - r.trimStart().length).toBe((200 - 58) / 2);
    }
    // The chrome behind is still the spread.
    expect(ruleOf(frame).trim()).toBe("═".repeat(156));
  });

  it("the welcome screen stays a single page", async () => {
    const wide = await runAt(200, 30, (app) => frameWith(app, "VERBVM"));
    for (const r of usedRows(wide)) expect(r.trim().length).toBeLessThanOrEqual(76);
  });
});
