// Why: ADR 0008 — preferences live in one small JSON file in the platform
// config directory (or $VERBUM_CONFIG_DIR). Reading is Schema-checked: a
// missing, corrupt or old file means "no saved session" and "no favorites".
// Writing never fails the caller. The store is separate from the chapter
// cache, so `verbum cache clear` does not forget where you were.

import { Effect, Layer, Ref, Schema, Semaphore } from "effect";
import { FileSystem, Path } from "effect";
import {
  PreferencesStore,
  Session,
  type PreferencesStoreShape,
} from "@/application/ports/preferences-store";

export const PREFERENCES_FILE = "preferences.json";

// Version 1. Both keys are optional: a file from before favorites has only
// `session`, and a reader can favorite a translation before any session.
const PreferencesFile = Schema.Struct({
  version: Schema.Literal(1),
  session: Schema.optionalKey(Session),
  favorites: Schema.optionalKey(Schema.Array(Schema.String)),
});
type PreferencesFile = typeof PreferencesFile.Type;

const decodeFile = Schema.decodeUnknownEffect(PreferencesFile);
const EMPTY: PreferencesFile = { version: 1 };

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
      Effect.flatMap(decodeFile),
      Effect.orElseSucceed(() => EMPTY),
    );

    const update = (change: (prefs: PreferencesFile) => PreferencesFile) =>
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
      loadSession: Effect.map(readPreferences, (prefs) => prefs.session),
      saveSession: (session: Session) => update((prefs) => ({ ...prefs, session })),
      loadFavorites: Effect.map(readPreferences, (prefs) => prefs.favorites ?? []),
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
