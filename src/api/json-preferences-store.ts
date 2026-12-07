// Why: ADR 0008 — preferences live in one small JSON file in the platform
// config directory (or $VERBUM_CONFIG_DIR). Reading is Schema-checked: a
// missing, corrupt or old file means "no saved session" and "no favorites".
// A file that exists but cannot be read is never overwritten: the save fails
// with PreferencesError, which the app ignores. The store is separate from the chapter
// cache, so `verbum cache clear` does not forget where you were.

import { Effect, Layer, Option, Ref, Schema, Semaphore } from "effect";
import { FileSystem, Path } from "effect";
import { TranslationIdSchema } from "@/domain/schemas";
import { PreferencesError } from "@/domain/errors";
import { inertText } from "@/domain/inert-text";
import {
  PreferencesStore,
  Session,
  ThemeChoice,
  type PreferencesStoreShape,
} from "@/application/ports/preferences-store";

export const PREFERENCES_FILE = "preferences.json";

// Version 1: { version: 1, session?, favorites?, redLetter?, theme? }. Every
// key is optional: a file from before favorites has only `session`, a reader
// can favorite a translation before any session, a file from before the red
// letter option has no `redLetter` (the option is then off), and a file from
// before the theme choice has no `theme` (the client's default applies).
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

// The translation name is shown on screen: it is made inert (no control
// codes), because the file can be edited by anything.
const sessionOf = (file: RawFile): Session | undefined =>
  Option.getOrUndefined(
    Option.map(decodeSession(file.session), (session) => ({
      ...session,
      translationName: inertText(session.translationName),
    })),
  );

// Favorite ids are non-empty strings; any other entry is dropped (R3-004).
const favoritesOf = (file: RawFile): ReadonlyArray<string> =>
  Array.isArray(file.favorites) ? file.favorites.filter(isTranslationId) : [];

// The red letter option is on only when the key is exactly true.
const redLetterOf = (file: RawFile): boolean => file.redLetter === true;

// The theme choice, only when the key is one of the theme names; anything
// else is no choice.
const isThemeChoice = Schema.is(ThemeChoice);
const themeOf = (file: RawFile): ThemeChoice | undefined => (isThemeChoice(file.theme) ? file.theme : undefined);

// The favorites after adding (at the end, once) or removing one id.
const withFavorite = (ids: ReadonlyArray<string>, id: string, favorite: boolean): ReadonlyArray<string> =>
  favorite ? (ids.includes(id) ? ids : [...ids, id]) : ids.filter((x) => x !== id);

