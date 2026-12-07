import type { NextConfig } from "next";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCTION_CONNECT_SOURCE, securityHeaders } from "./server/headers";

const here = process.cwd();

// The SHA-256 of every inline script of the prerendered pages, written by
// scripts/build.mjs between its two build passes.
const hashesFile = join(here, "csp-hashes.json");
const scriptHashes: string[] = existsSync(hashesFile) ? (JSON.parse(readFileSync(hashesFile, "utf8")) as string[]) : [];

// A local run (`bun run local`) also connects to the bridge on this machine.
const local = process.env.DEMO_LOCAL === "1" && process.env.VERCEL === undefined;
const connectSources = local ? [PRODUCTION_CONNECT_SOURCE, "ws://127.0.0.1:*"] : [PRODUCTION_CONNECT_SOURCE];

const verbumVersion = (JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")) as { version: string }).version;

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // The same id in both build passes, so both write the same inline scripts.
  generateBuildId: async () => process.env.VERCEL_GIT_COMMIT_SHA ?? "local",
  env: { NEXT_PUBLIC_VERBUM_VERSION: verbumVersion },
  // The site is its own project root (the repository root holds verbum).
  outputFileTracingRoot: here,
  turbopack: { root: here },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: Object.entries(securityHeaders(connectSources, scriptHashes)).map(([key, value]) => ({ key, value })),
      },
    ];
  },
};

export default config;
