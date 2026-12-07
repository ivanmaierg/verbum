// The Bible API proxy. The Bible API is a free service that belongs to
// someone else (AO Lab, bible.helloao.org). A demo session never talks to it:
// the sandbox may reach only this site, and verbum's API base URL points at
// the gate below.
//
//   sandbox --> /bible/<session key>/<path>     the gate: session key, rate limits
//           --> /bible-cache/<path>             the cache: kept by the CDN for 30 days
//           --> https://bible.helloao.org/api/<path>   at most once per path per cache lifetime
//
// Both routes accept only the three paths verbum uses, built again from
// checked segments. Nothing a visitor sends goes to the Bible API: no header,
// no cookie, no query.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { addressKey, clientAddressGroup } from "./address";
import {
  CDN_CACHE_SECONDS,
  PROXY_ADDRESS_FACTOR,
  UPSTREAM_BASE_PATH,
  UPSTREAM_MAX_BYTES,
  UPSTREAM_ORIGIN,
  UPSTREAM_TIMEOUT_MS,
} from "./config";
import { proxyAllowed, upstreamAllowed } from "./limits";
import type { Store } from "./store";

const TRANSLATION = /^[A-Za-z0-9_-]{1,64}$/;
const BOOK = /^[1-3]?[A-Z]{2,3}$/;
const CHAPTER = /^([1-9][0-9]{0,2})\.json$/;

// biblePath — the path of the Bible API for the segments of a request, or
// undefined when the request is not one of the three verbum sends:
//   available_translations.json
//   <translation>/books.json
//   <translation>/<book>/<chapter>.json
export function biblePath(segments: ReadonlyArray<string>): string | undefined {
  if (segments.length === 1 && segments[0] === "available_translations.json") return "/available_translations.json";
  const [translation, second, third] = segments;
  if (translation === undefined || !TRANSLATION.test(translation)) return undefined;
  if (segments.length === 2 && second === "books.json") return `/${translation}/books.json`;
  if (segments.length === 3 && second !== undefined && third !== undefined && BOOK.test(second)) {
    const chapter = CHAPTER.exec(third);
    if (chapter !== null && Number(chapter[1]) <= 200) return `/${translation}/${second}/${chapter[1]}.json`;
  }
  return undefined;
}

// The segments after `prefix` in the request. The Vercel rewrites pass them
// as the query parameters `key` and `path`; the local dev server and a
// direct request have them in the path. Both forms are read the same way.
function requestParts(request: Request, prefix: string): { key: string | undefined; segments: string[] } {
  const url = new URL(request.url);
  const fromQuery = url.searchParams.getAll("path").join("/");
  const rest = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : "";
  const all = (fromQuery !== "" ? fromQuery : rest).split("/").filter((s) => s !== "");
  const queryKey = url.searchParams.get("key");
  if (queryKey !== null) return { key: queryKey, segments: all };
  return { key: undefined, segments: all };
}

const plain = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

// The value the gate sends to the cache route, so only the gate can make
// the cache route ask the Bible API. Derived from the server secret.
export const internalKey = (secret: string) => createHmac("sha256", secret).update("internal:v1").digest("base64url");
export const INTERNAL_HEADER = "x-verbum-demo-internal";

export interface BibleDeps {
  readonly store: Store;
  readonly secret: string;
  readonly onVercel: boolean;
  // The origin of this deployment, for the gate's request to the cache route.
  readonly selfOrigin: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly userAgent?: string;
}

const USER_AGENT = "verbum-demo/0.1 (+https://github.com/ivanmaierg/verbum; caching proxy of the verbum demo)";

