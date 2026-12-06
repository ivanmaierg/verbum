// Why: ADR 0008 — preferences live in one small JSON file in the platform
// config directory (or $VERBUM_CONFIG_DIR). Reading is Schema-checked: a
// missing, corrupt or old file means "no saved session" and "no favorites".
// Writing never fails the caller. The store is separate from the chapter
// cache, so `verbum cache clear` does not forget where you were.

import { Effect, Layer, Option, Ref, Schema, Semaphore } from "effect";
import { FileSystem, Path } from "effect";
import { TranslationIdSchema } from "@/domain/schemas";
import {
  PreferencesStore,
  Session,
  type PreferencesStoreShape,
} from "@/application/ports/preferences-store";

export const PREFERENCES_FILE = "preferences.json";

// Version 1: { version: 1, session?, favorites? }. Both keys are optional: a
// file from before favorites has only `session`, and a reader can favorite a
// translation before any session.
//
// Each key decodes on its own (review of PR #31): a bad `favorites` value
// does not lose the session, and the other way round. A save replaces only
// its own key and writes every other key back as it was read.
type RawFile = { readonly version: 1; readonly [key: string]: unknown };

const EMPTY: RawFile = { version: 1 };

// The parsed JSON, when it is a version-1 object; anything else (corrupt
// JSON, another shape, another version) reads as an empty file, and the
// next save replaces it.
const toRawFile = (json: unknown): RawFile =>
  typeof json === "object" && json !== null && !Array.isArray(json) && (json as RawFile).version === 1
    ? (json as RawFile)
    : EMPTY;

const decodeSession = Schema.decodeUnknownOption(Session);
const isTranslationId = Schema.is(TranslationIdSchema);

const sessionOf = (file: RawFile): Session | undefined => Option.getOrUndefined(decodeSession(file.session));

// Favorite ids are non-empty strings; any other entry is dropped (R3-004).
const favoritesOf = (file: RawFile): ReadonlyArray<string> =>
  Array.isArray(file.favorites) ? file.favorites.filter(isTranslationId) : [];

export const makeJsonPreferencesStore = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(directory, PREFERENCES_FILE);
    // One write at a time: each save reads the file, changes one key and
    // writes it back, so two saves at once must not interleave.
    const writes = yield* Semaphore.make(1);

    const readPreferences = fs.readFileString(file).pipe(
      Effect.flatMap((raw) => Effect.try(() => JSON.parse(raw) as unknown)),
      Effect.map(toRawFile),
      Effect.orElseSucceed(() => EMPTY),
    );

    const update = (change: (prefs: RawFile) => RawFile) =>
      writes.withPermits(1)(
        readPreferences.pipe(
          Effect.map(change),
          Effect.flatMap((prefs) =>
            fs.makeDirectory(directory, { recursive: true }).pipe(
              Effect.andThen(fs.writeFileString(file, JSON.stringify(prefs, null, 2) + "\n")),
            ),
          ),
          Effect.ignore,
        ),
      );

    return {
      loadSession: Effect.map(readPreferences, sessionOf),
      saveSession: (session: Session) => update((prefs) => ({ ...prefs, session })),
      loadFavorites: Effect.map(readPreferences, favoritesOf),
      saveFavorites: (ids: ReadonlyArray<string>) => update((prefs) => ({ ...prefs, favorites: [...ids] })),
    } satisfies PreferencesStoreShape;
  });

export const jsonPreferencesStoreLayer = (directory: string) =>
  Layer.effect(PreferencesStore, makeJsonPreferencesStore(directory));

// In memory, for tests and as the fallback when no config directory exists.
export const memoryPreferencesStoreLayer = (initial?: Session, initialFavorites: ReadonlyArray<string> = []) =>
  Layer.effect(
    PreferencesStore,
    Effect.gen(function* () {
      const session = yield* Ref.make<Session | undefined>(initial);
      const favorites = yield* Ref.make<ReadonlyArray<string>>(initialFavorites);
      return {
        loadSession: Ref.get(session),
        saveSession: (value: Session) => Ref.set(session, value),
        loadFavorites: Ref.get(favorites),
        saveFavorites: (ids: ReadonlyArray<string>) => Ref.set(favorites, [...ids]),
      } satisfies PreferencesStoreShape;
    }),
  );
