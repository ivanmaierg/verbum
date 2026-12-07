import { describe, it, expect } from "bun:test";
import { createHash } from "node:crypto";
import { INTERNAL_HEADER, bibleCache, bibleGate, biblePath, internalKey, type BibleDeps } from "../server/bible";
import { memoryStore } from "../server/store";
import { ADDRESS_HEADER } from "../server/address";
import { CDN_CACHE_SECONDS, PROXY_ADDRESS_FACTOR, PROXY_BURST, UPSTREAM_MAX_BYTES, UPSTREAM_PER_MINUTE } from "../server/config";

const SELF = "https://verbum-demo.vercel.app";
const KEY = "k".repeat(32);

describe("biblePath", () => {
  it("accepts the three paths verbum uses", () => {
    expect(biblePath(["available_translations.json"])).toBe("/available_translations.json");
    expect(biblePath(["BSB", "books.json"])).toBe("/BSB/books.json");
    expect(biblePath(["eng_kjv", "1CO", "13.json"])).toBe("/eng_kjv/1CO/13.json");
    expect(biblePath(["BSB", "PSA", "150.json"])).toBe("/BSB/PSA/150.json");
  });

  it("refuses everything else", () => {
    const refused: string[][] = [
      [],
      ["available_translations.json", "x"],
      ["BSB"],
      ["BSB", "JHN"],
      ["BSB", "JHN", "3"],
      ["BSB", "JHN", "3.xml"],
      ["BSB", "JHN", "0.json"],
      ["BSB", "JHN", "03.json"],
      ["BSB", "JHN", "201.json"],
      ["BSB", "JHN", "3.json", "extra"],
      ["BSB", "jhn", "3.json"],
      ["BSB", "JOHN", "3.json"],
      ["..", "JHN", "3.json"],
      ["BSB", "..", "3.json"],
      ["BSB", "JHN", "..%2f3.json"],
      ["B.SB", "books.json"],
      ["BSB", "complete.json"],
      ["BSB", "JHN", "3.mp3"],
      ["a".repeat(65), "books.json"],
      ["BSB?x", "books.json"],
      ["c", "BSB", "commentaries.json"],
    ];
    for (const segments of refused) expect(biblePath(segments)).toBeUndefined();
  });
});

function setup() {
  let now = Date.parse("2026-12-07T10:00:00Z");
  const store = memoryStore(() => now);
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  let respond: (url: string, init: RequestInit | undefined) => Response | Promise<Response> = () =>
    new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
  const deps: BibleDeps = {
    store,
    secret: "test-secret",
    onVercel: true,
    selfOrigin: SELF,
    now: () => now,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, init });
      return respond(url, init);
    }) as typeof fetch,
  };
  return {
    deps,
    store,
    calls,
    respondWith: (f: typeof respond) => void (respond = f),
    advance: (s: number) => void (now += s * 1000),
    openSession: (key = KEY, id = "session-1") => store.put(`demo:proxy:${createHash("sha256").update(key).digest("hex")}`, id, 600),
  };
}

const get = (url: string, headers: Record<string, string> = {}) =>
  new Request(url, { headers: { [ADDRESS_HEADER]: "198.51.100.20", ...headers } });

