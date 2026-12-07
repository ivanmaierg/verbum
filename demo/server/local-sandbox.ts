// The sandbox provider for a local run (`bun run local`): no sandbox, the
// bridge runs as a process on this machine. It proves the terminal path
// (page, session function, bridge, verbum) without Vercel. It is not
// isolation: the local server listens on 127.0.0.1 only.

import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { BRIDGE_PATH, SESSION_SECONDS } from "./config";
import type { SandboxProvider } from "./sandbox";

export interface LocalSandboxOptions {
  // The verbum binary to run.
  readonly program: string;
  // The directories verbum uses for its cache and its preferences.
  readonly cacheDir: string;
  readonly configDir: string;
  // The folder of the site (it holds sandbox/bridge.ts).
  readonly siteDir: string;
  readonly sessionSeconds?: number;
}

export function localSandboxProvider(options: LocalSandboxOptions): SandboxProvider {
  const running = new Map<string, ChildProcess>();
  let n = 0;
  return {
    start(spec) {
      return new Promise((resolve, reject) => {
        // The bridge is a Bun program (it uses Bun's terminal support).
        const env: Record<string, string> = {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          HOME: options.configDir,
          BRIDGE_PORT: "0",
          BRIDGE_HOSTNAME: "127.0.0.1",
          BRIDGE_TOKEN_SHA256: spec.tokenSha256,
          BRIDGE_PROGRAM: options.program,
          BRIDGE_MAX_SECONDS: String(options.sessionSeconds ?? SESSION_SECONDS),
          BRIDGE_ALLOWED_ORIGIN: spec.allowedOrigin,
          VERBUM_CACHE_DIR: options.cacheDir,
          VERBUM_CONFIG_DIR: options.configDir,
          ...(spec.reducedMotion ? { VERBUM_NO_MOTION: "1" } : {}),
        };
        const proc: ChildProcess = spawn("bun", ["run", join(options.siteDir, "sandbox", "bridge.ts")], {
          // The same variables the sandbox gets. VERBUM_API_BASE_URL is left
          // out: the local server is plain http, and verbum accepts only
          // https, so a local session reads the public API directly.
          env: env as NodeJS.ProcessEnv,
          stdio: ["ignore", "pipe", "inherit"],
        });
        const id = `local-${++n}`;
        let text = "";
        const timer = setTimeout(() => {
          proc.kill();
          reject(new Error("the bridge did not start"));
        }, 10_000);
        // The bridge prints its port on its first line.
        proc.stdout?.on("data", (chunk: Buffer) => {
          text += chunk.toString();
          const port = /listening on (\d+)/.exec(text);
          if (port !== null) {
            clearTimeout(timer);
            running.set(id, proc);
            resolve({ id, url: `ws://127.0.0.1:${port[1]}${BRIDGE_PATH}` });
          }
        });
        proc.on("exit", () => {
          clearTimeout(timer);
          running.delete(id);
          reject(new Error("the bridge exited"));
        });
        proc.on("error", (error: Error) => {
          clearTimeout(timer);
          reject(error);
        });
      });
    },
    async stop(id) {
      running.get(id)?.kill();
      running.delete(id);
    },
  };
}
