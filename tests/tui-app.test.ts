// Why: the TUI app end to end on OpenTUI's test renderer (real frames, no
// terminal): welcome → palette → typed reference → chapter loaded, with the
// real adapter over a stub fetch.

import { describe, it, expect } from "bun:test";
import { Deferred, Effect, Layer, Logger, Ref, References } from "effect";
import { PreferencesError } from "@/domain/errors";
import { OpenTuiTest } from "@effect/ui-opentui/testing";
import { App } from "@/tui/app/app";
import { FetchChapter, FetchTranslations, RememberFavorites, RememberRedLetter, RememberSession, RememberTheme } from "@/tui/app/fetch-chapter";
import { HelloAoBibleRepositoryLayer } from "@/api/hello-ao-bible-repository";
import { jsonResponse, noCacheLayer, stubFetch, verbumOver } from "@/testing/stub-layers";
import { memoryPreferencesStoreLayer } from "@/api/json-preferences-store";
import { PreferencesStore, type PreferencesStoreShape } from "@/application/ports/preferences-store";
import { VerbumLayer } from "@/core/verbum";
import fixtureJson from "@/api/__fixtures__/john-3-bsb.json" with { type: "json" };
import translationsJson from "@/api/__fixtures__/available-translations.json" with { type: "json" };

// John 3 exists in every translation (same fixture text); other chapters 404.
const fetch = stubFetch((url) =>
  url.endsWith("/available_translations.json")
    ? jsonResponse(translationsJson)
    : url.endsWith("/JHN/3.json")
      ? jsonResponse(fixtureJson)
      : jsonResponse({}, 404),
);
const appLayer = Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer, RememberRedLetter.layer, RememberTheme.layer).pipe(
  Layer.provide(verbumOver(HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer)))),
);

const runApp = <A>(script: (app: Effect.Success<ReturnType<typeof mountApp>>) => Effect.Effect<A>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const app = yield* mountApp();
      return yield* script(app);
    }).pipe(Effect.scoped, Effect.provide(appLayer)),
  );

const mountApp = () => OpenTuiTest.mount(App, { columns: 100, rows: 30, resume: null, theme: "fresco", colors: "truecolor", glyphs: "rich", motion: false, redLetter: false, spread: true }, { width: 100, height: 30 });

// Waits until the frame contains `text` (the fetch runs on a fiber); fails
// with a clear message after ~2 s instead of returning a stale frame.
const frameWith = (app: Effect.Success<ReturnType<typeof mountApp>>, text: string) =>
  Effect.gen(function* () {
    for (let i = 0; i < 200; i++) {
      const frame = yield* app.render;
      if (frame.includes(text)) return frame;
      yield* Effect.sleep("20 millis");
    }
    const last = yield* app.render;
    throw new Error(`timed out waiting for "${text}" in the frame:\n${last}`);
  });

// The rows of an overlay's list: the frame rows between its two inner rules.
const overlayListRows = (frame: string) => {
  const framed = frame.split("\n").filter((l) => l.includes("║"));
  const rules = framed.flatMap((l, i) => (l.includes("║  ──") ? [i] : []));
  return framed.slice((rules[0] ?? -1) + 1, rules[1] ?? framed.length);
};