describe("the gate: /bible/<session key>/<path>", () => {
  it("a live session gets the answer of the cache route, and no header of the request is passed on", async () => {
    const s = setup();
    await s.openSession();
    const res = await bibleGate(
      get(`${SELF}/bible/${KEY}/BSB/JHN/3.json`, { cookie: "a=b", authorization: "Bearer visitor", "x-evil": "1", "user-agent": "visitor" }),
      s.deps,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.url).toBe(`${SELF}/bible-cache/BSB/JHN/3.json`);
    const sent = new Headers(s.calls[0]!.init?.headers as HeadersInit);
    expect([...sent.keys()]).toEqual([INTERNAL_HEADER]);
    expect(s.calls[0]!.init?.redirect).toBe("error");
  });

  it("reads the Vercel rewrite form (?key=…&path=…) the same way", async () => {
    const s = setup();
    await s.openSession();
    const res = await bibleGate(get(`${SELF}/api/bible?key=${KEY}&path=BSB/JHN/3.json`), s.deps);
    expect(res.status).toBe(200);
    expect(s.calls[0]!.url).toBe(`${SELF}/bible-cache/BSB/JHN/3.json`);
    const escape = await bibleGate(get(`${SELF}/api/bible?key=${KEY}&path=../../api/session`), s.deps);
    expect(escape.status).toBe(404);
  });

  it("without a live session key: 403, and nothing is asked", async () => {
    const s = setup();
    const res = await bibleGate(get(`${SELF}/bible/${KEY}/BSB/JHN/3.json`), s.deps);
    expect(res.status).toBe(403);
    expect(s.calls).toEqual([]);
  });

  it("a path verbum does not use: 404, and nothing is asked", async () => {
    const s = setup();
    await s.openSession();
    for (const path of ["BSB/complete.json", "BSB/JHN/3.mp3", "../x", "BSB/JHN/3.json/extra", "https://evil.example/x", ""]) {
      const res = await bibleGate(get(`${SELF}/bible/${KEY}/${path}`), s.deps);
      expect(res.status).toBe(404);
    }
    expect(s.calls).toEqual([]);
  });

  it("accepts only GET", async () => {
    const s = setup();
    await s.openSession();
    const res = await bibleGate(new Request(`${SELF}/bible/${KEY}/BSB/JHN/3.json`, { method: "POST" }), s.deps);
    expect(res.status).toBe(405);
  });

  it("a held key: after the burst the session gets 429 with Retry-After, and the cache route is not asked", async () => {
    const s = setup();
    await s.openSession();
    for (let i = 0; i < PROXY_BURST.max; i++) {
      expect((await bibleGate(get(`${SELF}/bible/${KEY}/BSB/PSA/${i + 1}.json`), s.deps)).status).toBe(200);
    }
    const refused = await bibleGate(get(`${SELF}/bible/${KEY}/BSB/PSA/99.json`), s.deps);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(s.calls).toHaveLength(PROXY_BURST.max);
  });

  it("the limit also holds per address, for as many sessions as can run at once", async () => {
    const s = setup();
    // The sandboxes of every running session can share one address: together
    // they get PROXY_ADDRESS_FACTOR times the limit of one session.
    for (let n = 0; n < PROXY_ADDRESS_FACTOR; n++) {
      const key = String(n).repeat(32);
      await s.openSession(key, `session-${n}`);
      for (let i = 0; i < PROXY_BURST.max; i++) {
        expect((await bibleGate(get(`${SELF}/bible/${key}/BSB/PSA/${i + 1}.json`), s.deps)).status).toBe(200);
      }
    }
    // One more session from the same address: the address limit refuses it.
    const extra = "x".repeat(32);
    await s.openSession(extra, "session-extra");
    expect((await bibleGate(get(`${SELF}/bible/${extra}/BSB/PSA/1.json`), s.deps)).status).toBe(429);
    // The same session from another address is not affected.
    const far = await bibleGate(get(`${SELF}/bible/${extra}/BSB/PSA/1.json`, { [ADDRESS_HEADER]: "198.51.100.99" }), s.deps);
    expect(far.status).toBe(200);
  });

  it("passes on the status of the cache route (a 404 chapter, a busy API) and its Retry-After", async () => {
    const s = setup();
    await s.openSession();
    s.respondWith(() => new Response("{}", { status: 404 }));
    expect((await bibleGate(get(`${SELF}/bible/${KEY}/BSB/JHN/99.json`), s.deps)).status).toBe(404);
    s.respondWith(() => new Response("{}", { status: 503, headers: { "retry-after": "7" } }));
    const busy = await bibleGate(get(`${SELF}/bible/${KEY}/BSB/JHN/3.json`), s.deps);
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("7");
    s.respondWith(() => {
      throw new Error("network");
    });
    expect((await bibleGate(get(`${SELF}/bible/${KEY}/BSB/JHN/3.json`), s.deps)).status).toBe(502);
  });
});

