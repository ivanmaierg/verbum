// Why: Ivan's answers (2026-12-06), end to end on OpenTUI's test renderer:
//   - reopen where the reader left off (last translation + position);
//   - keep the current chapter visible and dimmed while the next one loads.
// No test here waits a fixed time: a test waits for the frame or the saved
// value it needs, and the load tests move a test clock themselves. A busy
// machine makes them slower, not wrong.

import { describe, it, expect } from "bun:test";
import { Deferred, Duration, Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { OpenTuiTest } from "@effect/ui-opentui/testing";
import { App } from "@/tui/app/app";
import { FetchChapter, FetchTranslations, RememberFavorites, RememberRedLetter, RememberSession, RememberTheme } from "@/tui/app/fetch-chapter";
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
import { LOAD_TICK_MS } from "@/tui/chrome/loading";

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

const commands = Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer, RememberRedLetter.layer, RememberTheme.layer);

// A pause in real time, outside Effect's clock: the load tests replace that
// clock with a test clock, which moves only when a test moves it.
const pause = Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

const frameWith = (app: { render: Effect.Effect<string> }, text: string) =>
  Effect.gen(function* () {
    for (let i = 0; i < 200; i++) {
      const frame = yield* app.render;
      if (frame.includes(text)) return frame;
      yield* pause;
    }
    const last = yield* app.render;
    throw new Error(`timed out waiting for "${text}" in the frame:\n${last}`);
  });

