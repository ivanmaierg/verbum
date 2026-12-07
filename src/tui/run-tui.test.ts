import { describe, it, expect } from "bun:test";
import { Effect } from "effect";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { debugLogLayer, terminalProblem, widthMethodOverride } from "@/tui/run-tui";
import { isStaleResult } from "@/tui/app/app";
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
