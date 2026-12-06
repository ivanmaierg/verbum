import { describe, it, expect, afterAll } from "bun:test";
import { Effect } from "effect";
import { BunServices } from "@effect/platform-bun";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PREFERENCES_FILE, makeJsonPreferencesStore } from "@/api/json-preferences-store";
import type { Session } from "@/application/ports/preferences-store";

const root = mkdtempSync(join(tmpdir(), "verbum-prefs-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const session: Session = {
  ref: { book: "JHN" as import("@/domain/book-id").BookId, chapter: 3, verses: { start: 16, end: 16 } },
  translationId: "KJV",
  translationName: "King James Version",
};

const withStore = <A>(dir: string, f: (store: Effect.Success<ReturnType<typeof makeJsonPreferencesStore>>) => Effect.Effect<A>) =>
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
    await withStore(dir, (store) => store.saveFavorites(["KJV", "BSB"]));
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
    await withStore(dir, (store) => store.saveFavorites(["WEB"]));
    expect(await withStore(dir, (store) => store.loadSession)).toBeUndefined();
    expect(await withStore(dir, (store) => store.loadFavorites)).toEqual(["WEB"]);
  });

  it("saves that run at the same time lose nothing", async () => {
    const dir = join(root, "concurrent");
    await withStore(dir, (store) =>
      Effect.all([store.saveSession(session), store.saveFavorites(["KJV"])], { concurrency: "unbounded" }),
    );
    expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual({
      version: 1,
      session,
      favorites: ["KJV"],
    });
  });

  it("a corrupt file → no favorites", async () => {
    const dir = join(root, "corrupt-favorites");
    await withStore(dir, (store) => store.saveFavorites(["KJV"]));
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
    await withStore(dir, (store) => store.saveFavorites(["KJV"]));
    writeFileSync(join(dir, PREFERENCES_FILE), JSON.stringify({ version: 1, session: badSession, favorites: ["KJV"] }));
    expect(await withStore(dir, (store) => store.loadSession)).toBeUndefined();
    expect(await withStore(dir, (store) => store.loadFavorites)).toEqual(["KJV"]);
    await withStore(dir, (store) => store.saveFavorites(["KJV", "WEB"]));
    expect(JSON.parse(readFileSync(join(dir, PREFERENCES_FILE), "utf8"))).toEqual({
      version: 1,
      session: badSession,
      favorites: ["KJV", "WEB"],
    });
  });

  // R3-004: a favorite id must be a non-empty string; other entries are dropped.
  it("favorites that are not translation ids are dropped, the rest load", async () => {
    const dir = join(root, "bad-favorite-ids");
    await withStore(dir, (store) => store.saveFavorites(["KJV"]));
    writeFileSync(join(dir, PREFERENCES_FILE), JSON.stringify({ version: 1, favorites: ["KJV", 7, "", null, "WEB"] }));
    expect(await withStore(dir, (store) => store.loadFavorites)).toEqual(["KJV", "WEB"]);
  });

  it("a directory that cannot be written never fails the save", async () => {
    const blocker = join(root, "blocker");
    writeFileSync(blocker, "a file where the directory should be");
    const dir = join(blocker, "verbum");
    await withStore(dir, (store) => store.saveSession(session));
    await withStore(dir, (store) => store.saveFavorites(["KJV"]));
    expect(existsSync(dir)).toBe(false);
  });
});
