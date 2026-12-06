// Why: run() owns the exit-code contract so that src/index.tsx stays a
// one-liner entry point and tests can call run() directly without spawning
// a process — REQ-11.

import { parseArgs } from "util";
import type { Layer } from "effect";
import { parseReference } from "@/domain/reference";
import { getPassage } from "@/application/get-passage";
import type { BibleRepository } from "@/application/ports/bible-repository";
import { renderParseError, renderRepoError, renderPassage } from "@/cli/render";
import { withLoading } from "@/cli/loading";
import { runVod } from "@/cli/vod";
import { AppLayer } from "@/runtime/app-layer";
import { runAsResult } from "@/runtime/run-as-result";

// run — exit-code contract:
//   0 → happy path, verse text on stdout
//   1 → repo error (network, schema, etc.), message on stderr
//   2 → parse error (unknown book, malformed input), message on stderr
export async function run(
  argv: string[],
  layer: Layer.Layer<BibleRepository> = AppLayer,
): Promise<number> {
  const { positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: false,
  });

  // Subcommand dispatch (I6, I7): check before parseReference. Any positional
  // that is NOT a recognised subcommand falls through unchanged.
  if (positionals[0] === "vod") {
    return await runVod(new Date(), layer);
  }

  const input = positionals.join(" ").trim();

  const refResult = parseReference(input);
  if (!refResult.ok) {
    process.stderr.write(renderParseError(refResult.error) + "\n");
    return 2;
  }

  const passageResult = await withLoading(process.stderr, () =>
    runAsResult(getPassage(refResult.value), layer),
  );

  if (!passageResult.ok) {
    process.stderr.write(renderRepoError(passageResult.error) + "\n");
    return 1;
  }

  process.stdout.write(renderPassage(passageResult.value) + "\n");
  return 0;
}
