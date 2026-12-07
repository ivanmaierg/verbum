// The session function: POST /api/session starts one sandbox for the
// visitor; POST /api/session-end stops it. Both read nothing from the request
// that chooses what runs: no image, no command, no time limit, no color.
// The one input is "less motion", a yes or no.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { addressKey, clientAddressGroup } from "./address";
import { LIMIT_MESSAGES, SESSION_SECONDS } from "./config";
import { admit, endSession } from "./limits";
import type { SandboxProvider } from "./sandbox";
import type { Store } from "./store";

export interface SessionDeps {
  readonly store: Store;
  readonly sandboxes: SandboxProvider;
  // The server secret: the key of the address hash. Never sent anywhere.
  readonly secret: string;
  readonly onVercel: boolean;
  // The public host of this deployment (from the platform's environment):
  // the sandbox may reach this host only, and verbum's API base URL is on it.
  readonly publicHost: string;
  // Whether `url` is an acceptable terminal address (wss on the sandbox
  // domain in production).
  readonly isSandboxUrl: (url: string) => boolean;
  readonly now?: () => number;
  readonly log?: (message: string) => void;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const randomId = (bytes: number) => randomBytes(bytes).toString("base64url");

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

const refuse = (status: number, error: string, message: string, headers: Record<string, string> = {}) =>
  json(status, { error, message }, headers);

// sameOrigin — the request comes from a page of this site. A browser always
// sends Origin with a POST; a page of another site cannot fake it. When the
// browser also sends Sec-Fetch-Site, it must say same-origin.
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin === null || host === null) return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.host !== host) return false;
  const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) return false;
  const site = request.headers.get("sec-fetch-site");
  return site === null || site === "same-origin";
}

// Checks shared by both functions: POST only, from this site.
function gate(request: Request): Response | undefined {
  if (request.method !== "POST") {
    return refuse(405, "method", "Use POST.", { allow: "POST" });
  }
  if (!sameOrigin(request)) return refuse(403, "origin", "This request did not come from the demo page.");
  return undefined;
}

interface SessionRecord {
  readonly sandboxId: string;
  readonly address: string;
  readonly tokenSha256: string;
  // The store key of this session's proxy record, removed when it ends.
  readonly proxyRecord: string;
}

const sessionKey = (id: string) => `demo:session:${id}`;
export const proxyKeyRecord = (proxyKey: string) => `demo:proxy:${sha256(proxyKey)}`;
const RECORD_SECONDS = SESSION_SECONDS + 60;

// wantsLessMotion — the one thing a visitor's request can say: the body is
// exactly {"motion":"reduce"}. Every other body, and every other field, is
// ignored. It changes how verbum draws (no animation), nothing else.
async function wantsLessMotion(request: Request): Promise<boolean> {
  try {
    const text = await request.text();
    if (text.length > 64) return false;
    const body = JSON.parse(text) as unknown;
    return (
      typeof body === "object" &&
      body !== null &&
      Object.keys(body).length === 1 &&
      (body as { motion?: unknown }).motion === "reduce"
    );
  } catch {
    return false;
  }
}

