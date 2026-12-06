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

  it("a directory that cannot be written never fails the save", async () => {
    const blocker = join(root, "blocker");
    writeFileSync(blocker, "a file where the directory should be");
    const dir = join(blocker, "verbum");
    await withStore(dir, (store) => store.saveSession(session));
    expect(existsSync(dir)).toBe(false);
  });
});
