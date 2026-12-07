// Why: the core's public data shapes as Schemas (opencode's "protocol" idea).
// Clients and a future RPC/MCP surface share these instead of re-describing
// them. The TypeScript types still come from the pure domain.

import { Schema } from "effect";
import type { Passage, Verse } from "@/domain/passage";
import { ParseError, RepoError, CacheError } from "@/domain/errors";

export { BookIdSchema, ReferenceSchema } from "@/domain/schemas";
// The saved reading session (preferences, ADR 0008).
export { Session } from "@/application/ports/preferences-store";
// The saved theme choice (preferences, ADR 0012).
export { THEME_CHOICES, ThemeChoice } from "@/application/ports/preferences-store";
import { ReferenceSchema } from "@/domain/schemas";

export const TextSpanSchema = Schema.Struct({ start: Schema.Number, end: Schema.Number });

export const VerseSchema: Schema.Codec<Verse> = Schema.Struct({
  number: Schema.Number,
  text: Schema.String,
  // The parts of the text that are the words of Jesus (red letter).
  wordsOfJesus: Schema.optionalKey(Schema.Array(TextSpanSchema)),
});

export const ChapterSourceSchema = Schema.Literals(["memory", "disk", "network"]);

export const PassageSchema: Schema.Codec<Passage> = Schema.Struct({
  reference: ReferenceSchema,
  verses: Schema.mutable(Schema.Array(VerseSchema)),
  // Where this copy came from (the cache tier); absent when not known.
  source: Schema.optionalKey(ChapterSourceSchema),
});

// Every error the core can return.
export const CoreError = Schema.Union([ParseError, RepoError, CacheError]);
export type CoreError = typeof CoreError.Type;
