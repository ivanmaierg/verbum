import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ACCENTS, SYSTEM_SURFACES, contrast } from "../lib/tokens";
import { siteThemeCss, tweakcnThemeCss } from "../scripts/write-theme";

const root = join(import.meta.dir, "..");

describe("the theme", () => {
  it("the accents are verbum's own (src/tui/theme/theme.ts)", () => {
    const tui = readFileSync(join(root, "..", "src", "tui", "theme", "theme.ts"), "utf8");
    for (const mode of ["light", "dark"] as const) {
      for (const [name, value] of Object.entries(ACCENTS[mode])) {
        expect({ name, inTui: tui.includes(`${name}: "${value}"`) }).toEqual({ name, inTui: true });
      }
    }
  });

  it("the two theme files are the ones the tokens write", () => {
    expect(readFileSync(join(root, "app", "theme.css"), "utf8")).toBe(siteThemeCss());
    expect(readFileSync(join(root, "theme", "verbum.tweakcn.css"), "utf8")).toBe(tweakcnThemeCss());
  });

  it("the surface and the text are the visitor's system colors, not a painted theme", () => {
    const css = siteThemeCss();
    expect(css).toContain("color-scheme: light dark;");
    expect(css).toContain("--background: Canvas;");
    expect(css).toContain("--foreground: CanvasText;");
    expect(css).toContain("@media (prefers-color-scheme: dark)");
    // No class and no script chooses the theme.
    expect(css).not.toContain(".dark");
  });

  it("the tweakcn file has concrete values in :root and .dark", () => {
    const css = tweakcnThemeCss().replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).toMatch(/:root \{[^}]*--background: #ffffff;/);
    expect(css).toMatch(/\.dark \{[^}]*--background: #121212;/);
    expect(css).not.toMatch(/Canvas|var\(/);
  });

  it("the radius is 0 and every font is the system monospace", () => {
    const css = siteThemeCss();
    expect(css).toContain("--radius: 0rem;");
    for (const font of ["--font-sans", "--font-serif", "--font-mono"]) expect(css).toMatch(new RegExp(`${font}: ui-monospace`));
  });
});

describe("contrast on the real Canvas of Chrome, Safari and Firefox", () => {
  for (const mode of ["light", "dark"] as const) {
    for (const surface of SYSTEM_SURFACES[mode]) {
      it(`${mode}, ${surface.browser} (${surface.canvas}): every text accent is at 4.5:1 or better; rules are at 3:1 or better`, () => {
        for (const name of ["dim", "gold", "lapis", "rubric", "signal", "amber"] as const) {
          const ratio = contrast(ACCENTS[mode][name], surface.canvas);
          expect({ name, ok: ratio >= 4.5, ratio: ratio.toFixed(2) }).toEqual({ name, ok: true, ratio: ratio.toFixed(2) });
        }
        expect(contrast(ACCENTS[mode].stone, surface.canvas)).toBeGreaterThanOrEqual(3);
        // The active row: the surface color on the signal color.
        expect(contrast(surface.canvas, ACCENTS[mode].signal)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe("the rules of the look (app/globals.css)", () => {
  const css = readFileSync(join(root, "app", "globals.css"), "utf8");

  it("no rounded corner, no shadow, no gradient, no hosted font", () => {
    expect(css).not.toMatch(/border-radius|box-shadow|gradient\(|@font-face|url\(/);
  });

  it("honors the system: reduced motion, more contrast, forced colors", () => {
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (prefers-contrast: more)");
    expect(css).toContain("@media (forced-colors: active)");
  });

  it("the focus is visible and is not color alone", () => {
    expect(css).toMatch(/\.row:focus-visible \{[^}]*text-decoration: underline/);
  });
});
