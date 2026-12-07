import { describe, it, expect } from "bun:test";
import {
  ARRIVAL_TICKS,
  HANDS_WIDTH,
  LOAD_TICK_MS,
  LOAD_VISIBLE_TICKS,
  approachingHands,
  errorCopy,
  handsText,
  isLoadVisible,
  joinedHands,
  loadingDots,
} from "@/tui/chrome/loading";
import { GLYPHS } from "@/tui/chrome/chrome";
import { displayWidth } from "@/tui/reader/display-width";

describe("a load shows only when the wait is longer than about 150 ms", () => {
  it("the first frames show nothing", () => {
    expect(LOAD_VISIBLE_TICKS * LOAD_TICK_MS).toBe(150);
    expect(isLoadVisible(0)).toBe(false);
    expect(isLoadVisible(1)).toBe(false);
    expect(isLoadVisible(2)).toBe(true);
    expect(isLoadVisible(40)).toBe(true);
  });

  it("the joined manicules stay for about 300 ms after a visible load", () => {
    expect(ARRIVAL_TICKS * LOAD_TICK_MS).toBe(300);
  });
});

describe("approachingHands (two manicules approach each other)", () => {
  const at = (ticks: number, motion = true) => approachingHands(ticks, GLYPHS.rich, motion);

  it("always takes 26 columns", () => {
    for (let ticks = 0; ticks < 80; ticks++) expect(displayWidth(handsText(at(ticks)))).toBe(HANDS_WIDTH);
  });

  it("starts far apart when the load becomes visible", () => {
    expect(handsText(at(LOAD_VISIBLE_TICKS))).toBe("─☞" + " ".repeat(22) + "☜─");
  });

  it("comes closer every second frame until the manicules touch", () => {
    const gaps = Array.from({ length: 24 }, (_, i) => at(LOAD_VISIBLE_TICKS + i).gap.length);
    expect(gaps[0]).toBe(22);
    expect(gaps[2]).toBe(20);
    expect(gaps[22]).toBe(0);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]!).toBeLessThanOrEqual(gaps[i - 1]!);
    expect(handsText(at(LOAD_VISIBLE_TICKS + 23))).toBe("─".repeat(12) + "☞☜" + "─".repeat(12));
  });

  it("starts again while the load still runs", () => {
    expect(at(LOAD_VISIBLE_TICKS + 24)).toEqual(at(LOAD_VISIBLE_TICKS));
  });

  it("without motion the manicules stand still", () => {
    expect(at(3, false)).toEqual(at(60, false));
    expect(at(3, false).gap.length).toBeGreaterThan(0);
  });

  it("uses the plain glyphs when asked", () => {
    expect(handsText(approachingHands(LOAD_VISIBLE_TICKS, GLYPHS.plain, true))).toBe("─▶" + " ".repeat(22) + "◀─");
  });

  it("joinedHands is the two manicules touching", () => {
    expect(handsText(joinedHands(GLYPHS.rich))).toBe("─".repeat(12) + "☞☜" + "─".repeat(12));
  });
});

describe("loadingDots", () => {
  it("cycles one, two and three dots, always in three columns", () => {
    const seen = new Set(Array.from({ length: 24 }, (_, t) => loadingDots(t, true)));
    expect([...seen].sort()).toEqual(["·  ", "·· ", "···"]);
  });
  it("without motion it is three dots", () => {
    expect(loadingDots(5, false)).toBe("···");
  });
});

describe("errorCopy (loud and actionable)", () => {
  const target = { book: "JHN", chapter: 3, translationId: "BSB", translationName: "Berean Standard Bible" };
  const textOf = (tip: ReadonlyArray<{ text: string }>) => tip.map((p) => p.text).join("");

  it("no network: says so, and what to try", () => {
    const copy = errorCopy({ _tag: "NetworkError", message: "x" }, target);
    expect(copy.title).toBe("Could not load this chapter.");
    expect(copy.body).toBe("The Bible API is unreachable, and this chapter is not in the local cache yet.");
    expect(copy.tips.map(textOf)).toEqual([
      "Check your network",
      "Switch to a chapter or translation you already read",
      "Run verbum sync BSB to read offline",
    ]);
    expect(copy.tips[2]!.find((p) => p.command)?.text).toBe("verbum sync BSB");
    expect(copy.hud).toBe("unreachable");
  });

  it("a chapter the translation does not have: names both", () => {
    const copy = errorCopy({ _tag: "ChapterNotFound", chapter: 3 }, target);
    expect(copy.title).toBe("This chapter is not in this translation.");
    expect(copy.body).toBe("Berean Standard Bible does not have John 3.");
    expect(copy.hud).toBe("not found");
  });

  it("every other reason has a title, a body, tips and a HUD word", () => {
    for (const reason of [
      { _tag: "SchemaMismatch", details: "x" },
      { _tag: "TranslationNotFound", id: "XYZ" },
      { _tag: "BookNotFound", id: "JHN" },
      { _tag: "VerseNotFound" },
    ] as const) {
      const copy = errorCopy(reason, target);
      expect(copy.title.length).toBeGreaterThan(10);
      expect(copy.body.length).toBeGreaterThan(10);
      expect(copy.tips.length).toBeGreaterThan(0);
      expect(copy.hud.length).toBeGreaterThan(0);
    }
  });
});
