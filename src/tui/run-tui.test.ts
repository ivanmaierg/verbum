import { describe, it, expect } from "bun:test";
import { Effect } from "effect";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { debugLogLayer, motionFor, terminalProblem, waitsForThemeMode, widthMethodOverride } from "@/tui/run-tui";
import { clockAfterFetch, clockAfterKey, clockAfterTick, isStaleResult, screenAfter } from "@/tui/app/app";
import { ARRIVAL_TICKS, LOAD_VISIBLE_TICKS } from "@/tui/chrome/loading";
import type { ReaderState } from "@/tui/reader/reader-reducer";
import type { Reference } from "@/domain/reference";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";

describe("terminalProblem (TUI start guard)", () => {
  it("refuses a non-TTY stdout", () => {
    expect(terminalProblem({ isTTY: false, columns: 100, rows: 40 })).toBe(
      "verbum: interactive TUI requires a TTY — run without piping",
    );
  });

  it("refuses a terminal smaller than 60×20 and names the size", () => {
    expect(terminalProblem({ isTTY: true, columns: 59, rows: 40 })).toBe(
      "verbum: terminal too small (minimum 60×20, current 59×40)",
    );
    expect(terminalProblem({ isTTY: true, columns: 80, rows: 19 })).toContain("current 80×19");
  });

  it("accepts a 60×20 TTY", () => {
    expect(terminalProblem({ isTTY: true, columns: 60, rows: 20 })).toBeNull();
  });
});

describe("motionFor (VERBUM_NO_MOTION turns every animation off)", () => {
  it("motion is on in an interactive terminal", () => {
    expect(motionFor({}, true)).toBe(true);
  });

  it("VERBUM_NO_MOTION=1 turns it off; an empty value or 0 does not", () => {
    expect(motionFor({ VERBUM_NO_MOTION: "1" }, true)).toBe(false);
    expect(motionFor({ VERBUM_NO_MOTION: "true" }, true)).toBe(false);
    expect(motionFor({ VERBUM_NO_MOTION: "" }, true)).toBe(true);
    expect(motionFor({ VERBUM_NO_MOTION: "0" }, true)).toBe(true);
  });

  it("a terminal that is not interactive has no motion", () => {
    expect(motionFor({}, false)).toBe(false);
    expect(motionFor({}, undefined)).toBe(false);
  });
});

describe("waitsForThemeMode (auto needs the terminal's mode)", () => {
  it("waits when VERBUM_THEME is not set, is not a theme, or is auto: the preferences or the palette can choose auto", () => {
    expect(waitsForThemeMode(undefined)).toBe(true);
    expect(waitsForThemeMode("")).toBe(true);
    expect(waitsForThemeMode("solarized")).toBe(true);
    expect(waitsForThemeMode("Auto")).toBe(true);
  });

  it("does not wait when VERBUM_THEME fixes a theme that needs no mode", () => {
    expect(waitsForThemeMode("terminal")).toBe(false);
    expect(waitsForThemeMode("fresco")).toBe(false);
    expect(waitsForThemeMode("INCUNABLE")).toBe(false);
  });
});

describe("screenAfter (the welcome screen and the reader)", () => {
  const palette: ReaderState = { kind: "awaiting", query: "john 3", parseError: null, suggestions: [], selectedIndex: -1, phase: "book", chapters: [], bookChosen: null };

  it("typing keeps the welcome screen; Enter opens the reader", () => {
    expect(screenAfter("welcome", palette, { type: "QueryTyped", query: "john 3:1" })).toBe("welcome");
    expect(screenAfter("welcome", palette, { type: "QuerySubmitted" })).toBe("reader");
  });

  it("Escape in a palette with nothing behind it returns to the welcome screen", () => {
    expect(screenAfter("reader", palette, { type: "PaletteDismissed" })).toBe("welcome");
  });

  it("Escape in a palette over a chapter, or in its chapter grid, stays in the reader", () => {
    const loading: ReaderState = { kind: "loading", ref: { book: "JHN" as import("@/domain/book-id").BookId, chapter: 3, verses: { start: 1, end: 1 } }, intent: "view", translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };
    const failed: ReaderState = { kind: "network-error", ref: loading.ref, reason: { _tag: "NetworkError", message: "x" }, translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };
    expect(screenAfter("reader", { ...palette, returnTo: failed }, { type: "PaletteDismissed" })).toBe("reader");
    expect(screenAfter("reader", { ...palette, phase: "chapter" }, { type: "PaletteDismissed" })).toBe("reader");
    expect(screenAfter("reader", palette, { type: "QueryTyped", query: "x" })).toBe("reader");
  });
});

