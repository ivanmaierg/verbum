// Why: the TUI entry. It checks the terminal first (same rules and messages as
// before), then runs the Effect UI app on the OpenTUI host. OpenTuiHost.run
// owns the renderer and returns when it is destroyed: `q`, Ctrl+C or an exit
// signal. Does NOT call process.exit — that's the entry point's job.

import { Effect, Layer } from "effect";
import { OpenTuiHost } from "@effect/ui-opentui";
import { Verbum } from "@/core/verbum";
import { App } from "@/tui/app/app";
import { FetchChapter, FetchTranslations, RememberFavorites, RememberSession } from "@/tui/app/fetch-chapter";

export const MIN_COLUMNS = 60;
export const MIN_ROWS = 20;

// terminalProblem — why the TUI cannot start here, or null when it can.
export function terminalProblem(stdout: {
  isTTY?: boolean;
  columns?: number;
  rows?: number;
}): string | null {
  if (stdout.isTTY !== true) {
    return "verbum: interactive TUI requires a TTY — run without piping";
  }
  const cols = stdout.columns ?? 0;
  const rows = stdout.rows ?? 0;
  if (cols < MIN_COLUMNS || rows < MIN_ROWS) {
    return `verbum: terminal too small (minimum ${MIN_COLUMNS}×${MIN_ROWS}, current ${cols}×${rows})`;
  }
  return null;
}

export async function runTui(layer: Layer.Layer<Verbum>): Promise<void> {
  const problem = terminalProblem(process.stdout);
  if (problem !== null) {
    process.stderr.write(problem + "\n");
    return;
  }

  // Reopen where the reader left off (Ivan, option B): read the saved
  // session first; without one, the app starts on the welcome screen.
  const program = Effect.gen(function* () {
    const verbum = yield* Verbum;
    const resume = (yield* verbum.lastSession) ?? null;
    yield* OpenTuiHost.run(App, { columns: process.stdout.columns ?? MIN_COLUMNS, resume });
  });

  await Effect.runPromise(
    program.pipe(
      Effect.provide(
        Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer).pipe(
          Layer.provideMerge(layer),
        ),
      ),
    ),
  );
}
