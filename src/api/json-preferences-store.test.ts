import { describe, it, expect, afterAll } from "bun:test";
import { Effect } from "effect";
import { BunServices } from "@effect/platform-bun";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PREFERENCES_FILE, makeJsonPreferencesStore } from "@/api/json-preferences-store";
import type { Session } from "@/application/ports/preferences-store";

const runsAsRoot = process.getuid?.() === 0;

const root = mkdtempSync(join(tmpdir(), "verbum-prefs-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const session: Session = {
  ref: { book: "JHN" as import("@/domain/book-id").BookId, chapter: 3, verses: { start: 16, end: 16 } },
  translationId: "KJV",
  translationName: "King James Version",
};

type Store = Effect.Success<ReturnType<typeof makeJsonPreferencesStore>>;

// Adds each id in order (setFavorite).
const addFavorites = (store: Store, ids: ReadonlyArray<string>) =>
  Effect.forEach(ids, (id) => store.setFavorite(id, true), { discard: true });

const withStore = <A>(dir: string, f: (store: Effect.Success<ReturnType<typeof makeJsonPreferencesStore>>) => Effect.Effect<A, unknown>) =>
  Effect.runPromise(makeJsonPreferencesStore(dir).pipe(Effect.flatMap(f), Effect.provide(BunServices.layer)));

describe("JSON preferences store (ADR 0008)", () => {
  it("saves the session to preferences.json (creating the directory) and loads it back", async () => {
    const dir = join(root, "nested", "verbum");
    const loaded = await withStore(dir, (store) => Effect.andThen(store.saveSession(session), store.loadSession));
    expect(loaded).toEqual(session);
    expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual({ version: 1, session });
  });

  it("no file → no session", async () => {
    expect(await withStore(join(root, "empty"), (store) => store.loadSession)).toBeUndefined();
  });

  it("a corrupt or foreign file → no session (and saving replaces it)", async () => {
    const dir = join(root, "corrupt");
    await withStore(dir, (store) => store.saveSession(session));
    writeFileSync(join(dir, PREFERENCES_FILE), "{not json");
    expect(await withStore(dir, (store) => store.loadSession)).toBeUndefined();
    writeFileSync(join(dir, PREFERENCES_FILE), JSON.stringify({ version: 99, other: true }));
    expect(await withStore(dir, (store) => store.loadSession)).toBeUndefined();
    await withStore(dir, (store) => store.saveSession(session));
    expect(await withStore(dir, (store) => store.loadSession)).toEqual(session);
  });

  it("saves favorite translations next to the session; each save keeps the other", async () => {
    const dir = join(root, "favorites");
    await withStore(dir, (store) => store.saveSession(session));
    await withStore(dir, (store) => addFavorites(store, ["KJV", "BSB"]));
    await withStore(dir, (store) => store.saveSession({ ...session, translationId: "BSB" }));
    const [loadedSession, favorites] = await withStore(dir, (store) =>
      Effect.all([store.loadSession, store.loadFavorites]),
    );
    expect(loadedSession).toEqual({ ...session, translationId: "BSB" });
    expect(favorites).toEqual(["KJV", "BSB"]);
    expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual({
      version: 1,
      session: { ...session, translationId: "BSB" },
      favorites: ["KJV", "BSB"],
    });
  });

  it("a file from before favorites (session only) loads with no favorites", async () => {
    const dir = join(root, "old-format");
    await withStore(dir, (store) => store.saveSession(session));
    writeFileSync(join(dir, PREFERENCES_FILE), JSON.stringify({ version: 1, session }));
    const [loadedSession, favorites] = await withStore(dir, (store) =>
      Effect.all([store.loadSession, store.loadFavorites]),
    );
    expect(loadedSession).toEqual(session);
    expect(favorites).toEqual([]);
  });

  it("favorites without a session: no session, the favorites load", async () => {
    const dir = join(root, "favorites-only");
    await withStore(dir, (store) => addFavorites(store, ["WEB"]));
    expect(await withStore(dir, (store) => store.loadSession)).toBeUndefined();
    expect(await withStore(dir, (store) => store.loadFavorites)).toEqual(["WEB"]);
  });

  it("saves that run at the same time lose nothing", async () => {
    const dir = join(root, "concurrent");
    await withStore(dir, (store) =>
      Effect.all([store.saveSession(session), addFavorites(store, ["KJV"])], { concurrency: "unbounded" }),
    );
    expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual({
      version: 1,
      session,
      favorites: ["KJV"],
    });
  });

  it("a corrupt file → no favorites", async () => {
    const dir = join(root, "corrupt-favorites");
    await withStore(dir, (store) => addFavorites(store, ["KJV"]));
    writeFileSync(join(dir, PREFERENCES_FILE), JSON.stringify({ version: 1, favorites: "KJV" }));
    expect(await withStore(dir, (store) => store.loadFavorites)).toEqual([]);
  });

  // Rule 1 (review of PR #31, R3-001 and R4-002): each key decodes on its
  // own, so one bad key never discards the other.
  it("a bad favorites value keeps the session; a session save keeps the favorites value as it is", async () => {
    const dir = join(root, "bad-favorites-key");
    await withStore(dir, (store) => store.saveSession(session));
    writeFileSync(join(dir, PREFERENCES_FILE), JSON.stringify({ version: 1, session, favorites: "KJV" }));
    expect(await withStore(dir, (store) => store.loadSession)).toEqual(session);
    expect(await withStore(dir, (store) => store.loadFavorites)).toEqual([]);
    await withStore(dir, (store) => store.saveSession({ ...session, translationId: "BSB" }));
    expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual({
      version: 1,
      session: { ...session, translationId: "BSB" },
      favorites: "KJV",
    });
  });

  it("a bad session keeps the favorites; a favorites save keeps the session value as it is", async () => {
    const dir = join(root, "bad-session-key");
    const badSession = { ref: { book: "JHN" }, translationId: 7 };
    await withStore(dir, (store) => addFavorites(store, ["KJV"]));
    writeFileSync(join(dir, PREFERENCES_FILE), JSON.stringify({ version: 1, session: badSession, favorites: ["KJV"] }));
    expect(await withStore(dir, (store) => store.loadSession)).toBeUndefined();
    expect(await withStore(dir, (store) => store.loadFavorites)).toEqual(["KJV"]);
    await withStore(dir, (store) => addFavorites(store, ["KJV", "WEB"]));
    expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual({
      version: 1,
      session: badSession,
      favorites: ["KJV", "WEB"],
    });
  });

  // R3-004: a favorite id must be a non-empty string; other entries are dropped.
  it("favorites that are not translation ids are dropped, the rest load", async () => {
    const dir = join(root, "bad-favorite-ids");
    await withStore(dir, (store) => addFavorites(store, ["KJV"]));
    writeFileSync(join(dir, PREFERENCES_FILE), JSON.stringify({ version: 1, favorites: ["KJV", 7, "", null, "WEB"] }));
    expect(await withStore(dir, (store) => store.loadFavorites)).toEqual(["KJV", "WEB"]);
  });

  // Rule 2 (R3-002, R4-001): only a missing file reads as empty. A file that
  // exists but cannot be read is never overwritten; the save fails with
  // PreferencesError instead.
  // chmod 000 does not stop root from reading (R3-002): the test is skipped
  // under uid 0, as in some containerized CI.
  it.skipIf(runsAsRoot)("a file that cannot be read is not overwritten: the save fails with PreferencesError", async () => {
    const dir = join(root, "unreadable");
    await withStore(dir, (store) => Effect.andThen(store.saveSession(session), addFavorites(store, ["KJV"])));
    const file = join(dir, PREFERENCES_FILE);
    const before = readFileSync(file, "utf8");
    chmodSync(file, 0o000);
    try {
      const results = await withStore(dir, (store) =>
        Effect.all([Effect.flip(addFavorites(store, ["WEB"])), Effect.flip(store.saveSession({ ...session, translationId: "BSB" }))]),
      );
      for (const error of results) expect(error._tag).toBe("PreferencesError");
      // A load cannot fail the app: it reads as "nothing saved".
      expect(await withStore(dir, (store) => store.loadSession)).toBeUndefined();
    } finally {
      chmodSync(file, 0o644);
    }
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  // R1-001, R4-001, R3-001: the atomic save must not cut a symlinked
  // preferences.json (for example into a dotfiles repository). It writes
  // next to the link's target and renames over the target.
  it("a symlinked preferences.json stays a link; the save reaches its target", async () => {
    const dir = join(root, "symlinked");
    const dotfiles = join(root, "dotfiles");
    mkdirSync(dir, { recursive: true });
    mkdirSync(dotfiles, { recursive: true });
    const target = join(dotfiles, "verbum-preferences.json");
    writeFileSync(target, JSON.stringify({ version: 1, favorites: ["KJV"] }));
    const link = join(dir, PREFERENCES_FILE);
    symlinkSync(target, link);
    await withStore(dir, (store) => store.saveSession(session));
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ version: 1, favorites: ["KJV"], session });
    expect(readdirSync(dotfiles)).toEqual(["verbum-preferences.json"]);
    expect(readdirSync(dir)).toEqual([PREFERENCES_FILE]);
  });

  // Review of PR #32, second pass (R3-001): a link whose target does not
  // exist yet (a dotfiles checkout not populated) also stays a link.
  it("a dangling symlink stays a link; the save creates its target", async () => {
    const dir = join(root, "dangling");
    const dotfiles = join(root, "dotfiles-empty");
    mkdirSync(dir, { recursive: true });
    mkdirSync(dotfiles, { recursive: true });
    const target = join(dotfiles, "verbum-preferences.json");
    const link = join(dir, PREFERENCES_FILE);
    symlinkSync(target, link);
    await withStore(dir, (store) => store.saveSession(session));
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ version: 1, session });
    expect(readdirSync(dotfiles)).toEqual(["verbum-preferences.json"]);
  });

  it("a new preferences file is private: the file 0600, a folder it creates 0700", async () => {
    const dir = join(root, "private", "verbum");
    await withStore(dir, (store) => store.saveSession(session));
    expect(statSync(join(dir, PREFERENCES_FILE)).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  it("a save keeps the file's permission bits", async () => {
    const dir = join(root, "mode");
    await withStore(dir, (store) => store.saveSession(session));
    const file = join(dir, PREFERENCES_FILE);
    chmodSync(file, 0o600);
    await withStore(dir, (store) => addFavorites(store, ["KJV"]));
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  // Rule 4, second half (R4-001): the file is replaced in one step (a
  // temporary file, then a rename), so a crash mid-write leaves the old file.
  it("a save replaces the file by rename and leaves no temporary file", async () => {
    const dir = join(root, "atomic");
    await withStore(dir, (store) => store.saveSession(session));
    const file = join(dir, PREFERENCES_FILE);
    const inodeBefore = statSync(file).ino;
    await withStore(dir, (store) => addFavorites(store, ["KJV"]));
    expect(statSync(file).ino).not.toBe(inodeBefore);
    expect(readdirSync(dir)).toEqual([PREFERENCES_FILE]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, session, favorites: ["KJV"] });
  });

  // Rule 4 (R4-003): two verbum processes share the file. A favorite is
  // saved as a change (add or remove one id) applied to the file as it is
  // now, re-read inside the lock, so one process never erases what the other
  // saved after it started.
  it("two processes add and remove favorites and save sessions without erasing each other", async () => {
    const dir = join(root, "two-processes");
    const run = <A>(f: (a: Store, b: Store) => Effect.Effect<A, unknown>) =>
      Effect.runPromise(
        Effect.all([makeJsonPreferencesStore(dir), makeJsonPreferencesStore(dir)]).pipe(
          Effect.flatMap(([a, b]) => f(a, b)),
          Effect.provide(BunServices.layer),
        ),
      );
    await run((a, b) =>
      Effect.gen(function* () {
        yield* a.saveSession(session); // process A reads John 3
        yield* a.setFavorite("KJV", true); // A favorites KJV
        yield* b.setFavorite("WEB", true); // B, which started before, favorites WEB
        yield* a.setFavorite("BSB", true);
        yield* b.setFavorite("KJV", false); // B removes KJV; A's BSB stays
        yield* b.saveSession({ ...session, translationId: "WEB" });
      }),
    );
    expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual({
      version: 1,
      session: { ...session, translationId: "WEB" },
      favorites: ["WEB", "BSB"],
    });
  });

  it("adding a favorite twice keeps one entry; removing an absent one changes nothing", async () => {
    const dir = join(root, "idempotent");
    const favorites = await withStore(dir, (store) =>
      Effect.gen(function* () {
        yield* store.setFavorite("KJV", true);
        yield* store.setFavorite("KJV", true);
        yield* store.setFavorite("WEB", false);
        return yield* store.loadFavorites;
      }),
    );
    expect(favorites).toEqual(["KJV"]);
  });

  it("a directory that cannot be written fails the save with PreferencesError and creates nothing", async () => {
    const blocker = join(root, "blocker");
    writeFileSync(blocker, "a file where the directory should be");
    const dir = join(blocker, "verbum");
    const errors = await withStore(dir, (store) =>
      Effect.all([Effect.flip(store.saveSession(session)), Effect.flip(addFavorites(store, ["KJV"]))]),
    );
    for (const error of errors) expect(error._tag).toBe("PreferencesError");
    expect(existsSync(dir)).toBe(false);
  });

  // The red letter option (off by default): an optional key in the same
  // file. A file from before the option stays valid.
  describe("red letter option", () => {
    it("is off when there is no file, and when the file has no such key", async () => {
      const dir = join(root, "red-letter-default");
      expect(await withStore(dir, (store) => store.loadRedLetter)).toBe(false);
      await withStore(dir, (store) => store.saveSession(session));
      expect(await withStore(dir, (store) => store.loadRedLetter)).toBe(false);
      // The option is not written until it is set.
      expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual({ version: 1, session });
    });

    it("turning it on and off is saved as the redLetter key, next to the other keys", async () => {
      const dir = join(root, "red-letter-set");
      await withStore(dir, (store) => store.saveSession(session));
      await withStore(dir, (store) => addFavorites(store, ["KJV"]));
      await withStore(dir, (store) => store.setRedLetter(true));
      expect(await withStore(dir, (store) => store.loadRedLetter)).toBe(true);
      expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual({
        version: 1,
        session,
        favorites: ["KJV"],
        redLetter: true,
      });
      await withStore(dir, (store) => store.setRedLetter(false));
      expect(await withStore(dir, (store) => store.loadRedLetter)).toBe(false);
      expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8")).redLetter).toBe(false);
    });

    it("a session or favorite save keeps the option", async () => {
      const dir = join(root, "red-letter-kept");
      await withStore(dir, (store) => store.setRedLetter(true));
      await withStore(dir, (store) => store.saveSession(session));
      await withStore(dir, (store) => addFavorites(store, ["WEB"]));
      const [on, loadedSession, favorites] = await withStore(dir, (store) =>
        Effect.all([store.loadRedLetter, store.loadSession, store.loadFavorites]),
      );
      expect(on).toBe(true);
      expect(loadedSession).toEqual(session);
      expect(favorites).toEqual(["WEB"]);
    });

    it("a value that is not true reads as off, and the other keys still load", async () => {
      const dir = join(root, "red-letter-bad");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, PREFERENCES_FILE), JSON.stringify({ version: 1, session, favorites: ["KJV"], redLetter: "yes" }));
      expect(await withStore(dir, (store) => store.loadRedLetter)).toBe(false);
      expect(await withStore(dir, (store) => store.loadSession)).toEqual(session);
      expect(await withStore(dir, (store) => store.loadFavorites)).toEqual(["KJV"]);
    });

    it("a file that cannot be read fails the save and is left as it is", async () => {
      if (runsAsRoot) return; // root reads every file
      const dir = join(root, "red-letter-unreadable");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, PREFERENCES_FILE);
      writeFileSync(file, JSON.stringify({ version: 1, session }));
      chmodSync(file, 0o000);
      try {
        const error = await withStore(dir, (store) => Effect.flip(store.setRedLetter(true)));
        expect(error._tag).toBe("PreferencesError");
        expect(await withStore(dir, (store) => store.loadRedLetter)).toBe(false);
      } finally {
        chmodSync(file, 0o644);
      }
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, session });
    });
  });

  // The theme choice (ADR 0012): an optional key in the same file. A file
  // from before the choice stays valid and has no choice.
  describe("theme choice", () => {
    it("there is none when there is no file, and an old file without the key keeps loading", async () => {
      const dir = join(root, "theme-old-file");
      expect(await withStore(dir, (store) => store.loadTheme)).toBeUndefined();
      mkdirSync(dir, { recursive: true });
      const old = { version: 1, session, favorites: ["KJV"], redLetter: true };
      writeFileSync(join(dir, PREFERENCES_FILE), JSON.stringify(old));
      const [theme, loadedSession, favorites, redLetter] = await withStore(dir, (store) =>
        Effect.all([store.loadTheme, store.loadSession, store.loadFavorites, store.loadRedLetter]),
      );
      expect(theme).toBeUndefined();
      expect(loadedSession).toEqual(session);
      expect(favorites).toEqual(["KJV"]);
      expect(redLetter).toBe(true);
      // Reading does not write the key.
      expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual(old);
    });

    it("a choice is saved as the theme key, next to the other keys", async () => {
      const dir = join(root, "theme-set");
      await withStore(dir, (store) => store.saveSession(session));
      await withStore(dir, (store) => store.setRedLetter(true));
      await withStore(dir, (store) => store.setTheme("fresco"));
      expect(await withStore(dir, (store) => store.loadTheme)).toBe("fresco");
      expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual({
        version: 1,
        session,
        redLetter: true,
        theme: "fresco",
      });
      await withStore(dir, (store) => store.setTheme("auto"));
      expect(await withStore(dir, (store) => store.loadTheme)).toBe("auto");
    });

    it("a session, favorite or red letter save keeps the choice", async () => {
      const dir = join(root, "theme-kept");
      await withStore(dir, (store) => store.setTheme("incunable"));
      await withStore(dir, (store) => store.saveSession(session));
      await withStore(dir, (store) => addFavorites(store, ["WEB"]));
      await withStore(dir, (store) => store.setRedLetter(true));
      expect(await withStore(dir, (store) => store.loadTheme)).toBe("incunable");
    });

    it("a value that is not a theme reads as no choice, and the other keys still load", async () => {
      for (const bad of ["solarized", "FRESCO", 3, null, ["terminal"]]) {
        const dir = join(root, `theme-bad-${JSON.stringify(bad).replace(/\W/g, "")}`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, PREFERENCES_FILE), JSON.stringify({ version: 1, session, theme: bad }));
        expect(await withStore(dir, (store) => store.loadTheme)).toBeUndefined();
        expect(await withStore(dir, (store) => store.loadSession)).toEqual(session);
      }
    });

    it("a file that cannot be read fails the save and is left as it is", async () => {
      if (runsAsRoot) return; // root reads every file
      const dir = join(root, "theme-unreadable");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, PREFERENCES_FILE);
      writeFileSync(file, JSON.stringify({ version: 1, session }));
      chmodSync(file, 0o000);
      try {
        const error = await withStore(dir, (store) => Effect.flip(store.setTheme("fresco")));
        expect(error._tag).toBe("PreferencesError");
      } finally {
        chmodSync(file, 0o644);
      }
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, session });
    });
  });
});
