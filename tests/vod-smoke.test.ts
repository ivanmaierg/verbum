// Why: end-to-end smoke for `verbum vod` through run() with a stub repository
// Layer, so no real HTTP hits CI. A fixed date makes the verse deterministic.

import { describe, it, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { run } from "@/cli/run";
import { VERSE_POOL } from "@/cli/verse-pool-data";
import { pickVerseForDate } from "@/application/verse-pool";
import type { Chapter } from "@/domain/passage";
import { makeTranslationId } from "@/domain/translations";
import { NetworkError } from "@/domain/errors";
import { failingRepositoryLayer, noCacheLayer, stubRepositoryLayer } from "@/testing/stub-layers";
import { captureOutput } from "@/testing/capture-output";

// A repository whose verse text names (book, chapter, verse), so the test can
// assert what reached stdout.
const stubRepoOnly = stubRepositoryLayer((_translation, book, chapter) => {
  // Return a chapter with verses 1..50 so any pool entry resolves.
  const verses = Array.from({ length: 50 }, (_, i) => ({
    number: i + 1,
    text: `STUB ${book} ${chapter}:${i + 1}`,
  }));
  return Effect.succeed({
    translationId: makeTranslationId("BSB"),
    book,
    chapter,
    verses,
  } satisfies Chapter);
});

const stubRepo = Layer.merge(stubRepoOnly, noCacheLayer);
const failingRepo = Layer.merge(
  failingRepositoryLayer(NetworkError.make({ message: "simulated failure" })),
  noCacheLayer,
);

describe("smoke — verbum vod exit-1 path (repo failure)", () => {
  it("returns 1 and writes the network error to stderr when the repository fails", async () => {
    const fixed = new Date("2026-01-15");
    const { result, stdout, stderr } = await captureOutput(() => run(["vod"], failingRepo, () => fixed));
    expect(result).toBe(1);
    expect(stderr).toContain("network failure");
    // stdout must not contain verse content on failure
    expect(stdout).toBe("");
  });
});

describe("smoke — verbum vod happy path", () => {
  it("with a fixed date prints the picked verse and exits 0", async () => {
    const fixed = new Date(2025, 2, 15); // Mar 15 → day 74 → VERSE_POOL[74]
    const expected = pickVerseForDate(fixed, VERSE_POOL);
    const { result, stdout } = await captureOutput(() => run(["vod"], stubRepo, () => fixed));
    expect(result).toBe(0);
    expect(stdout).toContain(`STUB ${expected.usfm} ${expected.chapter}:${expected.verse}`);
  });

  it("is deterministic: same date → same stdout", async () => {
    const fixed = new Date(2025, 6, 4);
    const a = await captureOutput(() => run(["vod"], stubRepo, () => fixed));
    const b = await captureOutput(() => run(["vod"], stubRepo, () => fixed));
    expect(a.stdout).toBe(b.stdout);
    expect(a.stdout.length).toBeGreaterThan(0);
  });

  it("vod --format json prints a JSON object with the reference", async () => {
    const fixed = new Date(2025, 2, 15);
    const { result, stdout } = await captureOutput(() =>
      run(["vod", "--format", "json"], stubRepo, () => fixed),
    );
    expect(result).toBe(0);
    const parsed = JSON.parse(stdout);
    expect(parsed.verses).toHaveLength(1);
    expect(typeof parsed.reference).toBe("string");
  });
});

// ─── Smoke: loading suppression under NO_COLOR=1 ─────────────────────────────

describe("smoke — vod writes no spinner bytes to stderr when NO_COLOR=1", () => {
  it("no Braille frames and no \\r written to stderr", async () => {
    const savedNoColor = process.env.NO_COLOR;
    let stderr = "";
    try {
      process.env.NO_COLOR = "1";
      ({ stderr } = await captureOutput(() => run(["vod"], stubRepo, () => new Date("2026-01-15"))));
    } finally {
      if (savedNoColor === undefined) {
        delete process.env.NO_COLOR;
      } else {
        process.env.NO_COLOR = savedNoColor;
      }
    }

    for (const frame of ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]) {
      expect(stderr).not.toContain(frame);
    }
    expect(stderr).not.toContain("\r");
  });
});
