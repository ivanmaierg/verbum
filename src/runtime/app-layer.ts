// Why: one place builds the production Layer, so the CLI and the TUI share the
// same services. Phase 3 adds the cache Layer here without touching use cases.

import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { HelloAoBibleRepositoryLayer } from "@/api/hello-ao-bible-repository";
import type { BibleRepository } from "@/application/ports/bible-repository";

export const AppLayer: Layer.Layer<BibleRepository> = HelloAoBibleRepositoryLayer.pipe(
  Layer.provide(FetchHttpClient.layer),
);
