// Why: the welcome screen (first run, no saved session). It is the grid of
// chrome/welcome-grid.ts drawn with the theme: the inscription VERBVM, the ✦
// rule, the incipit of John, the reference prompt, the HUD, and the Greek of
// John 1:1 falling at the sides in the signal color.

import { BANNER_GOLD_LINES, BANNER_TEXT_LINES } from "@/cli/banner";
import { WELCOME_VERSION } from "@/cli/welcome-content";
import { pageWidthFor } from "@/tui/reader/reader-text";
import type { ReaderState } from "@/tui/reader/reader-reducer";
import { paletteItemsOf } from "@/tui/reader/reader-reducer";
import type { CurrentTranslation } from "@/tui/app/session";
import type { Glyphs } from "@/tui/chrome/chrome";
import { runsOf, welcomeGrid, type CellStyle } from "@/tui/chrome/welcome-grid";
import type { Theme } from "@/tui/theme/theme";
import { plain, type H, type ScreenSize } from "@/tui/app/view-kit";

interface Look {
  readonly theme: Theme;
  readonly glyphs: Glyphs;
}

// enterHintFor — what Enter does with the query: "open John 3" for a
// reference, "browse John" for a book, "open" when nothing matches yet.
export function enterHintFor(state: ReaderState): string {
  const item = state.kind === "awaiting" ? paletteItemsOf(state)[state.selectedIndex] : undefined;
  if (item?.kind === "reference") return `open ${item.label}`;
  if (item?.kind === "book") return `browse ${item.label}`;
  return "open";
}

const styleOf = (t: Theme, style: CellStyle) => {
  switch (style) {
    case "text":
      return plain;
    case "rain0":
      return t.rain[0];
    case "rain1":
      return t.rain[1];
    case "rain2":
      return t.rain[2];
    default:
      return t[style];
  }
};

export function welcomeView(
  h: H,
  look: Look,
  size: ScreenSize,
  state: ReaderState,
  translation: CurrentTranslation,
  tick: number,
) {
  const width = pageWidthFor(size.columns);
  const grid = welcomeGrid({
    width,
    rows: size.rows,
    wordmark: { text: BANNER_TEXT_LINES, gold: BANNER_GOLD_LINES },
    version: WELCOME_VERSION,
    query: state.kind === "awaiting" ? state.query : "",
    enterHint: enterHintFor(state),
    translationCode: translation.id,
    glyphs: look.glyphs,
    tick,
  });
  return h.box.style({ flexDirection: "column", alignItems: "center", flexGrow: 1 }).children(
    h.box.style({ flexDirection: "column", width }).children(
      ...grid.map((row) =>
        h.text.style(plain).children(...runsOf(row).map((run) => h.span.style(styleOf(look.theme, run.style)).children(run.text))),
      ),
    ),
  );
}