export const makeJsonPreferencesStore = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(directory, PREFERENCES_FILE);
    // One write at a time: each save reads the file, changes one key and
    // writes it back, so two saves at once must not interleave.
    const writes = yield* Semaphore.make(1);

    // Only a missing file reads as empty (R3-002). Any other read error is a
    // PreferencesError: a save must not overwrite a file it could not read.
    const readPreferences: Effect.Effect<RawFile, PreferencesError> = fs.readFileString(file).pipe(
      Effect.map((raw) => {
        try {
          return toRawFile(JSON.parse(raw));
        } catch {
          return EMPTY; // corrupt JSON: the next save replaces it
        }
      }),
      Effect.catchTag("PlatformError", (error) =>
        error.reason._tag === "NotFound"
          ? Effect.succeed(EMPTY)
          : Effect.fail(PreferencesError.make({ message: `cannot read ${file}: ${error.message}` })),
      ),
    );

    // Loads never fail the app: an unreadable file means "nothing saved".
    const loadPreferences = Effect.orElseSucceed(readPreferences, () => EMPTY);

    // Writes a temporary file next to preferences.json, then renames it over
    // the file (R4-001): a crash mid-write leaves the old file whole.
    // A symlinked preferences.json (for example into a dotfiles repository)
    // stays a link: the save resolves the real path, writes the temporary
    // file next to it and renames over it. The file keeps its permission
    // bits (review of PR #32: R1-001, R4-001, R3-001). A new file gets the
    // default mode.
    // A dangling link (its target not created yet) also stays a link: the
    // save creates the target (second review pass, R3-001).
    const danglingLinkTarget = fs.readLink(file).pipe(
      Effect.map((link) => ({ target: path.resolve(directory, link), mode: undefined })),
    );
    const existingTarget = fs.realPath(file).pipe(
      Effect.flatMap((target) =>
        Effect.map(fs.stat(target), (info): { target: string; mode: number | undefined } => ({
          target,
          mode: info.mode & 0o7777,
        })),
      ),
      Effect.catch(() => danglingLinkTarget),
      Effect.option,
    );

    const writeAtomically = (prefs: RawFile) =>
      Effect.gen(function* () {
        // Private by default: the folder and the file hold what a person
        // reads. An existing folder or file keeps its mode.
        yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });
        const existing = Option.getOrUndefined(yield* existingTarget);
        const target = existing?.target ?? file;
        const temporary = path.join(
          path.dirname(target),
          `${path.basename(target)}.${process.pid}.${crypto.randomUUID()}.tmp`,
        );
        // Created 0600, so it is never readable by others, even for a moment.
        // chmod runs only to keep the mode of an existing file: a filesystem
        // without permissions (exFAT) refuses chmod.
        yield* fs.writeFileString(temporary, JSON.stringify(prefs, null, 2) + "\n", { mode: 0o600 }).pipe(
          Effect.andThen(existing?.mode === undefined ? Effect.void : fs.chmod(temporary, existing.mode)),
          Effect.andThen(fs.rename(temporary, target)),
          Effect.tapError(() => Effect.ignore(fs.remove(temporary))),
        );
      }).pipe(Effect.mapError((error) => PreferencesError.make({ message: `cannot write ${file}: ${error.message}` })));

    // A save re-reads the file inside the lock and applies one change to it
    // (R4-003): another verbum process that saved in the meantime keeps its
    // data. The lock orders saves in this process; across processes the
    // window is the few microseconds between the read and the rename.
    const update = (change: (prefs: RawFile) => RawFile) =>
      writes.withPermits(1)(readPreferences.pipe(Effect.map(change), Effect.flatMap(writeAtomically)));

    return {
      // A session whose translation id has another shape is no session: the
      // id would go into a request URL and a cache file name.
      loadSession: Effect.map(loadPreferences, (prefs) => {
        const session = sessionOf(prefs);
        return session !== undefined && isTranslationId(session.translationId) ? session : undefined;
      }),
      saveSession: (session: Session) => update((prefs) => ({ ...prefs, session })),
      loadFavorites: Effect.map(loadPreferences, favoritesOf),
      setFavorite: (id: string, favorite: boolean) =>
        update((prefs) => ({ ...prefs, favorites: withFavorite(favoritesOf(prefs), id, favorite) })),
      loadRedLetter: Effect.map(loadPreferences, redLetterOf),
      setRedLetter: (on: boolean) => update((prefs) => ({ ...prefs, redLetter: on })),
      loadTheme: Effect.map(loadPreferences, themeOf),
      setTheme: (theme: ThemeChoice) => update((prefs) => ({ ...prefs, theme })),
    } satisfies PreferencesStoreShape;
  });

export const jsonPreferencesStoreLayer = (directory: string) =>
  Layer.effect(PreferencesStore, makeJsonPreferencesStore(directory));

// In memory, for tests and as the fallback when no config directory exists.
export const memoryPreferencesStoreLayer = (
  initial?: Session,
  initialFavorites: ReadonlyArray<string> = [],
  initialRedLetter = false,
  initialTheme?: ThemeChoice,
) =>
  Layer.effect(
    PreferencesStore,
    Effect.gen(function* () {
      const session = yield* Ref.make<Session | undefined>(initial);
      const favorites = yield* Ref.make<ReadonlyArray<string>>(initialFavorites);
      const redLetter = yield* Ref.make(initialRedLetter);
      const theme = yield* Ref.make<ThemeChoice | undefined>(initialTheme);
      return {
        loadTheme: Ref.get(theme),
        setTheme: (value: ThemeChoice) => Ref.set(theme, value),
        loadSession: Ref.get(session),
        saveSession: (value: Session) => Ref.set(session, value),
        loadFavorites: Ref.get(favorites),
        setFavorite: (id: string, favorite: boolean) => Ref.update(favorites, (ids) => withFavorite(ids, id, favorite)),
        loadRedLetter: Ref.get(redLetter),
        setRedLetter: (on: boolean) => Ref.set(redLetter, on),
      } satisfies PreferencesStoreShape;
    }),
  );
