// Why: temporary bridge for callers that are not Effect programs yet (the
// argv CLI until Phase 2, the React TUI until Phase 4). It runs an Effect with
// a Layer and returns the old Result shape. Remove it when no caller is left.

import { Effect } from "effect";
import type { Layer } from "effect";
import type { Result } from "@/domain/result";

export function runAsResult<A, E, R>(
  effect: Effect.Effect<A, E, R>,
  layer: Layer.Layer<R>,
): Promise<Result<A, E>> {
  return Effect.runPromise(
    effect.pipe(
      Effect.match({
        onFailure: (error): Result<A, E> => ({ ok: false, error }),
        onSuccess: (value): Result<A, E> => ({ ok: true, value }),
      }),
      Effect.provide(layer),
    ),
  );
}
