// What the route handlers run with: the production wiring on Vercel, or the
// local wiring for `bun run local` (DEMO_LOCAL=1). The local wiring is
// refused on Vercel, whatever the environment says.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BibleDeps } from "./bible";
import { localSandboxProvider } from "./local-sandbox";
import { NotConfigured, bibleDeps, guarded, sessionDeps } from "./production";
import type { SessionDeps } from "./session";
import { memoryStore } from "./store";

export { guarded };

const isLocal = () => process.env.DEMO_LOCAL === "1" && process.env.VERCEL === undefined;

interface LocalWiring {
  readonly sessions: SessionDeps;
  readonly bible: BibleDeps;
}

// One wiring for the whole local process (every route handler shares the
// store in memory).
const slot = globalThis as { __verbumDemoLocal?: LocalWiring };

function localWiring(): LocalWiring {
  if (slot.__verbumDemoLocal !== undefined) return slot.__verbumDemoLocal;
  const program = process.env.DEMO_VERBUM_BIN;
  if (program === undefined || !existsSync(program)) {
    throw new NotConfigured("DEMO_VERBUM_BIN must name a verbum binary for a local run");
  }
  const scratch = process.env.DEMO_SCRATCH_DIR ?? mkdtempSync(join(tmpdir(), "verbum-demo-local-"));
  const cacheDir = join(scratch, "cache");
  const configDir = join(scratch, "config");
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(configDir, { recursive: true });
  const port = process.env.PORT ?? "3000";
  const host = `localhost:${port}`;
  const store = memoryStore();
  const secret = randomBytes(32).toString("base64url");
  slot.__verbumDemoLocal = {
    sessions: {
      store,
      sandboxes: localSandboxProvider({
        program,
        cacheDir,
        configDir,
        siteDir: process.cwd(),
        sessionSeconds: Number(process.env.DEMO_SESSION_SECONDS ?? 600),
      }),
      secret,
      onVercel: false,
      publicHost: host,
      isSandboxUrl: (url) => /^ws:\/\/127\.0\.0\.1:\d+\/term$/.test(url),
      log: (message) => console.error(message),
    },
    bible: { store, secret, onVercel: false, selfOrigin: `http://${host}` },
  };
  return slot.__verbumDemoLocal;
}

export async function runtimeSessionDeps(): Promise<SessionDeps> {
  return isLocal() ? localWiring().sessions : sessionDeps();
}

export async function runtimeBibleDeps(): Promise<BibleDeps> {
  return isLocal() ? localWiring().bible : bibleDeps();
}