describe("the cache route: /bible-cache/<path>", () => {
  const internal = { [INTERNAL_HEADER]: internalKey("test-secret") };

  it("asks the Bible API with our own headers only, and lets the CDN keep the answer for 30 days", async () => {
    const s = setup();
    const res = await bibleCache(get(`${SELF}/bible-cache/BSB/JHN/3.json`, { ...internal, cookie: "a=b", "x-evil": "1" }), s.deps);
    expect(res.status).toBe(200);
    expect(res.headers.get("cdn-cache-control")).toBe(`public, max-age=${CDN_CACHE_SECONDS}`);
    expect(CDN_CACHE_SECONDS).toBe(30 * 24 * 60 * 60);
    expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.url).toBe("https://bible.helloao.org/api/BSB/JHN/3.json");
    const sent = new Headers(s.calls[0]!.init?.headers as HeadersInit);
    expect([...sent.keys()].sort()).toEqual(["accept", "user-agent"]);
    expect(sent.get("user-agent")).toContain("verbum-demo");
    expect(s.calls[0]!.init?.redirect).toBe("manual");
    expect(s.calls[0]!.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("reads the Vercel rewrite form (?path=…) the same way", async () => {
    const s = setup();
    await bibleCache(get(`${SELF}/api/bible-cache?path=available_translations.json`, internal), s.deps);
    expect(s.calls[0]!.url).toBe("https://bible.helloao.org/api/available_translations.json");
  });

  it("without the internal header it never asks the Bible API", async () => {
    const s = setup();
    expect((await bibleCache(get(`${SELF}/bible-cache/BSB/JHN/3.json`), s.deps)).status).toBe(403);
    expect((await bibleCache(get(`${SELF}/bible-cache/BSB/JHN/3.json`, { [INTERNAL_HEADER]: "wrong" }), s.deps)).status).toBe(403);
    expect(s.calls).toEqual([]);
  });

  it("refuses a path verbum does not use, and a method other than GET", async () => {
    const s = setup();
    expect((await bibleCache(get(`${SELF}/bible-cache/BSB/complete.json`, internal), s.deps)).status).toBe(404);
    expect((await bibleCache(new Request(`${SELF}/bible-cache/BSB/JHN/3.json`, { method: "POST", headers: internal }), s.deps)).status).toBe(405);
    expect(s.calls).toEqual([]);
  });

  it("never follows a redirect: a 3xx answer is an error that is not kept", async () => {
    const s = setup();
    s.respondWith(() => new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }));
    const res = await bibleCache(get(`${SELF}/bible-cache/BSB/JHN/3.json`, internal), s.deps);
    expect(res.status).toBe(502);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(s.calls).toHaveLength(1);
  });

  it("an answer over the size limit, or one that is not JSON, is an error that is not kept", async () => {
    const s = setup();
    s.respondWith(() => new Response("{}", { headers: { "content-length": String(UPSTREAM_MAX_BYTES + 1) } }));
    expect((await bibleCache(get(`${SELF}/bible-cache/BSB/JHN/3.json`, internal), s.deps)).status).toBe(502);
    s.respondWith(() => new Response(new Uint8Array(UPSTREAM_MAX_BYTES + 10)));
    expect((await bibleCache(get(`${SELF}/bible-cache/BSB/JHN/3.json`, internal), s.deps)).status).toBe(502);
    s.respondWith(() => new Response("<html>"));
    const notJson = await bibleCache(get(`${SELF}/bible-cache/BSB/JHN/3.json`, internal), s.deps);
    expect(notJson.status).toBe(502);
    expect(notJson.headers.get("cache-control")).toBe("no-store");
  });

  it("a request that fails or times out is a 502 that is not kept", async () => {
    const s = setup();
    s.respondWith(() => {
      throw new DOMException("timed out", "TimeoutError");
    });
    const res = await bibleCache(get(`${SELF}/bible-cache/BSB/JHN/3.json`, internal), s.deps);
    expect(res.status).toBe(502);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it(`the whole site asks the Bible API at most ${UPSTREAM_PER_MINUTE} times a minute`, async () => {
    const s = setup();
    for (let i = 0; i < UPSTREAM_PER_MINUTE; i++) {
      expect((await bibleCache(get(`${SELF}/bible-cache/BSB/PSA/${i + 1}.json`, internal), s.deps)).status).toBe(200);
    }
    const busy = await bibleCache(get(`${SELF}/bible-cache/BSB/PSA/100.json`, internal), s.deps);
    expect(busy.status).toBe(503);
    expect(Number(busy.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(s.calls).toHaveLength(UPSTREAM_PER_MINUTE);
  });

  it("a busy Bible API (429 or 503) is passed on as 503 with its Retry-After, and is not kept", async () => {
    const s = setup();
    s.respondWith(() => new Response("", { status: 429, headers: { "retry-after": "30" } }));
    const res = await bibleCache(get(`${SELF}/bible-cache/BSB/JHN/3.json`, internal), s.deps);
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
