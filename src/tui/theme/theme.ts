// Why: the visual identity has one token set and three themes (ADR 0012).
// `terminal`, the default, takes every accent from the terminal's own 16
// colors, so verbum follows the user's setup. Fresco is for a dark terminal,
// Incunable for a light one. verbum never paints the background and never
// forces a base text color: `text` is the terminal's default foreground.
//
// Shell tokens draw structure and identity (stone, dim, gold, lapis, rubric).
// Ghost tokens mark what is alive (signal, amber). `signal` is the successor
// of the single `accent` token.

import { RGBA, TextAttributes } from "@opentui/core";
import { THEME_CHOICES, type ThemeChoice } from "@/core/protocol";

export type { ThemeChoice } from "@/core/protocol";

// The themes verbum draws. A choice of `auto` draws Fresco or Incunable.
export type ThemeName = "terminal" | PaletteTheme;

// The themes with verbum's own hex palette.
export type PaletteTheme = "fresco" | "incunable";

// The theme when neither VERBUM_THEME nor the preferences choose one.
export const DEFAULT_THEME: ThemeChoice = "terminal";

// How many colors the terminal can show. `none` is NO_COLOR or a dumb
// terminal: structure then comes from attributes and glyphs.
export type ColorDepth = "truecolor" | "ansi256" | "ansi16" | "none";

export const TOKEN_NAMES = ["stone", "dim", "gold", "lapis", "rubric", "signal", "amber"] as const;
export type TokenName = (typeof TOKEN_NAMES)[number];

// The measured hex values (design round 2). Every text color is 4.2:1 or
// better on the backgrounds tested.
export const PALETTES: Record<PaletteTheme, Record<TokenName, string>> = {
  fresco: {
    stone: "#a08e72", // rules, frames
    dim: "#978c7a", // hints, labels
    gold: "#d9b24c", // identity: wordmark end, book title, favorite star, verse numbers
    lapis: "#8eaaf5", // translation name and code
    rubric: "#e59a80", // red letter, only when the option is on
    signal: "#5fe8d2", // cursor, focus, selection, live state
    amber: "#f2a93b", // warnings, network state
  },
  incunable: {
    stone: "#857052",
    dim: "#6f634a",
    gold: "#7d5a0c",
    lapis: "#2a4b9b",
    rubric: "#a8321e",
    signal: "#00665f",
    amber: "#8f5100",
  },
};

// The terminal backgrounds the palettes were measured on.
export const TESTED_BACKGROUNDS: Record<PaletteTheme, readonly string[]> = {
  fresco: ["#1e1e1e", "#17130f"],
  incunable: ["#ffffff", "#efe6d2"],
};

type AccentName = Exclude<TokenName, "stone" | "dim">;

// The 16-color slot of every token: bright colors on a dark terminal, normal
// colors on a light one. stone and dim have no slot: they are the default
// foreground with the DIM attribute.
const ANSI16: Record<PaletteTheme, Record<AccentName, number>> = {
  fresco: { gold: 11, lapis: 12, rubric: 9, signal: 14, amber: 3 },
  incunable: { gold: 3, lapis: 4, rubric: 1, signal: 6, amber: 3 },
};

// The terminal theme: every accent is one of the six hue slots (1-6), which
// every common palette (Solarized, Gruvbox, Dracula, Nord...) keeps readable
// on its own background. The bright slots (8-15) are not used: Solarized puts
// grey tones there. Each accent has its own slot, so gold and amber never
// share a color. Red stays the rubric's; green (2) is not used, because it
// reads as "success". stone and dim are the default foreground with DIM.
export const TERMINAL_SLOTS: Record<AccentName, number> = { gold: 3, lapis: 4, rubric: 1, signal: 6, amber: 5 };

// What a token means when there is no color at all.
const NO_COLOR_ATTRIBUTES: Record<TokenName, number> = {
  stone: TextAttributes.DIM,
  dim: TextAttributes.DIM,
  gold: TextAttributes.BOLD,
  lapis: TextAttributes.NONE,
  rubric: TextAttributes.ITALIC,
  signal: TextAttributes.BOLD,
  amber: TextAttributes.BOLD,
};

// A style a view spreads into an element or a span.
export interface TokenStyle {
  readonly fg: RGBA;
  readonly attributes: number;
}

export interface Theme extends Record<TokenName, TokenStyle> {
  readonly name: ThemeName;
  readonly depth: ColorDepth;
  // Base text: the terminal's default foreground, never a fixed color.
  readonly text: TokenStyle;
  // The rain of the welcome screen: the head of a drop, then two fading
  // levels of its tail (the signal color mixed into the ground).
  readonly rain: readonly [TokenStyle, TokenStyle, TokenStyle];
  // A verse number: dimmed gold. Without colors it is DIM.
  readonly verseNumber: TokenStyle;
  // The selected row of a list: the signal color as the background. Without
  // colors it is the INVERSE attribute.
  readonly selection: { readonly fg: RGBA; readonly bg?: RGBA; readonly attributes: number };
}

