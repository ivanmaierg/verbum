// Why: Ivan's answers (2026-12-06), end to end on OpenTUI's test renderer:
//   - reopen where the reader left off (last translation + position);
//   - keep the current chapter visible and dimmed while the next one loads.

import { describe, it, expect } from "bun:test";
import { Deferred, Effect, Layer } from "effect";
import { OpenTuiTest } from "@effect/ui-opentui/testing";
import { App } from "@/tui/app/app";
import { FetchChapter, FetchTranslations, RememberFavorites, RememberSession } from "@/tui/app/fetch-chapter";
import { Verbum } from "@/core/verbum";
import type { Session } from "@/core/protocol";
import { PREFERENCES_FILE, jsonPreferencesStoreLayer, memoryPreferencesStoreLayer } from "@/api/json-preferences-store";
import { BunServices } from "@effect/platform-bun";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeTranslationId } from "@/domain/translations";
import { stubRepositoryLayer, verbumOver, noCacheLayer } from "@/testing/stub-layers";
import { SPINNER_FRAMES } from "@/cli/loading";

const chapterText = (chapter: number) => `Chapter ${chapter} first verse text`;

// A repository whose chapters say which chapter they are; `hold` keeps one
// chapter waiting until the returned gate opens.
const repoWith = (hold?: { chapter: number; gate: Deferred.Deferred<void> }) =>
  stubRepositoryLayer((translationId, book, chapter) => {
    const answer = Effect.succeed({
      translationId,
      book,
      chapter,
      verses: [1, 2, 3].map((n) => ({ number: n, text: n === 1 ? chapterText(chapter) : `verse ${n}` })),
    });
    return hold !== undefined && hold.chapter === chapter
      ? Deferred.await(hold.gate).pipe(Effect.andThen(answer))
      : answer;
  });

const commands = Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer);

const frameWith = (app: { render: Effect.Effect<string> }, text: string) =>
  Effect.gen(function* () {
    for (let i = 0; i < 50; i++) {
      const frame = yield* app.render;
      if (frame.includes(text)) return frame;
      yield* Effect.sleep("20 millis");
    }
    const last = yield* app.render;
    throw new Error(`timed out waiting for "${text}" in the frame:\n${last}`);
  });

const kjvJohn3v2: Session = {
  ref: { book: "JHN" as import("@/domain/book-id").BookId, chapter: 3, verses: { start: 2, end: 2 } },
  translationId: "KJV",
  translationName: "King James Version",
};

describe("TUI session (Ivan, option B)", () => {
  it("with a saved session the app skips the welcome screen and reopens there", async () => {
    const frame = await Effect.runPromise(
      Effect.gen(function* () {
        const app = yield* OpenTuiTest.mount(App, { columns: 100, rows: 30, resume: kjvJohn3v2, theme: "fresco", colors: "truecolor", glyphs: "rich" }, { width: 100, height: 30 });
        return yield* frameWith(app, chapterText(3));
      }).pipe(
        Effect.scoped,
        Effect.provide(commands.pipe(Layer.provide(verbumOver(repoWith(), noCacheLayer, memoryPreferencesStoreLayer(kjvJohn3v2))))),
      ),
    );
    expect(frame).not.toContain("any key to start");
    expect(frame).toContain("IOANNES · III");
    expect(frame).toContain("King James Version");
    expect(frame).toMatch(/☞\s+2  verse 2/); // the cursor is on the saved verse
  });

  it("reading a chapter and moving the cursor saves the session", async () => {
    const saved = await Effect.runPromise(
      Effect.gen(function* () {
        const app = yield* OpenTuiTest.mount(App, { columns: 100, rows: 30, resume: null, theme: "fresco", colors: "truecolor", glyphs: "rich" }, { width: 100, height: 30 });
        yield* app.pressKey("x");
        yield* app.settle;
        yield* app.typeText("john 3");
        yield* app.pressEnter;
        yield* frameWith(app, chapterText(3));
        yield* app.pressArrow("down");
        yield* app.settle;
        yield* Effect.sleep("50 millis");
        const verbum = yield* Verbum;
        return yield* verbum.lastSession;
      }).pipe(
        Effect.scoped,
        Effect.provide(commands.pipe(Layer.provideMerge(verbumOver(repoWith())))),
      ),
    );
    expect(saved).toEqual({
      ref: { book: "JHN" as import("@/domain/book-id").BookId, chapter: 3, verses: { start: 2, end: 2 } },
      translationId: "BSB",
      translationName: "Berean Standard Bible",
    });
  });
});

