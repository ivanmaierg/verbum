// Why: the entry point stays minimal so TUI mode is a single if-statement here —
// no business logic lives in this file (REQ-12). argv.length === 0 routes to the
// TUI; any argument goes to the CLI (REQ-5). The TUI module is imported only on
// the TUI path, so CLI runs do not load the OpenTUI native library.

import { AppLayer } from "@/runtime/app-layer";

const argv = Bun.argv.slice(2);

if (argv.length === 0) {
  const { runTui } = await import("./tui/run-tui");
  await runTui(AppLayer);
  process.exit(0);
}

const { run } = await import("./cli/run");
const exitCode = await run(argv, AppLayer);
process.exit(exitCode);