// createSession — POST /api/session.
export async function createSession(request: Request, deps: SessionDeps): Promise<Response> {
  const refused = gate(request);
  if (refused !== undefined) return refused;
  const reducedMotion = await wantsLessMotion(request);
  const now = (deps.now ?? Date.now)();
  const group = clientAddressGroup(request.headers, deps.onVercel);
  if (group === undefined) return refuse(400, "address", "The demo could not read your network address.");
  const address = addressKey(group, deps.secret);

  const sessionId = randomId(16);
  const admission = await admit(deps.store, address, sessionId, now);
  if (!admission.ok) return refuse(429, admission.code, LIMIT_MESSAGES[admission.code]);

  // The credential of this session: 256 random bits. The browser gets it
  // once, in this response. The sandbox gets only its hash.
  const token = randomId(32);
  // The key of this session at the Bible API proxy. It is part of a URL
  // inside the sandbox; it gives nothing but rate-limited Bible text.
  const proxyKey = randomId(24);
  const origin = new URL(request.headers.get("origin")!).origin;

  let started;
  try {
    started = await deps.sandboxes.start({
      tokenSha256: sha256(token),
      apiBaseUrl: `https://${deps.publicHost}/bible/${proxyKey}`,
      allowedOrigin: origin,
      egressHost: deps.publicHost,
      reducedMotion,
    });
    if (!deps.isSandboxUrl(started.url)) {
      await deps.sandboxes.stop(started.id).catch(() => {});
      throw new Error("the sandbox address is not on the sandbox domain");
    }
  } catch (error) {
    deps.log?.(`session: sandbox did not start: ${error instanceof Error ? error.message : "unknown error"}`);
    // The places of a running session are free again. The attempt still
    // counts in the day (limits.ts, endSession).
    await endSession(deps.store, address, sessionId);
    return refuse(503, "unavailable", "The demo could not start a terminal. Try again in a minute.");
  }

  const record: SessionRecord = {
    sandboxId: started.id,
    address,
    tokenSha256: sha256(token),
    proxyRecord: proxyKeyRecord(proxyKey),
  };
  try {
    await Promise.all([
      deps.store.put(sessionKey(sessionId), JSON.stringify(record), RECORD_SECONDS),
      deps.store.put(proxyKeyRecord(proxyKey), sessionId, RECORD_SECONDS),
    ]);
  } catch (error) {
    // The records could not be written, so nobody could end this session or
    // use it: the sandbox is stopped now, not at its time limit.
    deps.log?.(`session: records not written: ${error instanceof Error ? error.message : "unknown error"}`);
    let stopped = true;
    try {
      await deps.sandboxes.stop(started.id);
    } catch (stopError) {
      // The sandbox may still run: it keeps its places until its time limit.
      stopped = false;
      deps.log?.(`session: stop failed: ${stopError instanceof Error ? stopError.message : "unknown error"}`);
    }
    await Promise.allSettled([
      ...(stopped ? [endSession(deps.store, address, sessionId)] : []),
      deps.store.remove(sessionKey(sessionId)),
      deps.store.remove(proxyKeyRecord(proxyKey)),
    ]);
    return refuse(503, "unavailable", "The demo could not start a terminal. Try again in a minute.");
  }
  return json(201, { sessionId, url: started.url, token, expiresAt: now + SESSION_SECONDS * 1000 });
}

// closeSession — POST /api/session-end with { sessionId, token }. Only the
// holder of the session credential can end the session.
export async function closeSession(request: Request, deps: SessionDeps): Promise<Response> {
  const refused = gate(request);
  if (refused !== undefined) return refused;
  let body: { sessionId?: unknown; token?: unknown };
  try {
    const text = await request.text();
    if (text.length > 1024) return refuse(413, "body", "The request is too large.");
    body = JSON.parse(text) as typeof body;
  } catch {
    return refuse(400, "body", "The request is not JSON.");
  }
  const { sessionId, token } = body;
  if (typeof sessionId !== "string" || typeof token !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(sessionId)) {
    return refuse(400, "body", "The request needs a session and its credential.");
  }
  const stored = await deps.store.get(sessionKey(sessionId));
  if (stored === undefined) return refuse(404, "session", "This session is over.");
  const record = JSON.parse(stored) as SessionRecord;
  const presented = Buffer.from(sha256(token), "hex");
  const expected = Buffer.from(record.tokenSha256, "hex");
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return refuse(403, "credential", "The credential does not match this session.");
  }
  try {
    await deps.sandboxes.stop(record.sandboxId);
  } catch (error) {
    // The sandbox may still run (a sandbox that is gone is not an error:
    // the provider's stop succeeds for it). The session keeps its places and
    // its record, so the page can ask again, and the limits stay true. The
    // places expire with the session's time limit.
    deps.log?.(`session: stop failed: ${error instanceof Error ? error.message : "unknown error"}`);
    return refuse(502, "stop", "The session could not be stopped. It ends by itself at its time limit.");
  }
  await Promise.all([
    endSession(deps.store, record.address, sessionId),
    deps.store.remove(sessionKey(sessionId)),
    deps.store.remove(record.proxyRecord),
  ]);
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}
