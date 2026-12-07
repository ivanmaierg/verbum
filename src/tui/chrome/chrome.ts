// Why: the reading chrome is two lines of text around the page: the frieze
// above it (where you are, in Latin) and the HUD below it (the live state,
// in English). Their layout is pure, so it is tested without a terminal.

import type { ChapterSource } from "@/domain/passage";
import { displayNameFor } from "@/domain/book-suggestions";
import { displayWidth, fitHints, truncateWidth } from "@/tui/reader/display-width";
import { latinBookName, toRoman } from "@/tui/chrome/latin";

// ─── Glyphs ───────────────────────────────────────────────────────────────────

// The glyphs the identity uses. The rich set is the design's. Some of its
// glyphs (☞ ☜ ★ ✦ ⇥) have an ambiguous width in East Asian terminals, and a
// console font may not have them, so every one has a plain fallback.
export interface Glyphs {
  readonly manicule: string; // the focus pointer
  readonly maniculeLeft: string; // its mirror, for the loading animation
  readonly star: string; // a favorite
  readonly motif: string; // the ✦ of the identity
  readonly tab: string; // the Tab key in a hint
  readonly warning: string;
  readonly memory: string; // cache tiers
  readonly disk: string;
  readonly network: string;
  // The letters that fall at the sides of the welcome screen.
  readonly rain: string;
}

export type GlyphMode = "rich" | "plain";

export const GLYPHS: Record<GlyphMode, Glyphs> = {
  rich: {
    manicule: "☞",
    maniculeLeft: "☜",
    star: "★",
    motif: "✦",
    tab: "⇥",
    warning: "⚠",
    memory: "◆",
    disk: "◇",
    network: "○",
    // John 1:1 in Greek capitals: ΕΝ ΑΡΧΗ ΗΝ Ο ΛΟΓΟΣ, ΚΑΙ Ο ΛΟΓΟΣ ΗΝ ΠΡΟΣ ΤΟΝ ΘΕΟΝ.
    rain: "ΕΝΑΡΧΗΗΝΟΛΟΓΟΣΚΑΙΟΛΟΓΟΣΗΝΠΡΟΣΤΟΝΘΕΟΝ",
  },
  plain: {
    manicule: "▶",
    maniculeLeft: "◀",
    star: "*",
    motif: "+",
    tab: "Tab",
    warning: "!",
    memory: "#",
    disk: "=",
    network: "o",
    // The same verse in Latin capitals (Greek letters have an ambiguous width
    // in East Asian terminals): IN PRINCIPIO ERAT VERBVM, ET VERBVM ERAT APVD DEVM.
    rain: "INPRINCIPIOERATVERBVMETVERBVMERATAPVDDEVM",
  },
};

// glyphModeFor — VERBUM_GLYPHS=plain|rich chooses the set. Without it, the
// Linux console and a dumb terminal get the plain set (their fonts lack the
// dingbats); every other terminal gets the rich one.
export function glyphModeFor(env: Record<string, string | undefined>): GlyphMode {
  const choice = env.VERBUM_GLYPHS?.toLowerCase();
  if (choice === "plain" || choice === "rich") return choice;
  return env.TERM === "linux" || env.TERM === "dumb" ? "plain" : "rich";
}

// ─── Frieze ───────────────────────────────────────────────────────────────────

// friezeTitle — "IOANNES · III": the Latin book name and the chapter as a
// Roman numeral. A book with no Latin name shows `ownName` (the name the
// translation or verbum gives it).
export function friezeTitle(book: string, chapter: number, ownName: string = displayNameFor(book)): string {
  return `${latinBookName(book, ownName)} · ${toRoman(chapter)}`;
}

export interface FriezeLayout {
  readonly left: string;
  readonly gapLeft: string;
  readonly center: string;
  readonly gapRight: string;
  readonly right: string;
}

const MIN_GAP = 2;

