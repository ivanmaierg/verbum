// src/cli/loading.ts — TTY-aware loading spinner for CLI surfaces.
// Peer of ansi.ts — same env-var precedence chain, separate semantic concern.
// R1/R5: no Result usage; R2: plain functions; R11: HOF, not decorator.

import { Effect } from "effect";

export const SPINNER_FRAMES = [
  "⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏",
] as const;

export type SpinnerFrame = (typeof SPINNER_FRAMES)[number];

export type WithLoadingOptions = {
  readonly interval?: number; // ms; default 80
};

// isSpinnerEnabled mirrors isColorEnabled from ansi.ts — deliberate duplication
// for semantic separation (spinner can be disabled independently of color).
export function isSpinnerEnabled(stream: NodeJS.WriteStream): boolean {
  const env = process.env;
  const noColor = env.NO_COLOR;

  // NO_COLOR: any non-empty value disables (https://no-color.org). Empty/unset = no opinion.
  if (typeof noColor === "string" && noColor.length > 0) return false;

  const force = env.FORCE_COLOR;
  if (typeof force === "string" && force.length > 0) {
    // npm convention: "0" and "false" disable; anything else enables.
    const f = force.toLowerCase();
    if (f === "0" || f === "false") return false;
    return true;
  }

  return stream.isTTY === true;
}

// startSpinner — paints the first frame at once (the user sees the spinner even
// when the work ends fast), animates on an interval, and returns `stop`, which
// clears the interval and erases the frame.
function startSpinner(stream: NodeJS.WriteStream, options?: WithLoadingOptions): () => void {
  const frameWidth = 1; // All Braille frames are single-column glyphs.
  let i = 0;
  stream.write("\r" + SPINNER_FRAMES[i % SPINNER_FRAMES.length]);
  i++;
  const handle: ReturnType<typeof setInterval> = setInterval(() => {
    stream.write("\r" + SPINNER_FRAMES[i % SPINNER_FRAMES.length]);
    i++;
  }, options?.interval ?? 80);
  return () => {
    clearInterval(handle);
    stream.write("\r" + " ".repeat(frameWidth) + "\r");
  };
}

// withLoading — runs an Effect with a Braille spinner on stream (stderr).
// TTY-false path: zero writes; the effect runs unchanged.
//   This is an UNCONDITIONAL no-op — we never paint a spinner into a pipe,
//   regardless of FORCE_COLOR. Animated cursor returns into a non-TTY would
//   corrupt downstream consumers (logs, captured stdout, CI buffers).
// TTY-true path: still honors isSpinnerEnabled so NO_COLOR / FORCE_COLOR=0 can suppress.
// The spinner stops on success, failure and interruption (acquireUseRelease).
// The effect's value and error pass through untouched (R12).
export const withLoading =
  (stream: NodeJS.WriteStream, options?: WithLoadingOptions) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => {
    if (stream.isTTY !== true || !isSpinnerEnabled(stream)) return self;
    return Effect.acquireUseRelease(
      Effect.sync(() => startSpinner(stream, options)),
      () => self,
      (stop) => Effect.sync(stop),
    );
  };