const hexToInts = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// The 256-color palette's 6x6x6 cube and its grey ramp.
const CUBE_LEVELS = [0, 95, 135, 175, 215, 255];

// nearestAnsi256 — the slot (16-255) closest to `hex`.
export function nearestAnsi256(hex: string): number {
  const [r, g, b] = hexToInts(hex);
  const level = (v: number) =>
    CUBE_LEVELS.reduce((best, l, i) => (Math.abs(l - v) < Math.abs(CUBE_LEVELS[best]! - v) ? i : best), 0);
  const [ri, gi, bi] = [level(r), level(g), level(b)];
  const cube = { slot: 16 + 36 * ri + 6 * gi + bi, rgb: [CUBE_LEVELS[ri]!, CUBE_LEVELS[gi]!, CUBE_LEVELS[bi]!] };
  const greyIndex = Math.max(0, Math.min(23, Math.round(((r + g + b) / 3 - 8) / 10)));
  const greyValue = 8 + 10 * greyIndex;
  const grey = { slot: 232 + greyIndex, rgb: [greyValue, greyValue, greyValue] };
  const distance = (c: { rgb: number[] }) => (c.rgb[0]! - r) ** 2 + (c.rgb[1]! - g) ** 2 + (c.rgb[2]! - b) ** 2;
  return distance(grey) < distance(cube) ? grey.slot : cube.slot;
}

// contrastRatio — WCAG 2 contrast between two hex colors (1 to 21).
export function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = hexToInts(hex).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const DEFAULT_FG = RGBA.defaultForeground();

const DIMMED_TEXT: TokenStyle = { fg: DEFAULT_FG, attributes: TextAttributes.DIM };

// The terminal theme's token: its slot at every color depth, or the
// attributes alone without colors.
function terminalTokenStyle(depth: ColorDepth, token: TokenName): TokenStyle {
  if (depth === "none") return { fg: DEFAULT_FG, attributes: NO_COLOR_ATTRIBUTES[token] };
  if (token === "stone" || token === "dim") return DIMMED_TEXT;
  return { fg: RGBA.fromIndex(TERMINAL_SLOTS[token]), attributes: TextAttributes.NONE };
}

function tokenStyle(name: ThemeName, depth: ColorDepth, token: TokenName): TokenStyle {
  if (name === "terminal") return terminalTokenStyle(depth, token);
  const hex = PALETTES[name][token];
  switch (depth) {
    case "truecolor":
      return { fg: RGBA.fromHex(hex), attributes: TextAttributes.NONE };
    case "ansi256":
      return { fg: RGBA.fromIndex(nearestAnsi256(hex), hex), attributes: TextAttributes.NONE };
    case "ansi16":
      return token === "stone" || token === "dim"
        ? DIMMED_TEXT
        : { fg: RGBA.fromIndex(ANSI16[name][token], hex), attributes: TextAttributes.NONE };
    case "none":
      return { fg: DEFAULT_FG, attributes: NO_COLOR_ATTRIBUTES[token] };
  }
}

// The selected row of a list: the signal color as its background, the text in
// the color of the terminal's background (the mock's `.sel`). verbum does not
// know that color, so it uses the background the theme was measured on: dark
// for Fresco, light for Incunable. With 16 or 256 colors it is black or
// white. Without colors it is the INVERSE attribute.
//
// The terminal theme knows no hex at all: its selected row is reverse video,
// so the terminal draws the signal slot behind text in its own background
// color, whatever the palette. OpenTUI swaps fg and bg of an INVERSE cell
// and then sends the reverse attribute: the cell goes out as the signal slot
// on the default background, reversed. A bg left unset would come out as the
// signal slot too, and the text would vanish (seen in tmux).
function selectionStyle(name: ThemeName, depth: ColorDepth, signal: TokenStyle): Theme["selection"] {
  if (depth === "none") return { fg: DEFAULT_FG, attributes: TextAttributes.INVERSE };
  if (name === "terminal") return { fg: DEFAULT_FG, bg: signal.fg, attributes: TextAttributes.INVERSE };
  const ground = TESTED_BACKGROUNDS[name][0]!;
  const fg =
    depth === "truecolor" ? RGBA.fromHex(ground) : RGBA.fromIndex(name === "fresco" ? 0 : 15, ground);
  return { fg, bg: signal.fg, attributes: TextAttributes.NONE };
}

// mixHex — `a` mixed into `b`: `share` of a, the rest of b (CSS color-mix in sRGB).
export function mixHex(a: string, b: string, share: number): string {
  const [ar, ag, ab] = hexToInts(a);
  const [br, bg, bb] = hexToInts(b);
  const channel = (x: number, y: number) => Math.round(x * share + y * (1 - share)).toString(16).padStart(2, "0");
  return `#${channel(ar, br)}${channel(ag, bg)}${channel(ab, bb)}`;
}

