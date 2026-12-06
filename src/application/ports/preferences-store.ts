// Why: ADR 0008 — preferences are a port, so the core does not know where or
// how they are stored (a JSON file today). Ivan's choice (2026-12-06, option
// B): remember the last translation and the last reading position, so the TUI
// reopens where the reader left off. Favorite translations (roadmap v1) live
// in the same file.

import { Context, Schema } from "effect";
import type { Effect } from "effect";
import { ReferenceSchema } from "@/domain/schemas";

// The session to resume: where the reader was, in which translation.
export const Session = Schema.Struct({
  ref: ReferenceSchema,
  translationId: Schema.String,
  translationName: Schema.String,
});

export type Session = typeof Session.Type;

export interface PreferencesStoreShape {
  // The saved session, or undefined when there is none or it cannot be read.
  readonly loadSession: Effect.Effect<Session | undefined>;
  // Saves the session. Never fails: a preference that cannot be written is
  // not worth an error on screen.
  readonly saveSession: (session: Session) => Effect.Effect<void>;
  // The favorite translation ids (roadmap v1), in the order saved; empty when
  // there are none or they cannot be read.
  readonly loadFavorites: Effect.Effect<ReadonlyArray<string>>;
  // Replaces the favorites. Never fails, like saveSession.
  readonly saveFavorites: (ids: ReadonlyArray<string>) => Effect.Effect<void>;
}

export class PreferencesStore extends Context.Service<PreferencesStore, PreferencesStoreShape>()(
  "verbum/PreferencesStore",
) {}
