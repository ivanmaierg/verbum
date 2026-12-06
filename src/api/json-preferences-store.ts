// Why: ADR 0008 — preferences live in one small JSON file in the platform
// config directory (or $VERBUM_CONFIG_DIR). Reading is Schema-checked: a
// missing, corrupt or old file means "no saved session". Writing never fails
// the caller. The store is separate from the chapter cache, so
// `verbum cache clear` does not forget where you were.

import { Effect, Layer, Ref, Schema } from "effect";
import { FileSystem, Path } from "effect";
import {
  PreferencesStore,
  Session,
  type PreferencesStoreShape,
} from "@/application/ports/preferences-store";

export const PREFERENCES_FILE = "preferences.json";

const PreferencesFile = Schema.Struct({ version: Schema.Literal(1), session: Session });
const decodeFile = Schema.decodeUnknownEffect(PreferencesFile);

export const makeJsonPreferencesStore = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(directory, PREFERENCES_FILE);

    const loadSession = fs.readFileString(file).pipe(
      Effect.flatMap((raw) => Effect.try(() => JSON.parse(raw) as unknown)),
      Effect.flatMap(decodeFile),
      Effect.map((prefs) => prefs.session),
      Effect.orElseSucceed(() => undefined),
    );

    const saveSession = (session: Session) =>
      fs.makeDirectory(directory, { recursive: true }).pipe(
        Effect.andThen(fs.writeFileString(file, JSON.stringify({ version: 1, session }, null, 2) + "\n")),
        Effect.ignore,
      );

    return { loadSession, saveSession } satisfies PreferencesStoreShape;
  });

export const jsonPreferencesStoreLayer = (directory: string) =>
  Layer.effect(PreferencesStore, makeJsonPreferencesStore(directory));

// In memory, for tests and as the fallback when no config directory exists.
export const memoryPreferencesStoreLayer = (initial?: Session) =>
  Layer.effect(
    PreferencesStore,
    Effect.gen(function* () {
      const ref = yield* Ref.make<Session | undefined>(initial);
      return {
        loadSession: Ref.get(ref),
        saveSession: (session: Session) => Ref.set(ref, session),
      } satisfies PreferencesStoreShape;
    }),
  );
