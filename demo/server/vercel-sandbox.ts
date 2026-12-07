// The sandbox provider for production: Vercel Sandbox. Everything about the
// sandbox is fixed here. The only inputs are the four fields of SandboxSpec,
// which the session function builds itself.
//
// Not run in Part 1 (no Vercel account yet). The open points to verify on a
// real sandbox are listed in docs/demo-security.md.

import {
  BRIDGE_PATH,
  BRIDGE_PORT,
  SANDBOX_BRIDGE,
  SANDBOX_CACHE_DIR,
  SANDBOX_CONFIG_DIR,
  SANDBOX_USER,
  SANDBOX_VCPUS,
  SANDBOX_VERBUM,
  SESSION_SECONDS,
} from "./config";
import type { SandboxProvider } from "./sandbox";

// isGone — the platform says the sandbox does not exist any more (HTTP 404
// or 410 from the API).
export function isGone(error: unknown): boolean {
  const status = (error as { response?: { status?: unknown } } | null)?.response?.status;
  return status === 404 || status === 410;
}

// `snapshotId` names the snapshot that holds the verbum binary, the bridge
// binary, a synced translation and the unprivileged user (see
// sandbox/build-snapshot.ts). It comes from the project's environment.
export function vercelSandboxProvider(snapshotId: string): SandboxProvider {
  // The SDK is loaded when a sandbox is needed, not when this module is read
  // (the tests read this module and never talk to Vercel).
  const sdk = () => import("@vercel/sandbox");
  return {
    async start(spec) {
      const { Sandbox } = await sdk();
      const sandbox = await Sandbox.create({
        source: { type: "snapshot", snapshotId },
        ports: [BRIDGE_PORT],
        // The hard time limit: the platform stops the sandbox after 10 minutes.
        timeout: SESSION_SECONDS * 1000,
        resources: { vcpus: SANDBOX_VCPUS },
        // Egress: our own domain only (the Bible API proxy). No other
        // domain, no address range.
        networkPolicy: { allow: [spec.egressHost] },
        // Nothing of a session is kept: no snapshot when it stops.
        persistent: false,
      });
      try {
        // The bridge runs as the unprivileged user, started directly (no
        // shell). Its environment holds no secret: a hash, two URLs of this
        // site and paths.
        await sandbox.asUser(SANDBOX_USER).runCommand({
          cmd: SANDBOX_BRIDGE,
          detached: true,
          timeoutMs: SESSION_SECONDS * 1000,
          env: {
            BRIDGE_PORT: String(BRIDGE_PORT),
            BRIDGE_TOKEN_SHA256: spec.tokenSha256,
            BRIDGE_PROGRAM: SANDBOX_VERBUM,
            BRIDGE_MAX_SECONDS: String(SESSION_SECONDS),
            BRIDGE_ALLOWED_ORIGIN: spec.allowedOrigin,
            VERBUM_API_BASE_URL: spec.apiBaseUrl,
            VERBUM_CACHE_DIR: SANDBOX_CACHE_DIR,
            VERBUM_CONFIG_DIR: SANDBOX_CONFIG_DIR,
            ...(spec.reducedMotion ? { VERBUM_NO_MOTION: "1" } : {}),
          },
        });
        const address = new URL(sandbox.domain(BRIDGE_PORT));
        return { id: sandbox.name, url: `wss://${address.host}${BRIDGE_PATH}` };
      } catch (error) {
        await sandbox.stop().catch(() => {});
        throw error;
      }
    },
    async stop(id) {
      const { Sandbox } = await sdk();
      // A sandbox that is gone is stopped: it ended at its time limit, or it
      // was stopped before. Only an error that leaves it running is thrown.
      try {
        const sandbox = await Sandbox.get({ name: id });
        await sandbox.stop();
        // A session leaves nothing behind. A failed delete leaves a stopped
        // sandbox, which is not an error for the caller.
        await sandbox.delete().catch(() => {});
      } catch (error) {
        if (!isGone(error)) throw error;
      }
    },
  };
}
