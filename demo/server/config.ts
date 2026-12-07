// Every limit of the demo, in one place. No request can change a value here:
// the session function reads nothing from the request that chooses the image,
// the command, the time limit or the size of the sandbox.

// A session.
export const SESSION_SECONDS = 600; // the hard time limit: 10 minutes
export const SANDBOX_VCPUS = 1; // 2 GB of memory
export const BRIDGE_PORT = 7681;
export const BRIDGE_PATH = "/term";

// Limits per person (Ivan's rule) and for the whole site.
export const DAY_SECONDS = 24 * 60 * 60;
export const MAX_SESSIONS_PER_ADDRESS_PER_DAY = 5;
export const MAX_ACTIVE_SESSIONS_PER_ADDRESS = 1;
// The Hobby plan allows 10 sandboxes at once; the demo stays at half.
export const MAX_ACTIVE_SESSIONS = 5;
// The Hobby plan includes, per month: 5 h of active CPU, 420 GB-hours of
// memory, 5,000 creations. A session holds 2 GB for at most 10 minutes
// (0.33 GB-hours). 30 sessions a day is at most 900 a month: 300 GB-hours of
// memory and, at about 15 seconds of active CPU each, under 4 hours of CPU.
export const MAX_SESSIONS_PER_DAY = 30;

// The Bible API proxy. A reader opens a chapter every few seconds at most;
// verbum then warms two neighbors. The burst covers that, not a held key.
export const PROXY_BURST = { windowSeconds: 10, max: 12 } as const;
export const PROXY_SUSTAINED = { windowSeconds: 60, max: 40 } as const;
// The address the proxy sees is the sandbox's, not the visitor's. Sandboxes
// may share an egress address (to verify in Part 2), so the limit of one
// address is the limit of every session that can run at once.
export const PROXY_ADDRESS_FACTOR = MAX_ACTIVE_SESSIONS;
// Requests the whole site may send to the Bible API in one minute (cache
// misses only: a chapter the CDN holds costs the API nothing).
export const UPSTREAM_PER_MINUTE = 60;
export const UPSTREAM_ORIGIN = "https://bible.helloao.org";
export const UPSTREAM_BASE_PATH = "/api";
export const UPSTREAM_TIMEOUT_MS = 15_000;
export const UPSTREAM_MAX_BYTES = 8 * 1024 * 1024;
// Bible text does not change: the CDN keeps a chapter for 30 days, and a
// browser or verbum may keep it for a day.
export const CDN_CACHE_SECONDS = 30 * DAY_SECONDS;

// Where a sandbox is reachable. The page's Content-Security-Policy allows a
// WebSocket to this suffix only, and the session function refuses a sandbox
// address that does not end with it.
export const SANDBOX_HOST_SUFFIX = ".vercel.run";

// Paths inside the sandbox snapshot.
export const SANDBOX_USER = "demo";
export const SANDBOX_BRIDGE = "/opt/verbum/bridge";
export const SANDBOX_VERBUM = "/opt/verbum/verbum";
export const SANDBOX_CACHE_DIR = "/opt/verbum/cache";
export const SANDBOX_CONFIG_DIR = "/home/demo/.config/verbum";

export type LimitCode = "address-active" | "address-day" | "site-active" | "site-day";

// The message a visitor reads when a limit is reached.
export const LIMIT_MESSAGES: Record<LimitCode, string> = {
  "address-active": "You already have a session open. Close it, or wait until it ends (10 minutes at most).",
  "address-day": `You reached the limit of ${MAX_SESSIONS_PER_ADDRESS_PER_DAY} sessions in 24 hours. Come back tomorrow, or install verbum.`,
  "site-active": "Every demo terminal is in use. Try again in a few minutes.",
  "site-day": "The demo reached its limit for today. Come back tomorrow, or install verbum.",
};
