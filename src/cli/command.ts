// Why: the CLI is an effect/cli command tree. effect/cli parses argv, prints
// --help and --version, and rejects bad flags; the handlers are Effect
// programs that call use cases and fail with ParseError, RepoError or
// CacheError. run.ts maps those failures to exit codes — ADR 0011.

import { Effect } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { getPassage } from "@/application/get-passage";
import { pickVerseForDate } from "@/application/verse-pool";
import { makeBookId } from "@/domain/book-id";
import { parseReference, type Reference } from "@/domain/reference";
import type { Result } from "@/domain/result";
import { renderPassageAs, type OutputFormat } from "@/cli/render";
import { withLoading } from "@/cli/loading";
import { VERSE_POOL } from "@/cli/verse-pool-data";
import { ChapterCache } from "@/api/cached-bible-repository";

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
  Argument.withDescription('A Bible reference, for example "john 3:16" or "john 3".'),
);

const fromResult = <A, E>(result: Result<A, E>): Effect.Effect<A, E> =>
  result.ok ? Effect.succeed(result.value) : Effect.fail(result.error);

// printPassage — fetch with a spinner on stderr (TTY only), print to stdout.
const printPassage = (ref: Reference, outputFormat: OutputFormat) =>
  getPassage(ref).pipe(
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
      const entry = pickVerseForDate(now(), VERSE_POOL);
      // A typo in the pool data lands here as an UnknownBook ParseError.
      const book = yield* fromResult(makeBookId(entry.usfm));
      yield* printPassage(
        { book, chapter: entry.chapter, verses: { start: entry.verse, end: entry.verse } },
        config.format,
      );
    }),
  ).pipe(Command.withDescription("Print the verse of the day."));

  const cacheClear = Command.make("clear", {}, () =>
    Effect.gen(function* () {
      const cache = yield* ChapterCache;
      yield* cache.clear;
      yield* Effect.sync(() => {
        process.stdout.write(`Cleared the chapter cache (${cache.location}).\n`);
      });
    }),
  ).pipe(Command.withDescription("Delete every cached chapter."));

  const cacheCommand = Command.make("cache").pipe(
    Command.withDescription("Manage the on-disk chapter cache."),
    Command.withSubcommands([cacheClear]),
  );

  return Command.make("verbum", { reference, format }, (config) =>
    Effect.gen(function* () {
      const ref = yield* fromResult(parseReference(config.reference.join(" ").trim()));
      yield* printPassage(ref, config.format);
    }),
  ).pipe(
    Command.withDescription(
      "Read the Bible from your terminal. Run verbum without arguments to open the reader (TUI).",
    ),
    Command.withSubcommands([vod, cacheCommand]),
  );
};
