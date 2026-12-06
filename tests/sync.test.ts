// Why: `verbum sync <translation>` (Ivan, 2026-12-06) through the core and the
// CLI, with stub repositories (no network).

import { describe, it, expect } from "bun:test";
import { Effect } from "effect";
import { run } from "@/cli/run";
import { Verbum, type SyncReport } from "@/core/verbum";
import { ChapterNotFound, RepoError, NetworkError } from "@/domain/errors";
import { makeTranslationId } from "@/domain/translations";
import { stubRepositoryLayer, verbumOver } from "@/testing/stub-layers";
import { captureOutput } from "@/testing/capture-output";
import type { BookRange } from "@/application/ports/bible-repository";

// RUT (4 chapters), JUD (1), and TOB (deuterocanon: verbum cannot open it).
const books: BookRange[] = [
  { id: "RUT", firstChapter: 1, lastChapter: 4 },
  { id: "JUD", firstChapter: 1, lastChapter: 1 },
  { id: "TOB", firstChapter: 1, lastChapter: 14 },
];

function syncRepo(options: { failOn?: string; absent?: string; unknownTranslation?: boolean } = {}) {
  const fetched: string[] = [];
  const layer = stubRepositoryLayer(
    (translationId, book, chapter) =>
      Effect.suspend(() => {
        const key = `${book} ${chapter}`;
        fetched.push(`${translationId} ${key}`);
        const error: RepoError | undefined =
          key === options.absent
            ? ChapterNotFound.make({ chapter })
            : key === options.failOn
              ? NetworkError.make({ message: "down" })
              : undefined;
        return error !== undefined
          ? Effect.fail(error)
          : Effect.succeed({ translationId, book, chapter, verses: [{ number: 1, text: "x" }] });
      }),
    () => Effect.succeed([]),
    (translationId) =>
      options.unknownTranslation
        ? Effect.fail(RepoError.cases.TranslationNotFound.make({ id: translationId }))
        : Effect.succeed(books),
  );
  return { fetched, layer: verbumOver(layer) };
}

const syncWith = (layer: ReturnType<typeof syncRepo>["layer"]) => {
  const progress: Array<[number, number]> = [];
  return Effect.runPromise(
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      const report: SyncReport = yield* verbum.syncTranslation(makeTranslationId("KJV"), (done, total) =>
        Effect.sync(() => void progress.push([done, total])),
      );
      return { report, progress };
    }).pipe(Effect.provide(layer)),
  );
};

describe("Verbum.syncTranslation", () => {
  it("fetches every chapter of the books verbum can open, in that translation, and reports progress", async () => {
    const repo = syncRepo();
    const { report, progress } = await syncWith(repo.layer);
    expect(report).toEqual({ chapters: 5, absent: 0, failed: [], skippedBooks: ["TOB"] });
    expect(repo.fetched.sort()).toEqual(["KJV JUD 1", "KJV RUT 1", "KJV RUT 2", "KJV RUT 3", "KJV RUT 4"]);
    expect(progress[0]).toEqual([0, 5]);
    expect(progress[progress.length - 1]).toEqual([5, 5]);
    expect(progress).toHaveLength(6);
  });

  it("a failing chapter is reported, the others still sync", async () => {
    const repo = syncRepo({ failOn: "RUT 3" });
    const { report } = await syncWith(repo.layer);
    expect(report.failed).toEqual(["RUT 3"]);
    expect(report.chapters).toBe(4);
    expect(repo.fetched).toHaveLength(5);
  });

  it("a chapter the translation does not have (404) is absent, not a failure", async () => {
    const repo = syncRepo({ absent: "RUT 2" });
    const { report } = await syncWith(repo.layer);
    expect(report).toEqual({ chapters: 4, absent: 1, failed: [], skippedBooks: ["TOB"] });
  });

  it("an unknown translation fails with TranslationNotFound", async () => {
    const repo = syncRepo({ unknownTranslation: true });
    await expect(syncWith(repo.layer)).rejects.toBeDefined();
    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const verbum = yield* Verbum;
        return yield* Effect.flip(verbum.syncTranslation(makeTranslationId("NOPE"), () => Effect.void));
      }).pipe(Effect.provide(repo.layer)),
    );
    expect(error).toEqual({ _tag: "TranslationNotFound", id: "NOPE" });
  });
});

describe("verbum sync <translation> (CLI)", () => {
  it("prints a summary on stdout and exits 0; no progress on a non-TTY stderr", async () => {
    const repo = syncRepo();
    const { result, stdout, stderr } = await captureOutput(() => run(["sync", "KJV"], repo.layer));
    expect(result).toBe(0);
    expect(stdout).toBe(
      "Synced KJV: 5 chapters ready for offline reading. Skipped 1 books verbum cannot open yet (TOB).\n",
    );
    expect(stderr).toBe("");
  });

  it("some chapters failed → exit 1 and a retry hint on stderr", async () => {
    const repo = syncRepo({ failOn: "JUD 1" });
    const { result, stdout, stderr } = await captureOutput(() => run(["sync", "KJV"], repo.layer));
    expect(result).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("1 chapters of KJV could not be downloaded (JUD 1)");
    expect(stderr).toContain("Run verbum sync KJV again");
  });

  it("an unknown translation → exit 1 with the not-found message", async () => {
    const repo = syncRepo({ unknownTranslation: true });
    const { result, stderr } = await captureOutput(() => run(["sync", "NOPE"], repo.layer));
    expect(result).toBe(1);
    expect(stderr).toContain('translation "NOPE" not found');
  });

  it("no translation given → exit 2 (usage error)", async () => {
    const repo = syncRepo();
    const { result } = await captureOutput(() => run(["sync"], repo.layer));
    expect(result).toBe(2);
  });
});