describe("the load clock (a load shows only after about 150 ms)", () => {
  const ref = (chapter: number) => ({ book: "JHN" as import("@/domain/book-id").BookId, chapter, verses: { start: 1, end: 1 } });
  const translation = { translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };
  const loaded = (chapter: number): ReaderState => ({
    kind: "loaded",
    passage: { reference: ref(chapter), verses: [{ number: 1, text: "x" }] },
    ref: ref(chapter),
    cursorIndex: 0,
    pageStartIndex: 0,
    versePicker: null,
    translationPicker: null,
    ...translation,
  });
  const loading = (chapter: number): ReaderState => ({ kind: "loading", ref: ref(chapter), intent: "view", ...translation });

  it("a new load starts the clock at zero; a key that starts no load keeps it", () => {
    expect(clockAfterKey(loaded(3), loading(4), { loadTicks: 9, arrival: 2 })).toEqual({ loadTicks: 0, arrival: 0 });
    expect(clockAfterKey(loading(4), loading(4), { loadTicks: 9, arrival: 0 })).toEqual({ loadTicks: 9, arrival: 0 });
  });

  it("any key ends the arrival", () => {
    expect(clockAfterKey(loaded(4), loaded(4), { loadTicks: 0, arrival: 3 }).arrival).toBe(0);
  });

  it("a tick makes a running load one frame older and the arrival one frame shorter", () => {
    expect(clockAfterTick(loading(4), { loadTicks: 1, arrival: 0 })).toEqual({ loadTicks: 2, arrival: 0 });
    expect(clockAfterTick(loaded(4), { loadTicks: 0, arrival: 3 })).toEqual({ loadTicks: 0, arrival: 2 });
    expect(clockAfterTick(loaded(4), { loadTicks: 0, arrival: 0 })).toEqual({ loadTicks: 0, arrival: 0 });
  });

  it("a chapter that lands after a visible load shows the arrival", () => {
    expect(clockAfterFetch(loading(4), loaded(4), { loadTicks: LOAD_VISIBLE_TICKS, arrival: 0 }, true)).toEqual({
      loadTicks: 0,
      arrival: ARRIVAL_TICKS,
    });
  });

  it("a chapter that lands before the load was visible shows nothing: no flash for a cached chapter", () => {
    expect(clockAfterFetch(loading(4), loaded(4), { loadTicks: LOAD_VISIBLE_TICKS - 1, arrival: 0 }, true).arrival).toBe(0);
  });

  it("without motion, and for a load that failed, there is no arrival", () => {
    expect(clockAfterFetch(loading(4), loaded(4), { loadTicks: 20, arrival: 0 }, false).arrival).toBe(0);
    const back = { ...loaded(3), notice: "could not load John 4: network unreachable" } as ReaderState;
    expect(clockAfterFetch(loading(4), back, { loadTicks: 20, arrival: 0 }, true).arrival).toBe(0);
  });
});

describe("widthMethodOverride (column counting inside a multiplexer)", () => {
  it("asks for wcwidth inside tmux or GNU screen", () => {
    expect(widthMethodOverride({ TMUX: "/tmp/tmux-501/default,1,0" })).toBe("OPENTUI_FORCE_WCWIDTH");
    expect(widthMethodOverride({ STY: "1234.pts-0.host" })).toBe("OPENTUI_FORCE_WCWIDTH");
  });

  it("leaves OpenTUI's own detection outside a multiplexer", () => {
    expect(widthMethodOverride({})).toBeUndefined();
    expect(widthMethodOverride({ TMUX: "" })).toBeUndefined();
  });

  it("a switch the user set wins", () => {
    expect(widthMethodOverride({ TMUX: "x", OPENTUI_FORCE_UNICODE: "1" })).toBeUndefined();
    expect(widthMethodOverride({ TMUX: "x", OPENTUI_FORCE_WCWIDTH: "1" })).toBeUndefined();
  });
});

