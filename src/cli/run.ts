// Why: run() owns the exit-code contract so that src/index.tsx stays a
// one-liner entry point and tests can call run() directly without spawning
// a process — REQ-11.

import { Effect, Layer, Schema } from "effect";
import { CliError, Command } from "effect/cli";
import { BunServices } from "@effect/platform-bun";
import { CacheError, ParseError, SyncIncomplete, type RepoError } from "@/domain/errors";
import type { Verbum } from "@/core/verbum";
import { renderCacheError, renderParseError, renderRepoError, renderSyncIncomplete } from "@/cli/render";
import { makeVerbumCommand } from "@/cli/command";
import pkg from "../../package.json" with { type: "json" };

const isParseError = Schema.is(ParseError);
const isCacheError = Schema.is(CacheError);
const isSyncIncomplete = Schema.is(SyncIncomplete);

// exitCodeFor — the exit-code contract:
//   1 → repo error (network, schema, etc.), cache error or an incomplete
//       sync, message on stderr
//   2 → usage error: a bad reference (message on stderr) or a bad flag
//       (effect/cli already printed the help and the error)
function exitCodeFor(
  error: ParseError | RepoError | CacheError | SyncIncomplete | CliError.CliError,
): number {
  if (CliError.isCliError(error)) return 2;
  if (isSyncIncomplete(error)) {
    process.stderr.write(renderSyncIncomplete(error) + "\n");
    return 1;
  }
  if (isCacheError(error)) {
    process.stderr.write(renderCacheError(error) + "\n");
    return 1;
  }
  if (isParseError(error)) {
    process.stderr.write(renderParseError(error) + "\n");
    return 2;
  }
  process.stderr.write(renderRepoError(error) + "\n");
  return 1;
}

// run — 0 on success (output on stdout), otherwise exitCodeFor.
export function run(
  argv: ReadonlyArray<string>,
  layer: Layer.Layer<Verbum>,
  now: () => Date = () => new Date(),
): Promise<number> {
  return Effect.runPromise(
    Command.runWith(makeVerbumCommand(now), { version: pkg.version })(argv).pipe(
      Effect.matchEffect({
        onSuccess: () => Effect.succeed(0),
        onFailure: (error) => Effect.sync(() => exitCodeFor(error)),
      }),
      Effect.provide(Layer.merge(layer, BunServices.layer)),
    ),
  );
}