// The rain: the signal color, then 55% and 26% of it over the ground the
// theme was measured on (the mock's .g2 and .g3). With 16 colors, and in the
// terminal theme, the tail is the signal slot with DIM; without colors the
// head is BOLD and the tail DIM.
function rainStyles(name: ThemeName, depth: ColorDepth, signal: TokenStyle): Theme["rain"] {
  if (depth === "none") {
    return [
      { fg: DEFAULT_FG, attributes: TextAttributes.BOLD },
      { fg: DEFAULT_FG, attributes: TextAttributes.NONE },
      { fg: DEFAULT_FG, attributes: TextAttributes.DIM },
    ];
  }
  if (name === "terminal" || depth === "ansi16") {
    const dimmed = { fg: signal.fg, attributes: TextAttributes.DIM };
    return [signal, dimmed, dimmed];
  }
  const ground = TESTED_BACKGROUNDS[name][0]!;
  const tail = [0.55, 0.26].map((share) => mixHex(PALETTES[name].signal, ground, share)) as [string, string];
  return depth === "truecolor"
    ? [signal, { fg: RGBA.fromHex(tail[0]), attributes: TextAttributes.NONE }, { fg: RGBA.fromHex(tail[1]), attributes: TextAttributes.NONE }]
    : [
        signal,
        { fg: RGBA.fromIndex(nearestAnsi256(tail[0]), tail[0]), attributes: TextAttributes.NONE },
        { fg: RGBA.fromIndex(nearestAnsi256(tail[1]), tail[1]), attributes: TextAttributes.NONE },
      ];
}

function buildTheme(name: ThemeName, depth: ColorDepth): Theme {
  const tokens = Object.fromEntries(TOKEN_NAMES.map((t) => [t, tokenStyle(name, depth, t)])) as Record<
    TokenName,
    TokenStyle
  >;
  const selection = selectionStyle(name, depth, tokens.signal);
  return {
    name,
    depth,
    text: { fg: DEFAULT_FG, attributes: TextAttributes.NONE },
    verseNumber: depth === "none" ? tokens.dim : { fg: tokens.gold.fg, attributes: TextAttributes.DIM },
    rain: rainStyles(name, depth, tokens.signal),
    selection,
    ...tokens,
  };
}

const built = new Map<string, Theme>();

// themeFor — the theme for a terminal: built once per name and depth.
export function themeFor(name: ThemeName, depth: ColorDepth): Theme {
  const key = `${name}/${depth}`;
  const cached = built.get(key);
  if (cached !== undefined) return cached;
  const theme = buildTheme(name, depth);
  built.set(key, theme);
  return theme;
}

const dimmedOf = new WeakMap<Theme, Theme>();

// dimmedTheme — the same theme with every token replaced by dim: the look of
// the page behind an overlay.
export function dimmedTheme(theme: Theme): Theme {
  const cached = dimmedOf.get(theme);
  if (cached !== undefined) return cached;
  const dim = theme.dim;
  const dimmed: Theme = {
    ...theme,
    ...(Object.fromEntries(TOKEN_NAMES.map((token) => [token, dim])) as Record<TokenName, TokenStyle>),
    text: dim,
    verseNumber: dim,
    rain: [dim, dim, dim],
    selection: dim,
  };
  dimmedOf.set(theme, dimmed);
  return dimmed;
}

// themeChoiceOf — the theme that `text` names (any case), or undefined when
// it names none.
export function themeChoiceOf(text: string | undefined): ThemeChoice | undefined {
  const name = text?.toLowerCase();
  return THEME_CHOICES.find((choice) => choice === name);
}

// themeChoiceFor — the theme to start with: VERBUM_THEME (`env`) wins, then
// the saved choice, then the terminal theme. A VERBUM_THEME value that is not
// a theme is ignored.
export function themeChoiceFor(input: { env?: string | undefined; saved?: ThemeChoice | undefined }): ThemeChoice {
  return themeChoiceOf(input.env) ?? input.saved ?? DEFAULT_THEME;
}

export type TerminalMode = "dark" | "light" | null;

// themeNameFor — the theme a choice draws. `auto` is Fresco for a dark
// terminal and Incunable for a light one; a terminal that does not report its
// mode gets Fresco. Every other choice is its own theme.
export function themeNameFor(choice: ThemeChoice, mode: TerminalMode): ThemeName {
  if (choice !== "auto") return choice;
  return mode === "light" ? "incunable" : "fresco";
}

// colorDepthFor — the colors the terminal shows, from its environment.
// NO_COLOR with any non-empty value turns colors off (https://no-color.org).
export function colorDepthFor(env: Record<string, string | undefined>): ColorDepth {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return "none";
  const term = env.TERM ?? "";
  if (term === "dumb") return "none";
  const colorterm = (env.COLORTERM ?? "").toLowerCase();
  if (colorterm === "truecolor" || colorterm === "24bit") return "truecolor";
  if (term.includes("256color")) return "ansi256";
  return "ansi16";
}
