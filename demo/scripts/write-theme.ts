// Writes the two forms of the theme from lib/tokens.ts:
//   app/theme.css              the CSS variables the site uses (system colors as keywords)
//   theme/verbum.tweakcn.css   the same theme with concrete values, for tweakcn
// Run it after a change to the tokens:  bun run theme
// tests/design.test.ts fails when a file and the tokens differ.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ACCENTS, ACCENT_NAMES, FONT_MONO, SYSTEM_SURFACES, shadcnTokens } from "../lib/tokens";

const block = (selector: string, vars: Record<string, string>, indent = "") =>
  `${indent}${selector} {\n${Object.entries(vars)
    .map(([k, v]) => `${indent}  --${k}: ${v};`)
    .join("\n")}\n${indent}}`;

const accentVars = (mode: "light" | "dark") => Object.fromEntries(ACCENT_NAMES.map((n) => [n, ACCENTS[mode][n]]));
const accentRefs = Object.fromEntries(ACCENT_NAMES.map((n) => [n, `var(--${n})`])) as Record<(typeof ACCENT_NAMES)[number], string>;
const fonts = { "font-sans": FONT_MONO, "font-serif": FONT_MONO, "font-mono": FONT_MONO, radius: "0rem" };

// The site: the surface and the text are the visitor's system colors; the
// accents follow prefers-color-scheme. No class, no script: a static page
// has the right colors from its first paint.
export const siteThemeCss = () =>
  [
    "/* Written by scripts/write-theme.ts from lib/tokens.ts. Do not edit. */",
    block(":root", {
      "color-scheme": "light dark",
      ...accentVars("light"),
      ...shadcnTokens({ canvas: "Canvas", text: "CanvasText" }, accentRefs),
      ...fonts,
    }).replace("--color-scheme", "color-scheme"),
    `@media (prefers-color-scheme: dark) {\n${block(":root", accentVars("dark"), "  ")}\n}`,
    "",
  ].join("\n\n");

// tweakcn: `:root` is light, `.dark` is dark, every value concrete. Canvas
// and CanvasText are Chrome's values here; the site itself keeps the keywords.
export const tweakcnThemeCss = () => {
  const of = (mode: "light" | "dark") => ({
    ...shadcnTokens(SYSTEM_SURFACES[mode][0]!, ACCENTS[mode]),
    ...fonts,
  });
  return [
    "/* verbum demo theme for tweakcn (https://tweakcn.com): Import > paste this file.",
    "   Written by scripts/write-theme.ts from lib/tokens.ts.",
    "   background and foreground are placeholders (Chrome's Canvas and CanvasText):",
    "   the site uses the visitor's system colors for them. See DESIGN.md. */",
    block(":root", of("light")),
    block(".dark", of("dark")),
    "",
  ].join("\n\n");
};

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  writeFileSync(join(root, "app", "theme.css"), siteThemeCss());
  writeFileSync(join(root, "theme", "verbum.tweakcn.css"), tweakcnThemeCss());
}
