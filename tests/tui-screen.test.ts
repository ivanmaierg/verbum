// Why: what the screen looks like, on OpenTUI's test renderer: the colors the
// frame carries, and that every view fits the terminal. The app runs over the
// real adapter with a stub fetch (John 3 exists; other chapters 404).

import { describe, it, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { OpenTuiTest } from "@effect/ui-opentui/testing";
import { App } from "@/tui/app/app";
import { FetchChapter, FetchTranslations, RememberFavorites, RememberSession } from "@/tui/app/fetch-chapter";
import { HelloAoBibleRepositoryLayer } from "@/api/hello-ao-bible-repository";
import { jsonResponse, stubFetch, verbumOver } from "@/testing/stub-layers";
import { displayWidth } from "@/tui/reader/reader-layout";
import { PALETTES, type ColorDepth, type ThemeName } from "@/tui/theme/theme";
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
const appLayer = Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer).pipe(
  Layer.provide(verbumOver(HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer)))),
);

type Look = { readonly theme: ThemeName; readonly colors: ColorDepth; readonly glyphs?: "rich" | "plain" };
const FRESCO: Look = { theme: "fresco", colors: "truecolor" };

const mountAt = (width: number, height: number, look: Look = FRESCO) =>
  OpenTuiTest.mount(App, { columns: width, rows: height, resume: null, glyphs: "rich", ...look }, { width, height });
type Mounted = Effect.Success<ReturnType<typeof mountAt>>;

const runAt = <A>(
  width: number,
  height: number,
  script: (app: Mounted) => Effect.Effect<A>,
  look: Look = FRESCO,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const app = yield* mountAt(width, height, look);
      return yield* script(app);
    }).pipe(Effect.scoped, Effect.provide(appLayer)),
  );

const frameWith = (app: Mounted, text: string) =>
  Effect.gen(function* () {
    for (let i = 0; i < 50; i++) {
      const frame = yield* app.render;
      if (frame.includes(text)) return frame;
      yield* Effect.sleep("20 millis");
    }
    const last = yield* app.render;
    throw new Error(`timed out waiting for "${text}" in the frame:\n${last}`);
  });

const openJohn3 = (app: Mounted) =>
  Effect.gen(function* () {
    yield* app.pressKey("x");
    yield* app.settle;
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

describe("TUI fits the terminal", () => {
  // Defect A2: at 96x32 the bottom border and the key hints were off screen.
  for (const [width, height] of SIZES) {
    it(`reading view at ${width}x${height}: the key hints are the last row used`, async () => {
      const frame = await runAt(width, height, openJohn3);
      const rows = usedRows(frame);
      expect(rows.length).toBeLessThanOrEqual(height);
      expect(rows[rows.length - 1]).toContain("q quit");
    });

    it(`translation picker at ${width}x${height}: the key hints stay on screen`, async () => {
      const frame = await runAt(width, height, (app) =>
        Effect.gen(function* () {
          yield* openJohn3(app);
          yield* app.pressKey("t");
          return yield* frameWith(app, "World English Bible");
        }),
      );
      const rows = usedRows(frame);
      expect(rows.length).toBeLessThanOrEqual(height);
      expect(rows[rows.length - 1]).toContain("Esc");
    });
  }

  it("the chapter grid of a long book stays inside the frame at 60x20", async () => {
    const frame = await runAt(60, 20, (app) =>
      Effect.gen(function* () {
        yield* app.pressKey("x");
        yield* app.settle;
        yield* app.typeText("psalms");
        yield* app.pressKey("\t");
        yield* frameWith(app, "Pick a chapter");
        // Down 14 rows: chapter 141, the last row of the 150 chapters.
        for (let i = 0; i < 14; i++) yield* app.pressArrow("down");
        yield* app.settle;
        return yield* app.render;
      }),
    );
    expect(frame).toContain("☞141");
    expect(usedRows(frame).at(-1)).toContain("Pick a chapter");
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
        const palette = yield* frameWith(app, "Type a reference");
        yield* app.pressEscape;
        const back = yield* frameWith(app, "Nicodemus");
        return { palette, back };
      }),
    );
    expect(frames.palette).toContain("Esc close");
    expect(frames.back).toMatch(/☞\s+3  /);
    expect(frames.back).not.toContain("Type a reference");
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
    const first = frame.split("\n").find((row) => row.includes("☞"));
    expect(first).toContain("Berean Standard Bible (current)");
  });

  // Defect A5: rows with other scripts ran past their columns.
  for (const [width, height] of SIZES) {
    it(`every row stays inside the page, with its right margin, at ${width}x${height}`, async () => {
      const frame = await openPicker(width, height);
      const rows = usedRows(frame);
      const top = rows.findIndex((row) => row.includes("─"));
      const list = rows.slice(top + 1, -2);
      expect(list.length).toBeGreaterThan(5);
      const page = displayWidth(rows[0]!.trimEnd());
      for (const row of list) expect(displayWidth(row.trimEnd())).toBeLessThanOrEqual(page - 2);
    });
  }
});
