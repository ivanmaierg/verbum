// Why: what every view shares: the element builder's type, the terminal
// size, base text, and the root that every screen sits on.

import { RGBA, TextAttributes } from "@opentui/core";
import type { OpenTui } from "@effect/ui-opentui";
import type { AppMessage } from "@/tui/app/messages";
import type { Theme } from "@/tui/theme/theme";

export type H = OpenTui.H<AppMessage>;

// The terminal size every view fits.
export type ScreenSize = { readonly columns: number; readonly rows: number };

// Base text is the terminal's own foreground, never a fixed color (defect A1:
// OpenTUI's default is white, which a light terminal cannot show). Every
// other color is a token of the theme (theme.ts).
export const TEXT = RGBA.defaultForeground();
export const plain = { fg: TEXT, attributes: TextAttributes.NONE };
// signalIf — the signal (ghost) color for what has the focus, plain otherwise.
export const signalIf = (t: Theme, on: boolean) => (on ? t.signal : plain);

export const text = (h: H) => h.text.style(plain);
export const dimText = (h: H, t: Theme, s: string) => h.text.style(t.dim).children(s);
export const blankRow = (h: H) => text(h).children(" ");

// The input of the palette and of the picker: the terminal's text color.
export const input = (h: H) => h.input.style({ textColor: TEXT, focusedTextColor: TEXT, cursorColor: TEXT });

// backdrop — spaces in the terminal's default foreground behind the whole
// screen. OpenTUI's empty cells carry a white rgb foreground, and a terminal
// without truecolor (or with NO_COLOR) must not receive an rgb escape, even
// for a blank cell.
export const backdrop = (h: H, size: ScreenSize) =>
  h.text
    .style({ ...plain, position: "absolute", top: 0, left: 0, width: size.columns, height: size.rows, zIndex: -1 })
    .children(Array.from({ length: size.rows }, () => " ".repeat(size.columns)).join("\n"));
