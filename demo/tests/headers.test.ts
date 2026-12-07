import { describe, it, expect } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PRODUCTION_CONNECT_SOURCE, contentSecurityPolicy, securityHeaders } from "../server/headers";

const root = join(import.meta.dir, "..");
const directives = (csp: string) =>
  Object.fromEntries(csp.split("; ").map((d) => [d.split(" ")[0]!, d.split(" ").slice(1).join(" ")]));

const sources = (dir: string): string[] =>
  readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name);
    return statSync(join(root, path)).isDirectory() ? sources(path) : /\.(ts|tsx|css|mjs)$/.test(name) ? [path] : [];
  });

describe("Content-Security-Policy", () => {
  const csp = directives(contentSecurityPolicy([PRODUCTION_CONNECT_SOURCE]));

  it("refuses everything by default", () => {
    expect(csp["default-src"]).toBe("'none'");
  });

  it("allows scripts and styles from the site only: no unsafe-inline, no eval, no nonce, no other origin", () => {
    expect(csp["script-src"]).toBe("'self'");
    expect(csp["style-src"]).toBe("'self'");
    const withHashes = contentSecurityPolicy([PRODUCTION_CONNECT_SOURCE], ["sha256-AAAA", "sha256-BBBB"]);
    expect(directives(withHashes)["script-src"]).toBe("'self' 'sha256-AAAA' 'sha256-BBBB'");
    expect(withHashes).not.toMatch(/unsafe-inline|unsafe-eval|nonce-|strict-dynamic|https?:\/\/|\*\s/);
  });

  it("connects only to the site and to the terminal of a sandbox", () => {
    expect(csp["connect-src"]).toBe("'self' wss://*.vercel.run");
  });

  it("uses no frame, and cannot be put in a frame", () => {
    expect(csp["frame-src"]).toBe("'none'");
    expect(csp["frame-ancestors"]).toBe("'none'");
    expect(csp["object-src"]).toBe("'none'");
    expect(csp["base-uri"]).toBe("'none'");
    expect(csp["form-action"]).toBe("'none'");
  });
});

describe("security headers", () => {
  const headers = securityHeaders();

  it("has the required headers", () => {
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("no-referrer");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Permissions-Policy"]).toContain("camera=()");
    expect(headers["Permissions-Policy"]).toContain("clipboard-read=()");
    expect(headers["Permissions-Policy"]).toContain("geolocation=()");
    expect(headers["Strict-Transport-Security"]).toContain("max-age=");
  });

  it("next.config.ts sends them on every path, from this one source", () => {
    const config = readFileSync(join(root, "next.config.ts"), "utf8");
    expect(config).toContain('source: "/(.*)"');
    expect(config).toContain("securityHeaders(connectSources, scriptHashes)");
    // The local bridge address is added only for a local run, never on Vercel.
    expect(config).toContain('process.env.DEMO_LOCAL === "1" && process.env.VERCEL === undefined');
  });
});

describe("the build on Vercel", () => {
  it("runs the two-pass build, so the policy always holds the hashes of the pages", () => {
    const vercel = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8")) as { buildCommand: string; framework: string };
    expect(vercel).toMatchObject({ framework: "nextjs", buildCommand: "node scripts/build.mjs" });
  });
});

describe("the site's own code", () => {
  const code = [...sources("app"), ...sources("components"), ...sources("lib")].map((path) => ({
    path,
    text: readFileSync(join(root, path), "utf8"),
  }));

  it("loads nothing from another origin: no script, style, font or image URL", () => {
    for (const { path, text } of code) {
      const urls = [...text.matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]);
      // The only URLs are plain links to the project page and names in comments.
      const loaded = urls.filter((u) => !u.startsWith("https://github.com/ivanmaierg/verbum") && !u.startsWith("https://tweakcn.com") && !u.startsWith("https://ui.shadcn.com/schema"));
      expect({ path, loaded }).toEqual({ path, loaded: [] });
      expect(text).not.toMatch(/next\/font\/google|fonts\.googleapis|@import\s+url\(/);
    }
  });

  it("has no inline script, no inline style attribute and no HTML injection", () => {
    for (const { path, text } of code) {
      expect({ path, bad: /dangerouslySetInnerHTML|<script|\sstyle=\{|next\/script/.test(text) }).toEqual({ path, bad: false });
    }
  });

  it("has no analytics, no cookie and no storage on the device", () => {
    const server = sources("server").map((path) => readFileSync(join(root, path), "utf8"));
    const all = [...code.map((c) => c.text), ...server].join("\n");
    expect(all).not.toMatch(/google-analytics|gtag|plausible|segment\.com|@vercel\/analytics|speed-insights|document\.cookie|localStorage|sessionStorage|indexedDB/i);
    expect(server.join("\n")).not.toMatch(/set-cookie|cookies\(\)/i);
  });

  it("every page is static: no page reads request data", () => {
    for (const { path, text } of code.filter((c) => c.path.startsWith("app/") && /page\.tsx|layout\.tsx/.test(c.path))) {
      expect({ path, dynamic: /cookies\(|headers\(|searchParams|force-dynamic|connection\(/.test(text) }).toEqual({ path, dynamic: false });
    }
    expect(readFileSync(join(root, "app", "page.tsx"), "utf8")).toContain('export const dynamic = "force-static"');
  });
});

// After a build (bun run build): the policy must cover every inline script
// of the prerendered pages. Skipped when the site was not built.
describe("the built pages", () => {
  const app = join(root, ".next", "server", "app");
  const built = existsSync(join(app, "index.html")) && existsSync(join(root, "csp-hashes.json"));

  it.skipIf(!built)("every inline script of the prerendered pages is in the policy, by its hash", async () => {
    const { inlineScriptHashes } = (await import("../scripts/build.mjs")) as { inlineScriptHashes: () => string[] };
    const allowed = JSON.parse(readFileSync(join(root, "csp-hashes.json"), "utf8")) as string[];
    const found = inlineScriptHashes();
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((hash) => !allowed.includes(hash))).toEqual([]);
  });

  it.skipIf(!built)("the home page is prerendered (static HTML with the screen in it)", () => {
    const html = readFileSync(join(app, "index.html"), "utf8");
    expect(html).toContain("VERBVM");
    expect(html).toContain("start a session");
    expect(html).not.toMatch(/<script[^>]*src="https?:\/\//);
  });
});