describe("TUI app (OpenTUI test renderer)", () => {
  it("shows the welcome screen first", async () => {
    const frame = await runApp((app) => app.render);
    expect(frame).toContain("I N · P R I N C I P I O · E R A T · V E R B V M");
    expect(frame).toContain("Ioannes I, 1");
    expect(frame).toContain("type a reference, then Enter");
  });

  it("/ opens the palette from the welcome screen", async () => {
    const frame = await runApp((app) =>
      Effect.gen(function* () {
        yield* app.pressKey("/");
        return yield* frameWith(app, "INDEX");
      }),
    );
    expect(frame).toContain("type a reference, then Enter");
  });

  it("typing 'john 3' + Enter loads the chapter", async () => {
    const frame = await runApp((app) =>
      Effect.gen(function* () {
        yield* app.typeText("john 3");
        yield* app.settle;
        yield* app.pressEnter;
        return yield* frameWith(app, "Nicodemus");
      }),
    );
    expect(frame).toContain("Nicodemus");
    expect(frame).toContain("IOANNES · III");
    expect(frame).toContain("E V A N G E L I V M");
    expect(frame).toContain("JHN·03·001");
  });

  // The stub API has no John 4. The chapter on screen stays, and the HUD says
  // why (before: the page was replaced by an error titled "John 4").
  it("n to a chapter the translation does not have keeps the chapter and shows a notice", async () => {
    const frame = await runApp((app) =>
      Effect.gen(function* () {
        yield* app.typeText("john 3");
        yield* app.pressEnter;
        yield* frameWith(app, "Nicodemus");
        yield* app.pressKey("n");
        return yield* frameWith(app, "is not in");
      }),
    );
    expect(frame).toContain("⚠ John 4 is not in Berean Standard Bible");
    expect(frame).toContain("IOANNES · III");
    expect(frame).toContain("JHN·03·001");
    expect(frame).toContain("Nicodemus");
    expect(frame).not.toContain("IOANNES · IV");
  });

  it("follows the terminal width: the page is at most 76 columns and shrinks on resize", async () => {
    const widths = await runApp((app) =>
      Effect.gen(function* () {
        yield* app.pressKey("/");
        const wide = yield* frameWith(app, "INDEX");
        yield* app.resize(60, 30);
        yield* app.settle;
        const narrow = yield* app.render;
        const topRule = (frame: string) => frame.split("\n").find((l) => l.includes("═")) ?? "";
        return { wide: topRule(wide).trim().length, narrow: topRule(narrow).trim().length };
      }),
    );
    expect(widths.wide).toBe(76); // min(76, 100)
    expect(widths.narrow).toBe(60); // min(76, 60)
  });

  it("t opens the translation picker; filtering and Enter reload the chapter in that translation", async () => {
    const result = await runApp((app) =>
      Effect.gen(function* () {
        yield* app.typeText("john 3");
        yield* app.pressEnter;
        yield* frameWith(app, "Nicodemus");
        yield* app.pressKey("t");
        const list = yield* frameWith(app, "World English Bible");
        yield* app.typeText("world");
        yield* app.settle;
        const filtered = yield* app.render;
        yield* app.pressEnter;
        // The picker is closed and the frieze names the new translation.
        const reloaded = yield* frameWith(app, "JHN·03·001 │ ENGWEBP");
        return { list, filtered, reloaded, requested: [...fetch.requested] };
      }),
    );
    expect(result.list).toContain("Berean Standard Bible");
    expect(result.list).toContain("English");
    expect(result.filtered).toContain("World English Bible");
    // The frieze still names the translation being read; the list does not.
    expect(result.filtered).not.toContain("Berean Standard Bible (current)");
    expect(result.reloaded).toContain("World English Bible");
    expect(result.reloaded).toContain("Nicodemus");
    expect(result.requested).toContain("https://bible.helloao.org/api/ENGWEBP/JHN/3.json");
  });

  it("favorites come first with a star; Tab toggles one and saves the list", async () => {
    const preferences = memoryPreferencesStoreLayer(undefined, ["ENGWEBP"]);
    const repository = HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer));
    const layer = Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer, RememberRedLetter.layer, RememberTheme.layer).pipe(
      Layer.provideMerge(VerbumLayer),
      Layer.provide(Layer.mergeAll(repository, noCacheLayer)),
      Layer.provideMerge(preferences),
    );
    const savedAfter = (store: PreferencesStoreShape, want: number) =>
      Effect.gen(function* () {
        for (let i = 0; i < 50; i++) {
          const saved = yield* store.loadFavorites;
          if (saved.length === want) return saved;
          yield* Effect.sleep("20 millis");
        }
        return yield* store.loadFavorites;
      });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* PreferencesStore;
        const app = yield* mountApp();
        yield* app.typeText("john 3");
        yield* app.pressEnter;
        yield* frameWith(app, "Nicodemus");
        yield* app.pressKey("t");
        const opened = yield* frameWith(app, "★ ENGWEBP");
        yield* app.pressKey("\t");
        yield* app.settle;
        const unstarred = yield* app.render;
        const afterRemove = yield* savedAfter(store, 0);
        yield* app.pressKey("\t");
        const restarred = yield* frameWith(app, "★ ENGWEBP");
        const afterAdd = yield* savedAfter(store, 1);
        return { opened, unstarred, restarred, afterRemove, afterAdd };
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
    // The first picker row is the saved favorite, with its star.
    const firstRow = overlayListRows(result.opened)[0];
    expect(firstRow).toContain("★ ENGWEBP");
    expect(firstRow).toContain("World English Bible");
    expect(result.opened).toContain("⇥ favorite");
    expect(result.unstarred).not.toContain("★ ENGWEBP");
    expect(result.afterRemove).toEqual([]);
    expect(result.afterAdd).toEqual(["ENGWEBP"]);
  });

  it("r saves the red letter option: on, then off", async () => {
    const preferences = memoryPreferencesStoreLayer();
    const repository = HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer));
    const layer = Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer, RememberRedLetter.layer, RememberTheme.layer).pipe(
      Layer.provideMerge(VerbumLayer),
      Layer.provide(Layer.mergeAll(repository, noCacheLayer)),
      Layer.provideMerge(preferences),
    );
    const savedAs = (store: PreferencesStoreShape, want: boolean) =>
      Effect.gen(function* () {
        for (let i = 0; i < 50; i++) {
          if ((yield* store.loadRedLetter) === want) return want;
          yield* Effect.sleep("20 millis");
        }
        return yield* store.loadRedLetter;
      });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* PreferencesStore;
        const app = yield* mountApp();
        yield* app.typeText("john 3");
        yield* app.pressEnter;
        yield* frameWith(app, "Nicodemus");
        const before = yield* store.loadRedLetter;
        yield* app.pressKey("r");
        const on = yield* savedAs(store, true);
        yield* app.pressKey("r");
        const off = yield* savedAs(store, false);
        return { before, on, off };
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
    expect(result).toEqual({ before: false, on: true, off: false });
  });

  // Rule 3 (review of PR #31, R3-003): saves land in the order they were
  // made. Two quick Tabs: the first save (add) is slow, the second (remove)
  // is fast; the file must end with the newer state, which the screen shows.
  it("rapid toggles: a slower earlier save never lands after a newer one", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const calls = yield* Ref.make(0);
        // The memory store, with its first favorite save held at the gate.
        const preferences = Layer.effect(
          PreferencesStore,
          Effect.gen(function* () {
            const inner = yield* PreferencesStore;
            return {
              ...inner,
              setFavorite: (id: string, favorite: boolean) =>
                Ref.getAndUpdate(calls, (n) => n + 1).pipe(
                  Effect.flatMap((n) => (n === 0 ? Deferred.await(gate) : Effect.void)),
                  Effect.andThen(inner.setFavorite(id, favorite)),
                ),
            } satisfies PreferencesStoreShape;
          }),
        ).pipe(Layer.provide(memoryPreferencesStoreLayer()));
        const repository = HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer));
        const layer = Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer, RememberRedLetter.layer, RememberTheme.layer).pipe(
          Layer.provideMerge(VerbumLayer),
          Layer.provide(Layer.mergeAll(repository, noCacheLayer)),
          Layer.provideMerge(preferences),
        );
        return yield* Effect.gen(function* () {
          const store = yield* PreferencesStore;
          const app = yield* mountApp();
          yield* app.typeText("john 3");
          yield* app.pressEnter;
          yield* frameWith(app, "Nicodemus");
          yield* app.pressKey("t");
          yield* frameWith(app, "World English Bible");
          yield* app.pressKey("\t"); // add the highlighted translation: held at the gate
          yield* app.settle;
          yield* app.pressKey("\t"); // remove it again: fast
          yield* app.settle;
          yield* Effect.sleep("50 millis");
          yield* Deferred.succeed(gate, undefined);
          for (let i = 0; i < 50 && (yield* Ref.get(calls)) < 2; i++) yield* Effect.sleep("20 millis");
          yield* Effect.sleep("50 millis");
          return { frame: yield* app.render, saved: yield* store.loadFavorites };
        }).pipe(Effect.scoped, Effect.provide(layer));
      }),
    );
    // The first row was toggled twice: it is the translation being read.
    const toggled = overlayListRows(result.frame)[0];
    expect(toggled).toContain("(current)");
    expect(toggled).not.toContain("★"); // the screen: not a favorite
    expect(result.saved).toEqual([]); // the store agrees
  });

  // R4-002 (review of PR #32): a save that fails is not shown on screen, but
  // it leaves a debug trace with the PreferencesError.
  it("a failed favorite save leaves a debug log entry", async () => {
    const entries: Array<{ level: string; text: string }> = [];
    // Settles when the trace arrives: the test waits on it, not on a clock.
    let traced: () => void = () => {};
    const tracedOnce = new Promise<void>((resolve) => (traced = resolve));
    const capture = Logger.layer([
      Logger.make(({ logLevel, message }) => {
        entries.push({ level: logLevel, text: JSON.stringify(message) });
        if (JSON.stringify(message).includes("favorite")) traced();
      }),
    ]);
    const failing = Layer.effect(
      PreferencesStore,
      Effect.gen(function* () {
        const inner = yield* PreferencesStore;
        return {
          ...inner,
          setFavorite: () => Effect.fail(PreferencesError.make({ message: "cannot read preferences.json" })),
        } satisfies PreferencesStoreShape;
      }),
    ).pipe(Layer.provide(memoryPreferencesStoreLayer()));
    const repository = HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer));
    const layer = Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer, RememberRedLetter.layer, RememberTheme.layer).pipe(
      Layer.provideMerge(VerbumLayer),
      Layer.provide(Layer.mergeAll(repository, noCacheLayer)),
      Layer.provideMerge(failing),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        const app = yield* mountApp();
        yield* app.typeText("john 3");
        yield* app.pressEnter;
        yield* frameWith(app, "Nicodemus");
        yield* app.pressKey("t");
        yield* frameWith(app, "World English Bible");
        yield* app.pressKey("\t");
        yield* Effect.promise(() => tracedOnce).pipe(Effect.timeout("10 seconds"));
      }).pipe(
        Effect.scoped,
        Effect.provide(layer),
        Effect.provide(capture),
        Effect.provideService(References.MinimumLogLevel, "Debug"),
      ),
    );
    const trace = entries.find((e) => e.text.includes("favorite"));
    expect(trace?.level).toBe("Debug");
    expect(trace?.text).toContain("PreferencesError");
    expect(trace?.text).toContain("cannot read preferences.json");
  });
});