// Existing behavior kept by the preferences hardening (review of PR #31): a
// real preferences.json reopens the last translation and position, and the
// picker lists the saved favorites first.
// The rows of an overlay's list: the frame rows between its two inner rules.
const overlayListRows = (frame: string) => {
  const framed = frame.split("\n").filter((l) => l.includes("║"));
  const rules = framed.flatMap((l, i) => (l.includes("║  ──") ? [i] : []));
  return framed.slice((rules[0] ?? -1) + 1, rules[1] ?? framed.length);
};

describe("TUI over a real preferences.json", () => {
  it("reopens the last translation and position, and lists the favorites first", async () => {
    const dir = mkdtempSync(join(tmpdir(), "verbum-tui-prefs-"));
    try {
      writeFileSync(
        join(dir, PREFERENCES_FILE),
        JSON.stringify({ version: 1, session: kjvJohn3v2, favorites: ["WEB"] }),
      );
      const translation = (id: string, name: string) => ({
        id: makeTranslationId(id),
        name,
        language: "eng",
        languageEnglishName: "English",
        textDirection: "ltr" as const,
      });
      const repository = stubRepositoryLayer(
        (translationId, book, chapter) =>
          Effect.succeed({
            translationId,
            book,
            chapter,
            verses: [1, 2, 3].map((n) => ({ number: n, text: n === 1 ? chapterText(chapter) : `verse ${n}` })),
          }),
        () => Effect.succeed([translation("BSB", "Berean Standard Bible"), translation("KJV", "King James Version"), translation("WEB", "World English Bible")]),
      );
      const preferences = jsonPreferencesStoreLayer(dir).pipe(Layer.provide(BunServices.layer));
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const resume = (yield* (yield* Verbum).lastSession) ?? null;
          const app = yield* OpenTuiTest.mount(App, { columns: 100, rows: 30, resume, theme: "fresco", colors: "truecolor", glyphs: "rich" }, { width: 100, height: 30 });
          const reopened = yield* frameWith(app, chapterText(3));
          yield* app.pressKey("t");
          const picker = yield* frameWith(app, "World English Bible");
          return { reopened, picker };
        }).pipe(
          Effect.scoped,
          Effect.provide(commands.pipe(Layer.provideMerge(verbumOver(repository, noCacheLayer, preferences)))),
        ),
      );
      expect(result.reopened).toContain("IOANNES · III");
      expect(result.reopened).toContain("King James Version");
      expect(result.reopened).toMatch(/☞\s+2  verse 2/);
      const firstRow = overlayListRows(result.picker)[0];
      expect(firstRow).toContain("★ WEB");
      expect(firstRow).toContain("World English Bible");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("TUI loading (Ivan: keep the chapter visible and dimmed, no spinner jump)", () => {
  it("while the next chapter loads, the current page stays on screen and no spinner shows", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        return yield* Effect.gen(function* () {
          const app = yield* OpenTuiTest.mount(App, { columns: 100, rows: 30, resume: null, theme: "fresco", colors: "truecolor", glyphs: "rich" }, { width: 100, height: 30 });
          yield* app.pressKey("x");
          yield* app.settle;
          yield* app.typeText("john 3");
          yield* app.pressEnter;
          yield* frameWith(app, chapterText(3));
          yield* app.pressKey("n"); // chapter 4 waits at the gate
          yield* Effect.sleep("60 millis");
          const whileLoading = yield* app.render;
          yield* Deferred.succeed(gate, undefined);
          const after = yield* frameWith(app, chapterText(4));
          return { whileLoading, after };
        }).pipe(
          Effect.scoped,
          Effect.provide(commands.pipe(Layer.provide(verbumOver(repoWith({ chapter: 4, gate }))))),
        );
      }),
    );
    expect(result.whileLoading).toContain(chapterText(3));
    expect(result.whileLoading).toContain("IOANNES · IV"); // the frieze already names the target
    for (const frame of SPINNER_FRAMES) expect(result.whileLoading).not.toContain(frame);
    expect(result.after).toContain(chapterText(4));
    expect(result.after).not.toContain(chapterText(3));
  });
});
