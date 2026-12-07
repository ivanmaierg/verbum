// Why: the TUI entry. It checks the terminal first (same rules and messages as
// before), then runs the Effect UI app on the OpenTUI host. OpenTuiHost.run
// owns the renderer and returns when it is destroyed: `q`, Ctrl+C or an exit
// signal. Does NOT call process.exit — that's the entry point's job.

import { appendFileSync } from "node:fs";
import { Effect, Layer, Logger, References } from "effect";
import { OpenTuiHost } from "@effect/ui-opentui";
import { Verbum } from "@/core/verbum";
import { App } from "@/tui/app/app";
import { FetchChapter, FetchTranslations, RememberFavorites, RememberSession } from "@/tui/app/fetch-chapter";

// debugLogLayer — with VERBUM_DEBUG_LOG=<file>, debug log entries (such as a
// preference save that failed, R4-002) are appended to that file. Off by
// default: the terminal belongs to the TUI, so nothing is logged to it.
export const debugLogLayer = (file: string | undefined): Layer.Layer<never> =>
  file === undefined || file === ""
    ? Layer.empty
    : Layer.mergeAll(
        Logger.layer([
          Logger.make(({ date, logLevel, message }) => {
            try {
              appendFileSync(file, `${date.toISOString()} ${logLevel} ${JSON.stringify(message)}\n`);
            } catch {
              // A debug log that cannot be written is not worth stopping the app.
            }
          }),
        ]),
        Layer.succeed(References.MinimumLogLevel, "Debug"),
      );

// widthMethodOverride — the environment switch that makes OpenTUI count
// columns the way the terminal does, or undefined to leave its detection.
// tmux and GNU screen give every code point its own cell (wcwidth), but
// OpenTUI assumes grapheme clusters there: a Devanagari conjunct then loses
// characters and shifts the rest of the row (defect A5, seen in tmux 3.6a).
// A switch the user already set wins.
export function widthMethodOverride(env: Record<string, string | undefined>): string | undefined {
  const forced = ["OPENTUI_FORCE_WCWIDTH", "OPENTUI_FORCE_UNICODE", "OPENTUI_FORCE_NOZWJ"].some(
    (name) => env[name] !== undefined && env[name] !== "",
  );
  const multiplexer = [env.TMUX, env.STY].some((value) => value !== undefined && value !== "");
  return !forced && multiplexer ? "OPENTUI_FORCE_WCWIDTH" : undefined;
}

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

  // OpenTUI reads its switches from the environment when the renderer starts.
  const widthSwitch = widthMethodOverride(process.env);
  if (widthSwitch !== undefined) process.env[widthSwitch] = "1";

  // Reopen where the reader left off (Ivan, option B): read the saved
  // session first; without one, the app starts on the welcome screen.
  const program = Effect.gen(function* () {
    const verbum = yield* Verbum;
    const resume = (yield* verbum.lastSession) ?? null;
    yield* OpenTuiHost.run(App, {
      columns: process.stdout.columns ?? MIN_COLUMNS,
      rows: process.stdout.rows ?? MIN_ROWS,
      resume,
    });
  });

  await Effect.runPromise(
    program.pipe(
      Effect.provide(
        Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer).pipe(
          Layer.provideMerge(layer),
        ),
      ),
      Effect.provide(debugLogLayer(process.env.VERBUM_DEBUG_LOG)),
    ),
  );
}
