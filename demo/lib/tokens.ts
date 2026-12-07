// The design tokens of the site. They are verbum's own (ADR 0012, the Shell
// and Ghost identity; src/tui/theme/theme.ts): the site looks like the
// terminal because it uses the same values.
//
// The surface and the text are not tokens with a value. Like verbum in a
// terminal, the site does not paint a background and does not choose a text
// color: it uses the visitor's system colors (CSS `Canvas` and `CanvasText`).
// Only the accents are fixed, with one set for light and one for dark.

export const ACCENT_NAMES = ["stone", "dim", "gold", "lapis", "rubric", "signal", "amber"] as const;
export type AccentName = (typeof ACCENT_NAMES)[number];

export const ACCENTS: Record<"light" | "dark", Record<AccentName, string>> = {
  // Incunable
  light: {
    stone: "#857052", // rules, frames
    dim: "#6f634a", // hints, labels
    gold: "#7d5a0c", // identity: the wordmark, titles
    lapis: "#2a4b9b", // translation name and code
    rubric: "#a8321e", // errors (the red letter in the TUI)
    signal: "#00665f", // everything alive: focus, the active row, a running session
    amber: "#8f5100", // warnings
  },
  // Fresco
  dark: {
    stone: "#a08e72",
    dim: "#978c7a",
    gold: "#d9b24c",
    lapis: "#8eaaf5",
    rubric: "#e59a80",
    signal: "#5fe8d2",
    amber: "#f2a93b",
  },
};

// The `Canvas` and `CanvasText` colors of the three browser engines, read
// from their default stylesheets (December 2026). They are here for two
// uses only: the contrast test, and the tweakcn theme file (tweakcn needs a
// concrete value where the site uses a keyword).
export const SYSTEM_SURFACES: Record<"light" | "dark", ReadonlyArray<{ browser: string; canvas: string; text: string }>> = {
  light: [
    { browser: "Chrome", canvas: "#ffffff", text: "#000000" },
    { browser: "Safari", canvas: "#ffffff", text: "#000000" },
    { browser: "Firefox", canvas: "#ffffff", text: "#000000" },
  ],
  dark: [
    { browser: "Chrome", canvas: "#121212", text: "#ffffff" },
    { browser: "Safari", canvas: "#1e1e1e", text: "#ffffff" },
    { browser: "Firefox", canvas: "#1c1b22", text: "#fbfbfe" },
  ],
};

// The shadcn tokens, as CSS values. `accents` is the CSS variable prefix of
// the accent set in use.
export function shadcnTokens(surface: { canvas: string; text: string }, a: Record<AccentName, string>): Record<string, string> {
  return {
    background: surface.canvas,
    foreground: surface.text,
    card: surface.canvas,
    "card-foreground": surface.text,
    popover: surface.canvas,
    "popover-foreground": surface.text,
    primary: a.gold,
    "primary-foreground": surface.canvas,
    secondary: surface.canvas,
    "secondary-foreground": surface.text,
    muted: surface.canvas,
    "muted-foreground": a.dim,
    accent: a.signal,
    "accent-foreground": surface.canvas,
    destructive: a.rubric,
    border: a.stone,
    input: a.stone,
    ring: a.signal,
    "chart-1": a.gold,
    "chart-2": a.lapis,
    "chart-3": a.signal,
    "chart-4": a.rubric,
    "chart-5": a.amber,
  };
}

export const FONT_MONO =
  'ui-monospace, "SF Mono", SFMono-Regular, Menlo, "Cascadia Mono", Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace';

// contrast — the WCAG contrast ratio of two #rrggbb colors.
export function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