describe("isStaleResult (fetch results apply only to the load they answer)", () => {
  const ref = (book: string, chapter: number): Reference => ({
    book: book as import("@/domain/book-id").BookId,
    chapter,
    verses: { start: 1, end: 1 },
  });
  const loadingJohn3: ReaderState = { kind: "loading", ref: ref("JHN", 3), intent: "view", translationId: DEFAULT_TRANSLATION_ID, translationName: "Berean Standard Bible" };

  it("a result for the chapter being loaded is not stale", () => {
    expect(
      isStaleResult(loadingJohn3, {
        type: "PassageFetched",
        passage: { reference: ref("JHN", 3), verses: [] },
      }, "BSB"),
    ).toBe(false);
    expect(
      isStaleResult(loadingJohn3, {
        type: "FetchFailed",
        ref: ref("JHN", 3),
        reason: { _tag: "NetworkError", message: "x" },
      }, "BSB"),
    ).toBe(false);
  });

  it("a result for another chapter, or when nothing loads, is stale", () => {
    expect(
      isStaleResult(loadingJohn3, {
        type: "PassageFetched",
        passage: { reference: ref("GEN", 1), verses: [] },
      }, "BSB"),
    ).toBe(true);
    expect(
      isStaleResult({ ...loadingJohn3, ref: ref("JHN", 4) }, {
        type: "FetchFailed",
        ref: ref("JHN", 3),
        reason: { _tag: "NetworkError", message: "x" },
      }, "BSB"),
    ).toBe(true);
  });

  it("a result that arrives when nothing is loading is stale", () => {
    const awaiting: ReaderState = { kind: "awaiting", query: "", parseError: null, suggestions: [], selectedIndex: -1, phase: "book", chapters: [], bookChosen: null };
    expect(
      isStaleResult(awaiting, { type: "PassageFetched", passage: { reference: ref("JHN", 3), verses: [] } }, "BSB"),
    ).toBe(true);
  });

  it("other actions are never stale", () => {
    expect(isStaleResult(loadingJohn3, { type: "CursorMovedDown" }, "BSB")).toBe(false);
  });

  it("a result for the same chapter in another translation is stale", () => {
    expect(
      isStaleResult(loadingJohn3, { type: "PassageFetched", passage: { reference: ref("JHN", 3), verses: [] } }, "KJV"),
    ).toBe(true);
  });
});

// VERBUM_DEBUG_LOG (review of PR #32, R3-002): the debug log sink.
describe("debugLogLayer", () => {
  const run = (file: string | undefined) =>
    Effect.runPromise(Effect.logDebug("favorite not saved", { _tag: "PreferencesError" }).pipe(Effect.provide(debugLogLayer(file))));

  it("with a file, debug entries are appended to it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "verbum-debug-log-"));
    try {
      const file = join(dir, "debug.log");
      await run(file);
      await run(file);
      const lines = readFileSync(file, "utf8").trim().split("\n");
      expect(lines.length).toBe(2);
      expect(lines[0]).toContain("Debug");
      expect(lines[0]).toContain("favorite not saved");
      expect(lines[0]).toContain("PreferencesError");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a new debug log is private (0600)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "verbum-debug-log-"));
    try {
      const file = join(dir, "debug.log");
      await run(file);
      expect(statSync(file).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("unset or empty: no file and no debug logging; a file that cannot be written is ignored", async () => {
    const dir = mkdtempSync(join(tmpdir(), "verbum-debug-log-"));
    try {
      await run(undefined);
      await run("");
      await run(join(dir, "missing-dir", "debug.log"));
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