// advanceUntil — moves the test clock one load frame (LOAD_TICK_MS) at a time
// until the frame shows `text`. The app's load clock (chrome/loading.ts) then
// counts only the time the test gives it.
const advanceUntil = (app: { render: Effect.Effect<string> }, text: string) =>
  Effect.gen(function* () {
    for (let i = 0; i < 40; i++) {
      const frame = yield* app.render;
      if (frame.includes(text)) return frame;
      yield* TestClock.adjust(Duration.millis(LOAD_TICK_MS));
    }
    const last = yield* app.render;
    throw new Error(`the clock moved 40 frames and the frame has no "${text}":\n${last}`);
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
        const app = yield* OpenTuiTest.mount(App, { columns: 100, rows: 30, resume: kjvJohn3v2, theme: "fresco", colors: "truecolor", glyphs: "rich", motion: false, redLetter: false, spread: true }, { width: 100, height: 30 });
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
        const app = yield* OpenTuiTest.mount(App, { columns: 100, rows: 30, resume: null, theme: "fresco", colors: "truecolor", glyphs: "rich", motion: false, redLetter: false, spread: true }, { width: 100, height: 30 });
        yield* app.typeText("john 3");
        yield* app.pressEnter;
        yield* frameWith(app, chapterText(3));
        yield* app.pressArrow("down");
        // The save runs after the key: wait until the store has verse 2.
        const verbum = yield* Verbum;
        for (let i = 0; i < 200; i++) {
          const session = yield* verbum.lastSession;
          if (session?.ref.verses.start === 2) return session;
          yield* pause;
        }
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
          const app = yield* OpenTuiTest.mount(App, { columns: 100, rows: 30, resume, theme: "fresco", colors: "truecolor", glyphs: "rich", motion: false, redLetter: false, spread: true }, { width: 100, height: 30 });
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

describe("TUI loading (keep the chapter visible; show the load only after about 150 ms)", () => {
  // The app runs on a test clock: the load lasts exactly the time the test
  // gives it. The clock warns only after a minute without a move (the
  // prefetch of a held chapter sleeps on it too).
  const loadChapter4 = (motion: boolean) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        return yield* Effect.gen(function* () {
          const app = yield* OpenTuiTest.mount(App, { columns: 100, rows: 30, resume: null, theme: "fresco", colors: "truecolor", glyphs: "rich", motion, redLetter: false, spread: true }, { width: 100, height: 30 });
          yield* app.typeText("john 3");
          yield* app.pressEnter;
          const before = yield* frameWith(app, chapterText(3));
          yield* app.pressKey("n"); // chapter 4 waits at the gate
          // The clock has not moved: the load has lasted less than 150 ms.
          const early = yield* app.render;
          const visible = yield* advanceUntil(app, "loading chapter 4");
          const dimSpans = app.setup.captureSpans().lines.flatMap((line) => line.spans);
          yield* Deferred.succeed(gate, undefined);
          // The clock stands still: the chapter must be drawn without it.
          const landed = yield* frameWith(app, chapterText(4));
          // The joined manicules leave as the clock moves on.
          const settled = yield* advanceUntil(app, "E V A N G E L I V M");
          return { before, early, visible, dimSpans, landed, settled };
        }).pipe(
          Effect.scoped,
          Effect.provide(commands.pipe(Layer.provide(verbumOver(repoWith({ chapter: 4, gate }))))),
          Effect.provide(TestClock.layer({ warningDelay: "1 minute" })),
        );
      }),
    );

  it("a load shorter than about 150 ms changes nothing on screen", async () => {
    const result = await loadChapter4(true);
    // Right after `n`, with no time gone: the same screen as before the key.
    expect(result.early).toBe(result.before);
  });

  it("a longer load dims the chapter, moves the manicules in the frieze and names the chapter that is coming", async () => {
    const result = await loadChapter4(true);
    expect(result.visible).toContain(chapterText(3)); // the chapter stays on screen
    expect(result.visible).toContain("IOANNES · III"); // and so does its title
    expect(result.visible).toMatch(/─+☞ *☜─+/); // the manicules approach
    expect(result.visible).toContain("JHN·04·001");
    expect(result.visible).toContain("○ net");
    for (const frame of SPINNER_FRAMES) expect(result.visible).not.toContain(frame);
    // The verse text is dim while the load shows.
    const verse = result.dimSpans.find((s) => s.text.includes(chapterText(3)));
    expect(verse?.fg.toInts().slice(0, 3)).toEqual([0x97, 0x8c, 0x7a]);
  });

  it("the chapter is drawn the moment it lands; the joined manicules stay a moment, then the genre returns", async () => {
    const result = await loadChapter4(true);
    expect(result.landed).toContain(chapterText(4));
    expect(result.landed).not.toContain(chapterText(3));
    expect(result.landed).toContain("IOANNES · IV");
    expect(result.landed).toContain("────────────☞☜────────────");
    expect(result.landed).toContain("arrived");
    expect(result.settled).toContain("E V A N G E L I V M");
    expect(result.settled).not.toContain("☞☜");
    expect(result.settled).not.toContain("arrived");
  });

  // Seen after PR #53: a chapter opened from the palette loaded on a blank
  // page. It follows the rule of n and p.
  // `open` types in the palette; `arrival` is the text the landed chapter shows.
  type Keys = { readonly typeText: (text: string) => Effect.Effect<void>; readonly pressEnter: Effect.Effect<void>; readonly render: Effect.Effect<string> };
  const loadFromPalette = (open: (app: Keys) => Effect.Effect<void>, arrival: string) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        return yield* Effect.gen(function* () {
          const app = yield* OpenTuiTest.mount(App, { columns: 100, rows: 30, resume: null, theme: "fresco", colors: "truecolor", glyphs: "rich", motion: true, redLetter: false, spread: true }, { width: 100, height: 30 });
          yield* app.typeText("john 3");
          yield* app.pressEnter;
          const before = yield* frameWith(app, chapterText(3));
          yield* app.pressKey("/");
          yield* frameWith(app, "INDEX");
          yield* open(app); // chapter 4 waits at the gate
          const early = yield* app.render;
          const visible = yield* advanceUntil(app, "loading chapter 4");
          const dimSpans = app.setup.captureSpans().lines.flatMap((line) => line.spans);
          yield* Deferred.succeed(gate, undefined);
          const landed = yield* frameWith(app, arrival);
          return { before, early, visible, dimSpans, landed };
        }).pipe(
          Effect.scoped,
          Effect.provide(commands.pipe(Layer.provide(verbumOver(repoWith({ chapter: 4, gate }))))),
          Effect.provide(TestClock.layer({ warningDelay: "1 minute" })),
        );
      }),
    );

  const keepsTheChapter = (result: Awaited<ReturnType<typeof loadFromPalette>>) => {
    // The palette closes; the chapter stays as it was until 150 ms pass.
    expect(result.early).toBe(result.before);
    // Then it is dimmed, and the frieze and the HUD show the load.
    expect(result.visible).toContain(chapterText(3));
    expect(result.visible).toContain("IOANNES · III");
    expect(result.visible).toMatch(/─+☞ *☜─+/);
    expect(result.visible).toContain("○ net");
    const verse = result.dimSpans.find((s) => s.text.includes(chapterText(3)));
    expect(verse?.fg.toInts().slice(0, 3)).toEqual([0x97, 0x8c, 0x7a]);
    expect(result.landed).toContain("IOANNES · IV");
  };

  it("a reference opened from the palette keeps the chapter on screen while it loads", async () => {
    keepsTheChapter(
      await loadFromPalette((app) =>
        Effect.gen(function* () {
          yield* app.typeText("john 4");
          yield* app.pressEnter;
        }),
        chapterText(4),
      ),
    );
  });

  it("a chapter opened from the palette's grid keeps the chapter on screen while it loads", async () => {
    keepsTheChapter(
      await loadFromPalette((app) =>
        Effect.gen(function* () {
          yield* app.typeText("john");
          yield* app.pressEnter; // the chapter grid of John
          yield* frameWith(app, "Pick a chapter");
          yield* app.typeText("4");
          yield* app.pressEnter;
        }),
        "Pick a verse — John 4", // the verse grid opens over chapter 4
      ),
    );
  });

  it("without motion the manicules stand still and nothing shows after the chapter lands", async () => {
    const result = await loadChapter4(false);
    expect(result.visible).toMatch(/─+☞ +☜─+/);
    expect(result.visible).toContain("○ net ···");
    expect(result.landed).not.toContain("☞☜");
    expect(result.landed).toContain("E V A N G E L I V M");
  });
});