// friezeLayout — the frieze as five strings that fill `width` columns: the
// title at the left (one column in), the genre centred on the line, the
// translation name at the right (one column in). When they do not fit, the
// genre is dropped first (it is the least needed), then the translation name
// is cut, then the title is cut. The title is never dropped: it says where
// the reader is.
export function friezeLayout(
  title: string,
  genre: string,
  translation: string,
  width: number,
  // "centre": the centre is the loading animation, which must stay; the
  // translation name is then cut or dropped to make room for it.
  keep: "translation" | "centre" = "translation",
): FriezeLayout {
  const space = (n: number) => " ".repeat(Math.max(0, n));
  const inner = Math.max(0, width - 2);
  const left = truncateWidth(title, inner);
  const leftWidth = displayWidth(left);
  // The genre is centred on the whole line, as in the mock.
  const genreWidth = displayWidth(genre);
  const genreStart = Math.floor((width - genreWidth) / 2);
  const genreFits = genreWidth > 0 && genreStart >= 1 + leftWidth + MIN_GAP;
  if (genreFits) {
    // The genre stays only when the whole translation name fits after it.
    const room = width - (genreStart + genreWidth) - MIN_GAP - 1;
    if (displayWidth(translation) <= room || keep === "centre") {
      const right = room >= 4 ? truncateWidth(translation, room) : "";
      return {
        left: " " + left,
        gapLeft: space(genreStart - 1 - leftWidth),
        center: genre,
        gapRight: space(width - (genreStart + genreWidth) - displayWidth(right) - 1),
        right: right + " ",
      };
    }
  }
  // No genre: the title and as much of the translation name as fits.
  const room = inner - leftWidth - MIN_GAP;
  const right = room >= 4 ? truncateWidth(translation, room) : "";
  return {
    left: " " + left,
    gapLeft: space(width - 2 - leftWidth - displayWidth(right)),
    center: "",
    gapRight: "",
    right: right + " ",
  };
}

// ─── HUD ──────────────────────────────────────────────────────────────────────

// positionCode — "JHN·03·016": book, chapter (2 digits, 3 for a long book)
// and verse (3 digits). Without a verse it stops at the chapter.
export function positionCode(book: string, chapter: number, verse?: number): string {
  const head = `${book}·${String(chapter).padStart(2, "0")}`;
  return verse === undefined ? head : `${head}·${String(verse).padStart(3, "0")}`;
}

// tierOf — the cache tier of a chapter: its glyph and its short label.
export function tierOf(
  source: ChapterSource | undefined,
  glyphs: Glyphs,
): { readonly glyph: string; readonly label: string } | undefined {
  switch (source) {
    case "memory":
      return { glyph: glyphs.memory, label: "mem" };
    case "disk":
      return { glyph: glyphs.disk, label: "disk" };
    case "network":
      return { glyph: glyphs.network, label: "net" };
    default:
      return undefined;
  }
}

export const HUD_HINT_SEPARATOR = "  ";

// hudLayout — the gap and the key hints that follow the HUD's state segments
// (`leftWidth` columns, counted by the view). The hints sit at the right, one
// column in; hints that do not fit are dropped from the left.
export function hudLayout(input: { leftWidth: number; hints: readonly string[]; width: number }): {
  readonly gap: string;
  readonly hints: string;
} {
  const room = input.width - input.leftWidth - MIN_GAP - 1;
  const fitted = room > 0 ? fitHints(input.hints, room, HUD_HINT_SEPARATOR) : "";
  // Not even the last hint fits ("loading King James Version" in a narrow
  // terminal): it is cut, not dropped, when there is room to read it.
  const last = input.hints[input.hints.length - 1];
  const hints = fitted === "" && last !== undefined && room >= 10 ? truncateWidth(last, room) : fitted;
  return { gap: " ".repeat(Math.max(0, input.width - input.leftWidth - displayWidth(hints) - 1)), hints };
}
