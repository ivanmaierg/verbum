// Why: the TUI entry. It checks the terminal first (same rules and messages as
// before), then runs the Effect UI app on the OpenTUI host. It owns the
// renderer, so it can ask the terminal for its theme mode before the first
// frame; it returns when the renderer is destroyed: `q`, Ctrl+C or an exit
// signal. Does NOT call process.exit — that's the entry point's job.

import { appendFileSync } from "node:fs";
import { Deferred, Effect, Exit, Layer, Logger, References } from "effect";
import { Renderer } from "effect/ui";
import { createCliRenderer } from "@opentui/core";
import { OpenTuiHost } from "@effect/ui-opentui";
import { colorDepthFor, themeChoiceFor, themeChoiceOf, themeNameFor } from "@/tui/theme/theme";
import { glyphModeFor } from "@/tui/chrome/chrome";
import { spreadEnabledFor } from "@/tui/reader/reader-layout";
import { Verbum } from "@/core/verbum";
import { App } from "@/tui/app/app";
import { FetchChapter, FetchTranslations, RememberFavorites, RememberRedLetter, RememberSession, RememberTheme } from "@/tui/app/fetch-chapter";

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
              appendFileSync(file, `${date.toISOString()} ${logLevel} ${JSON.stringify(message)}\n`, { mode: 0o600 });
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

// motionFor — whether anything may move (the rain of the welcome screen, the
// loading animation). VERBUM_NO_MOTION with any value but "" or "0" turns
// motion off, and so does a terminal that is not interactive.
export function motionFor(env: Record<string, string | undefined>, isTTY: boolean | undefined): boolean {
  const off = env.VERBUM_NO_MOTION;
  if (off !== undefined && off !== "" && off !== "0") return false;
  return isTTY === true;
}

// How long the first frame waits for the terminal to report its theme mode.
// A terminal that answers its start-up queries without one does not wait.
export const THEME_MODE_WAIT_MS = 200;

// waitsForThemeMode — whether the first frame waits for the terminal's theme
// mode. Only auto needs it, and the saved choice or the palette can choose
// auto, so verbum waits unless VERBUM_THEME (`envTheme`) fixes another theme.
export function waitsForThemeMode(envTheme: string | undefined): boolean {
  const fixed = themeChoiceOf(envTheme);
  return fixed === undefined || fixed === "auto";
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
    const redLetter = yield* verbum.redLetter;
    const destroyed = yield* Deferred.make<void>();
    const renderer = yield* Effect.acquireRelease(
      Effect.promise(() => createCliRenderer({ onDestroy: () => Deferred.doneUnsafe(destroyed, Exit.void) })),
      (r) =>
        Effect.promise(async () => {
          if (!r.isDestroyed) r.destroy();
          await r.closed;
        }),
    );
    // VERBUM_THEME wins, then the saved choice, then the terminal theme
    // (ADR 0012). auto needs the terminal's mode: Fresco for a dark terminal,
    // Incunable for a light one.
    const envTheme = process.env.VERBUM_THEME;
    const savedTheme = yield* verbum.theme;
    const theme = themeChoiceFor({ env: envTheme, saved: savedTheme });
    const terminalMode = waitsForThemeMode(envTheme)
      ? yield* Effect.promise(() => renderer.waitForThemeMode(THEME_MODE_WAIT_MS))
      : null;
    const colors = colorDepthFor(process.env);
    // With VERBUM_DEBUG_LOG, the trace says why this theme was chosen.
    yield* Effect.logDebug("theme chosen", {
      theme,
      draws: themeNameFor(theme, terminalMode),
      colors,
      terminalMode,
      env: envTheme ?? null,
      saved: savedTheme ?? null,
    });
    yield* Renderer.mount(
      App,
      {
        columns: process.stdout.columns ?? MIN_COLUMNS,
        rows: process.stdout.rows ?? MIN_ROWS,
        resume,
        theme,
        terminalMode,
        colors,
        glyphs: glyphModeFor(process.env),
        motion: motionFor(process.env, process.stdout.isTTY),
        redLetter,
        spread: spreadEnabledFor(process.env),
      },
      renderer.root,
    ).pipe(Effect.provide(OpenTuiHost.layerFromRenderer(renderer)));
    yield* Deferred.await(destroyed);
  }).pipe(Effect.scoped);

  await Effect.runPromise(
    program.pipe(
      Effect.provide(
        Layer.mergeAll(FetchChapter.layer, FetchTranslations.layer, RememberSession.layer, RememberFavorites.layer, RememberRedLetter.layer, RememberTheme.layer).pipe(
          Layer.provideMerge(layer),
        ),
      ),
      Effect.provide(debugLogLayer(process.env.VERBUM_DEBUG_LOG)),
    ),
  );
}
