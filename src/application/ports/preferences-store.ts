// Why: ADR 0008 — preferences are a port, so the core does not know where or
// how they are stored (a JSON file today). Ivan's choice (2026-12-06, option
// B): remember the last translation and the last reading position, so the TUI
// reopens where the reader left off. Favorite translations (roadmap v1) live
// in the same file.

import { Context, Schema } from "effect";
import type { Effect } from "effect";
import { ReferenceSchema } from "@/domain/schemas";
import type { PreferencesError } from "@/domain/errors";

// The session to resume: where the reader was, in which translation.
export const Session = Schema.Struct({
  ref: ReferenceSchema,
  translationId: Schema.String,
  translationName: Schema.String,
});

export type Session = typeof Session.Type;

// The theme a reader chose (ADR 0012): `terminal` takes the terminal's own 16
// colors, `fresco` and `incunable` are verbum's palettes, `auto` is Fresco or
// Incunable from the terminal's theme mode.
export const THEME_CHOICES = ["terminal", "fresco", "incunable", "auto"] as const;
export const ThemeChoice = Schema.Literals(THEME_CHOICES);
export type ThemeChoice = typeof ThemeChoice.Type;

export interface PreferencesStoreShape {
  // The saved session, or undefined when there is none or it cannot be read.
  readonly loadSession: Effect.Effect<Session | undefined>;
  // Saves the session. Fails with PreferencesError when the file exists but
  // cannot be read (it is then left as it is) or cannot be written. The app
  // ignores the error: a preference is not worth an error on screen.
  readonly saveSession: (session: Session) => Effect.Effect<void, PreferencesError>;
  // The favorite translation ids (roadmap v1), in the order saved; empty when
  // there are none or they cannot be read.
  readonly loadFavorites: Effect.Effect<ReadonlyArray<string>>;
  // Adds (favorite: true, at the end) or removes one favorite id. The change
  // applies to the file as it is now, so another verbum process that saved
  // since is not erased. Fails like saveSession.
  readonly setFavorite: (id: string, favorite: boolean) => Effect.Effect<void, PreferencesError>;
  // The red letter option (the words of Jesus in the rubric color). Off when
  // it was never set, or when it cannot be read.
  readonly loadRedLetter: Effect.Effect<boolean>;
  // Turns the option on or off. Fails like saveSession.
  readonly setRedLetter: (on: boolean) => Effect.Effect<void, PreferencesError>;
  // The saved theme choice. Undefined when it was never set, when it is not a
  // theme, or when it cannot be read: the client then uses its default.
  readonly loadTheme: Effect.Effect<ThemeChoice | undefined>;
  // Saves the theme choice. Fails like saveSession.
  readonly setTheme: (theme: ThemeChoice) => Effect.Effect<void, PreferencesError>;
}

export class PreferencesStore extends Context.Service<PreferencesStore, PreferencesStoreShape>()(
  "verbum/PreferencesStore",
) {}
