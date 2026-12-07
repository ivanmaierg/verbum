// What the browser terminal does not do. verbum needs a screen, colors and
// keys. Everything else a terminal stream can ask for is turned off, so a
// control sequence that reached the stream (it should not: verbum removes
// control codes from API text) still could not act on the visitor's browser.

import type { ITerminalOptions, Terminal } from "@xterm/xterm";
import { FONT_MONO } from "./tokens";

export const FONT_FAMILY = FONT_MONO;

export const inertTerminalOptions: ITerminalOptions = {
  fontFamily: FONT_FAMILY,
  fontSize: 14,
  lineHeight: 1.3,
  cursorBlink: true,
  // verbum draws the whole screen: no scrollback to keep.
  scrollback: 0,
  // No experimental terminal features.
  allowProposedApi: false,
  // The stream cannot move, resize or read the window (all off by default;
  // named here so the default cannot change under us).
  windowOptions: {},
  // A hyperlink in the stream (OSC 8) is never opened.
  linkHandler: { activate: () => {}, hover: () => {}, leave: () => {}, allowNonHttpProtocols: false },
  // The stream cannot switch the terminal to another character set mode
  // that would make typed text unreadable for a screen reader.
  screenReaderMode: false,
  disableStdin: false,
};

// OSC sequences the demo swallows: the handler says "handled" and does
// nothing.
//   0, 1, 2  window and icon title
//   7        current directory report
//   8        hyperlink
//   9, 777   desktop notification
//   52       clipboard read and write
export const SWALLOWED_OSC = [0, 1, 2, 7, 8, 9, 52, 777] as const;

// swallowUnneededSequences — registers the handlers on `terminal`. It also
// answers the color scheme question (CSI ? 996 n) for the visitor's system:
// verbum picks Fresco on a dark surface and Incunable on a light one. (verbum
// also reads the terminal background, OSC 11, which the terminal answers
// with the surface color the page resolved.)
export function swallowUnneededSequences(terminal: Terminal, mode: "dark" | "light"): void {
  for (const code of SWALLOWED_OSC) terminal.parser.registerOscHandler(code, () => true);
  // Device control strings (Sixel, DECRQSS and others) are not used.
  terminal.parser.registerDcsHandler({ final: "q" }, () => true);
  terminal.parser.registerCsiHandler({ prefix: "?", final: "n" }, (params) => {
    if (params[0] !== 996) return false;
    // 1 = dark, 2 = light. The answer goes to verbum as terminal input.
    terminal.input(`\x1b[?997;${mode === "dark" ? 1 : 2}n`, false);
    return true;
  });
}

// The two messages the page sends that are not keys.
export const authMessage = (token: string, cols: number, rows: number): string =>
  JSON.stringify({ type: "auth", token, cols, rows });

export const resizeMessage = (cols: number, rows: number): string => JSON.stringify({ type: "resize", cols, rows });
