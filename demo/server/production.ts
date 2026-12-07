// The wiring of the functions on Vercel. Every setting comes from the
// environment of the Vercel project; the repository holds no secret.
//
//   DEMO_SECRET           the server secret (address hash key, internal key). 32+ characters.
//   DEMO_SNAPSHOT_ID      the sandbox snapshot with verbum.
//   KV_REST_API_URL       \ set by the Upstash Redis integration
//   KV_REST_API_TOKEN     / (or UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN)
//   VERCEL, VERCEL_ENV, VERCEL_URL, VERCEL_PROJECT_PRODUCTION_URL   set by Vercel
//
// When a setting is missing the functions answer 503: the demo is closed,
// never half open.

import type { BibleDeps } from "./bible";
import { BRIDGE_PATH, SANDBOX_HOST_SUFFIX } from "./config";
import type { SessionDeps } from "./session";
import { upstashStore, type Store } from "./store";
import { vercelSandboxProvider } from "./vercel-sandbox";

type Env = Record<string, string | undefined>;

export class NotConfigured extends Error {}

const need = (env: Env, ...names: string[]): string => {
  for (const name of names) {
    const value = env[name];
    if (value !== undefined && value !== "") return value;
  }
  throw new NotConfigured(`missing setting: ${names.join(" or ")}`);
};

// publicHost — the host visitors and sandboxes reach: the production domain
// in production, the deployment's own address otherwise.
export function publicHost(env: Env): string {
  return env.VERCEL_ENV === "production" ? need(env, "VERCEL_PROJECT_PRODUCTION_URL") : need(env, "VERCEL_URL");
}

// isSandboxUrl — a wss address on the sandbox domain, default port, the
// bridge path.
export function isSandboxUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "wss:" &&
      parsed.port === "" &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.hostname.endsWith(SANDBOX_HOST_SUFFIX) &&
      parsed.pathname === BRIDGE_PATH &&
      parsed.search === ""
    );
  } catch {
    return false;
  }
}

function secretOf(env: Env): string {
  const secret = need(env, "DEMO_SECRET");
  if (secret.length < 32) throw new NotConfigured("DEMO_SECRET is too short");
  return secret;
}

const storeOf = (env: Env): Store =>
  upstashStore(need(env, "KV_REST_API_URL", "UPSTASH_REDIS_REST_URL"), need(env, "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN"));

export function sessionDeps(env: Env = process.env): SessionDeps {
  return {
    store: storeOf(env),
    sandboxes: vercelSandboxProvider(need(env, "DEMO_SNAPSHOT_ID")),
    secret: secretOf(env),
    onVercel: true,
    publicHost: publicHost(env),
    isSandboxUrl,
    // The log holds the reason of a failure, never an address or a credential.
    log: (message) => console.error(message),
  };
}

export function bibleDeps(env: Env = process.env): BibleDeps {
  return { store: storeOf(env), secret: secretOf(env), onVercel: true, selfOrigin: `https://${publicHost(env)}` };
}

// guarded — runs a handler; a missing setting or an unexpected error is a
// plain 503 (the details go to the log, not to the visitor).
export async function guarded(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    console.error(error instanceof NotConfigured ? `demo: ${error.message}` : "demo: unexpected error");
    return new Response(JSON.stringify({ error: "unavailable", message: "The demo is not available right now." }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
}
