// Why: the composition root. It builds the core (Verbum) over the helloao
// adapter behind the on-disk chapter cache, so the CLI and the TUI drive the
// same core. Only src/index.ts imports this module.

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
import { makeMemoryCachedBibleRepository } from "@/api/memory-cached-bible-repository";
import { BibleRepository } from "@/application/ports/bible-repository";
import { Verbum, VerbumLayer } from "@/core/verbum";

// The cache directory: $VERBUM_CACHE_DIR, else the platform cache directory
// (~/Library/Caches/verbum on macOS, $XDG_CACHE_HOME/verbum or ~/.cache/verbum
// on Linux).
const cacheDirectory = Effect.gen(function* () {
  const override = yield* Config.option(Config.String("VERBUM_CACHE_DIR"));
  if (Option.isSome(override)) return override.value;
  const dirs = yield* UserDirectories.UserDirectories;
  return yield* dirs.cache("verbum");
});

// The repository chain and the cache handle over one KeyValueStore.
const servicesAt = (location: string) =>
  Layer.merge(
    Layer.effect(
      BibleRepository,
      // memory → disk → network (plan §11)
      makeHelloAoBibleRepository.pipe(
        Effect.flatMap(makeCachedBibleRepository),
        Effect.flatMap(makeMemoryCachedBibleRepository),
      ),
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

const adapters: Layer.Layer<BibleRepository | ChapterCache> = onDisk.pipe(
  Layer.catchCause(() => inMemory),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(UserDirectories.layer),
  Layer.provide(BunServices.layer),
);

export const AppLayer: Layer.Layer<Verbum> = VerbumLayer.pipe(Layer.provide(adapters));
