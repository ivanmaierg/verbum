// Why: runVod owns the same exit-code contract as run() but for the vod
// subcommand — kept separate so run.ts stays a thin dispatcher.
//   0 → verse on stdout
//   1 → repo error (network, etc.) on stderr
//   2 → makeBookId rejected pool entry on stderr (pool typo)

import type { Layer } from "effect";
import { pickVerseForDate } from "@/application/verse-pool";
import { VERSE_POOL } from "@/cli/verse-pool-data";
import { makeBookId } from "@/domain/book-id";
import { getPassage } from "@/application/get-passage";
import type { BibleRepository } from "@/application/ports/bible-repository";
import { renderParseError, renderRepoError, renderPassage } from "@/cli/render";
import { withLoading } from "@/cli/loading";
import type { Reference } from "@/domain/reference";
import { AppLayer } from "@/runtime/app-layer";
import { runAsResult } from "@/runtime/run-as-result";

// The Layer parameter lets the smoke test provide a fixture-backed stub
// without spawning a process or hitting the network — same pattern as run().
export async function runVod(
  date: Date,
  layer: Layer.Layer<BibleRepository> = AppLayer,
): Promise<number> {
  const entry = pickVerseForDate(date, VERSE_POOL);

  // Construct BookId via the single factory (R6). A typo in pool data lands here.
  const bookResult = makeBookId(entry.usfm);
  if (!bookResult.ok) {
    process.stderr.write(renderParseError(bookResult.error) + "\n");
    return 2;
  }

  const ref: Reference = {
    book: bookResult.value,
    chapter: entry.chapter,
    verses: { start: entry.verse, end: entry.verse },
  };

  const passageResult = await withLoading(process.stderr, () =>
    runAsResult(getPassage(ref), layer),
  );
  if (!passageResult.ok) {
    process.stderr.write(renderRepoError(passageResult.error) + "\n");
    return 1;
  }

  process.stdout.write(renderPassage(passageResult.value) + "\n");
  return 0;
}