// bibleGate — GET /bible/<session key>/<path>: what a sandbox calls.
export async function bibleGate(request: Request, deps: BibleDeps): Promise<Response> {
  if (request.method !== "GET") return plain(405, "method", { allow: "GET" });
  const parts = requestParts(request, "/bible/");
  const key = parts.key ?? parts.segments.shift();
  const path = biblePath(parts.segments);
  if (key === undefined || !/^[A-Za-z0-9_-]{16,64}$/.test(key) || path === undefined) return plain(404, "not found");

  // Only a live session may use the proxy.
  const sessionId = await deps.store.get(`demo:proxy:${sha256(key)}`);
  if (sessionId === undefined) return plain(403, "no session");

  // A rate limit per session and per address, with a small burst.
  const now = (deps.now ?? Date.now)();
  const group = clientAddressGroup(request.headers, deps.onVercel);
  if (group === undefined) return plain(400, "address");
  const subjects: ReadonlyArray<readonly [string, number]> = [
    [`session:${sessionId}`, 1],
    [`address:${addressKey(group, deps.secret)}`, PROXY_ADDRESS_FACTOR],
  ];
  for (const [subject, factor] of subjects) {
    const allowed = await proxyAllowed(deps.store, subject, now, factor);
    if (!allowed.ok) return plain(429, "too many requests", { "retry-after": String(allowed.retryAfterSeconds) });
  }

  // The cache route of this same deployment. No header of the request is
  // passed on.
  let cached: Response;
  try {
    cached = await (deps.fetch ?? fetch)(`${deps.selfOrigin}/bible-cache${path}`, {
      headers: { [INTERNAL_HEADER]: internalKey(deps.secret) },
      redirect: "error",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS + 5000),
    });
  } catch {
    return plain(502, "the Bible API did not answer");
  }
  const headers: Record<string, string> = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  const retryAfter = cached.headers.get("retry-after");
  if (retryAfter !== null && /^[0-9]{1,5}$/.test(retryAfter)) headers["retry-after"] = retryAfter;
  return new Response(cached.body, { status: cached.status, headers });
}

// The body of `res`, read with a size limit; undefined when it is too large.
async function readLimited(res: Response, limit: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) return undefined;
  if (res.body === null) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

// bibleCache — GET /bible-cache/<path>: asks the Bible API and lets the CDN
// keep the answer. The CDN serves a kept answer without running this
// function, so the Bible API sees a path at most once per cache lifetime.
// Only the gate (the internal header) can make it ask the Bible API.
export async function bibleCache(request: Request, deps: BibleDeps): Promise<Response> {
  if (request.method !== "GET") return plain(405, "method", { allow: "GET" });
  const path = biblePath(requestParts(request, "/bible-cache/").segments);
  if (path === undefined) return plain(404, "not found");

  const presented = Buffer.from(request.headers.get(INTERNAL_HEADER) ?? "");
  const expected = Buffer.from(internalKey(deps.secret));
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return plain(403, "forbidden");

  const allowed = await upstreamAllowed(deps.store, (deps.now ?? Date.now)());
  if (!allowed.ok) return plain(503, "busy", { "retry-after": String(allowed.retryAfterSeconds) });

  let upstream: Response;
  try {
    // A fixed host and a path built from checked segments. A redirect is not
    // followed. The only headers are ours.
    upstream = await (deps.fetch ?? fetch)(`${UPSTREAM_ORIGIN}${UPSTREAM_BASE_PATH}${path}`, {
      method: "GET",
      headers: { accept: "application/json", "user-agent": deps.userAgent ?? USER_AGENT },
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return plain(502, "the Bible API did not answer");
  }
  if (upstream.status === 404) {
    // A chapter the translation does not have: kept for an hour.
    return plain(404, "not found", { "cache-control": "public, max-age=300", "cdn-cache-control": "public, max-age=3600" });
  }
  if (upstream.status === 429 || upstream.status === 503) {
    const retryAfter = upstream.headers.get("retry-after");
    return plain(503, "busy", retryAfter !== null && /^[0-9]{1,5}$/.test(retryAfter) ? { "retry-after": retryAfter } : {});
  }
  if (upstream.status !== 200) return plain(502, "the Bible API did not answer");
  let body: Uint8Array<ArrayBuffer> | undefined;
  try {
    body = await readLimited(upstream, UPSTREAM_MAX_BYTES);
  } catch {
    return plain(502, "the Bible API did not answer");
  }
  if (body === undefined) return plain(502, "the answer is too large");
  try {
    JSON.parse(new TextDecoder().decode(body));
  } catch {
    return plain(502, "the answer is not JSON");
  }
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      // Bible text does not change. The CDN keeps it for 30 days; a client
      // may keep it for a day.
      "cache-control": "public, max-age=86400",
      "cdn-cache-control": `public, max-age=${CDN_CACHE_SECONDS}`,
    },
  });
}
