// Why: the CLI is an effect/cli command tree. effect/cli parses argv, prints
// --help and --version, and rejects bad flags; the handlers are Effect
// programs that call use cases and fail with ParseError, RepoError or
// CacheError (or SyncIncomplete). run.ts maps those failures to exit codes —
// ADR 0011.

import { Effect } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import type { Passage } from "@/domain/passage";
import { parseReference } from "@/domain/reference";
import type { Result } from "@/domain/result";
import { renderPassageAs, renderSyncDone, renderSyncProgress, type OutputFormat } from "@/cli/render";
import { isSpinnerEnabled } from "@/cli/loading";
import { SyncIncomplete } from "@/domain/errors";
import { makeTranslationId } from "@/domain/translations";
import { withLoading } from "@/cli/loading";
import { Verbum } from "@/core/verbum";

const format = Flag.ChoiceWithValue("format", [
  ["text", "text"],
  ["json", "json"],
  ["markdown", "markdown"],
] as const).pipe(
  Flag.withDefault("text" as const),
  Flag.withDescription("Output format: text, json or markdown."),
);

const reference = Argument.String("reference").pipe(
  Argument.variadic(),
  Argument.withDescription('A Bible reference, for example "john 3:16", "john 3" or "1 john 4:8".'),
);

const fromResult = <A, E>(result: Result<A, E>): Effect.Effect<A, E> =>
  result.ok ? Effect.succeed(result.value) : Effect.fail(result.error);

// printPassage — run a core read with a spinner on stderr (TTY only), print
// the passage to stdout.
const printPassage = <E, R>(read: Effect.Effect<Passage, E, R>, outputFormat: OutputFormat) =>
  read.pipe(
    withLoading(process.stderr),
    Effect.flatMap((passage) =>
      Effect.sync(() => {
        process.stdout.write(renderPassageAs(passage, outputFormat) + "\n");
      }),
    ),
  );

// `now` is injected so tests can pin the verse of the day.
export const makeVerbumCommand = (now: () => Date) => {
  const vod = Command.make("vod", { format }, (config) =>
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      yield* printPassage(verbum.verseOfTheDay(now()), config.format);
    }),
  ).pipe(Command.withDescription("Print the verse of the day."));

  const cacheClear = Command.make("clear", {}, () =>
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      yield* verbum.clearCache;
      yield* Effect.sync(() => {
        process.stdout.write(`Cleared the chapter cache (${verbum.cacheLocation}).\n`);
      });
    }),
  ).pipe(Command.withDescription("Delete every cached chapter."));

  // verbum sync <translation> — download a whole translation for offline
  // reading (Ivan, 2026-12-06). Progress goes to stderr on a TTY only; the
  // summary goes to stdout. Running it again resumes from the cache.
  const translation = Argument.String("translation").pipe(
    Argument.withDescription('A translation id, for example "BSB" or "ENGWEBP" (press t in the reader to browse them).'),
  );
  const sync = Command.make("sync", { translation }, (config) =>
    Effect.gen(function* () {
      const verbum = yield* Verbum;
      const id = makeTranslationId(config.translation);
      const tty = process.stderr.isTTY === true && isSpinnerEnabled(process.stderr);
      const report = yield* verbum.syncTranslation(id, (done, total) =>
        tty ? Effect.sync(() => void process.stderr.write(renderSyncProgress(config.translation, done, total))) : Effect.void,
      );
      if (tty) yield* Effect.sync(() => void process.stderr.write("\r\x1b[K"));
      if (report.failed.length > 0) {
        return yield* Effect.fail(SyncIncomplete.make({ translationId: config.translation, failed: [...report.failed] }));
      }
      yield* Effect.sync(() => {
        process.stdout.write(renderSyncDone(config.translation, report.chapters, report.skippedBooks) + "\n");
      });
    }),
  ).pipe(Command.withDescription("Download every chapter of a translation for offline reading."));

  const cacheCommand = Command.make("cache").pipe(
    Command.withDescription("Manage the on-disk chapter cache."),
    Command.withSubcommands([cacheClear]),
  );

  return Command.make("verbum", { reference, format }, (config) =>
    Effect.gen(function* () {
      const ref = yield* fromResult(parseReference(config.reference.join(" ").trim()));
      const verbum = yield* Verbum;
      yield* printPassage(verbum.readPassage(ref), config.format);
    }),
  ).pipe(
    Command.withDescription(
      "Read the Bible from your terminal. Run verbum without arguments to open the reader (TUI).",
    ),
    Command.withSubcommands([vod, sync, cacheCommand]),
  );
};
