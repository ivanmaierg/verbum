// Why: one place builds the production Layer, so the CLI and the TUI share the
// same services: the helloao adapter behind the on-disk chapter cache.

import { Config, Effect, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";
import { KeyValueStore, UserDirectories } from "effect/persistence";
import { BunServices } from "@effect/platform-bun";
import { makeHelloAoBibleRepository } from "@/api/hello-ao-bible-repository";
import {
  ChapterCache,
  makeCachedBibleRepository,
  makeChapterCache,
} from "@/api/cached-bible-repository";
import { BibleRepository } from "@/application/ports/bible-repository";

// The cache directory: $VERBUM_CACHE_DIR, else the platform cache directory
// (~/Library/Caches/verbum on macOS, $XDG_CACHE_HOME/verbum or ~/.cache/verbum
// on Linux).
const cacheDirectory = Effect.gen(function* () {
  const override = yield* Config.option(Config.String("VERBUM_CACHE_DIR"));
  if (Option.isSome(override)) return override.value;
  const dirs = yield* UserDirectories.UserDirectories;
  return yield* dirs.cache("verbum");
});

// The repository and the cache handle over one KeyValueStore.
const servicesAt = (location: string) =>
  Layer.merge(
    Layer.effect(
      BibleRepository,
      Effect.flatMap(makeHelloAoBibleRepository, makeCachedBibleRepository),
    ),
    Layer.effect(ChapterCache, makeChapterCache(location)),
  );

const onDisk = Layer.unwrap(
  Effect.map(cacheDirectory, (dir) =>
    servicesAt(dir).pipe(Layer.provide(KeyValueStore.layerFileSystem(dir))),
  ),
);

// If the cache directory cannot be found or created (read-only home, odd
// sandbox), verbum still works: it caches in memory for this run only.
const inMemory = servicesAt("memory (the cache directory is not usable)").pipe(
  Layer.provide(KeyValueStore.layerMemory),
);

export const AppLayer: Layer.Layer<BibleRepository | ChapterCache> = onDisk.pipe(
  Layer.catchCause(() => inMemory),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(UserDirectories.layer),
  Layer.provide(BunServices.layer),
);
