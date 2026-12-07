// src/cli/welcome-content.ts — the welcome screen's content constants.
// Why here (not src/tui/): they are shared with future --version / --help CLI
// output per docs/ui-sketches.md. Placing them under src/tui/ would force the
// CLI to import from the TUI.

/** The version shown under the wordmark. Not read from package.json at runtime. */
export const WELCOME_VERSION = "v0.1.0";
