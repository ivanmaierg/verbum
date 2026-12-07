import { describe, it, expect } from "bun:test";
import { createHash } from "node:crypto";
import { closeSession, createSession, proxyKeyRecord, sameOrigin, type SessionDeps } from "../server/session";
import { memoryStore } from "../server/store";
import { ADDRESS_HEADER } from "../server/address";
import { LIMIT_MESSAGES, SESSION_SECONDS } from "../server/config";
import type { SandboxProvider, SandboxSpec } from "../server/sandbox";

const HOST = "verbum-demo.vercel.app";
const ORIGIN = `https://${HOST}`;

// A sandbox provider that records what it was asked to start and stop.
function fakeSandboxes(options: { fail?: boolean; url?: string; failStop?: boolean } = {}) {
  const started: SandboxSpec[] = [];
  const stopped: string[] = [];
  const provider: SandboxProvider = {
    async start(spec) {
      started.push(spec);
      if (options.fail) throw new Error("quota: VERCEL_TOKEN=secret-looking-text");
      return { id: `sb-${started.length}`, url: options.url ?? `wss://sb-${started.length}.vercel.run/term` };
    },
    async stop(id) {
      if (options.failStop) throw new Error("stop: unavailable");
      stopped.push(id);
    },
  };
  return { provider, started, stopped };
}

function setup(options: { fail?: boolean; url?: string; failStop?: boolean } = {}) {
  let now = Date.parse("2026-12-07T10:00:00Z");
  const store = memoryStore(() => now);
  const sandboxes = fakeSandboxes(options);
  const logs: string[] = [];
  const deps: SessionDeps = {
    store,
    sandboxes: sandboxes.provider,
    secret: "test-secret",
    onVercel: true,
    publicHost: HOST,
    isSandboxUrl: (url) => new URL(url).protocol === "wss:" && new URL(url).hostname.endsWith(".vercel.run"),
    now: () => now,
    log: (m) => void logs.push(m),
  };
  return { deps, store, sandboxes, logs, advance: (s: number) => void (now += s * 1000), now: () => now };
}

const post = (path: string, init: { address?: string; origin?: string | null; body?: string; headers?: Record<string, string> } = {}) => {
  const headers = new Headers({ host: HOST, [ADDRESS_HEADER]: init.address ?? "203.0.113.7", ...init.headers });
  if (init.origin !== null) headers.set("origin", init.origin ?? ORIGIN);
  return new Request(`${ORIGIN}${path}`, { method: "POST", headers, body: init.body ?? null });
};

const start = (s: ReturnType<typeof setup>, init: Parameters<typeof post>[1] = {}) => createSession(post("/api/session", init), s.deps);

describe("POST /api/session", () => {
  it("starts one sandbox and answers with the terminal address, a credential and the end time", async () => {
    const s = setup();
    const res = await start(s);
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { sessionId: string; url: string; token: string; expiresAt: number };
    expect(body.url).toBe("wss://sb-1.vercel.run/term");
    expect(body.expiresAt).toBe(s.now() + SESSION_SECONDS * 1000);
    // 32 random bytes, base64url: 43 characters.
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(s.sandboxes.started).toHaveLength(1);
  });

  it("each session has its own credential, and the sandbox gets only its SHA-256", async () => {
    const s = setup();
    const a = (await (await start(s, { address: "203.0.113.1" })).json()) as { token: string };
    const b = (await (await start(s, { address: "203.0.113.2" })).json()) as { token: string };
    expect(a.token).not.toBe(b.token);
    const spec = s.sandboxes.started[0]!;
    expect(spec.tokenSha256).toBe(createHash("sha256").update(a.token).digest("hex"));
    expect(JSON.stringify(spec)).not.toContain(a.token);
  });

  it("nothing in the store holds the credential or the raw address", async () => {
    const s = setup();
    const body = (await (await start(s, { address: "203.0.113.77" })).json()) as { sessionId: string; token: string };
    const record = await s.store.get(`demo:session:${body.sessionId}`);
    expect(record).toBeDefined();
    expect(record).not.toContain(body.token);
    expect(record).not.toContain("203.0.113.77");
  });

  it("accepts only POST", async () => {
    const s = setup();
    for (const method of ["GET", "HEAD", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
      const res = await createSession(new Request(`${ORIGIN}/api/session`, { method, headers: { host: HOST, origin: ORIGIN } }), s.deps);
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
    }
    expect(s.sandboxes.started).toHaveLength(0);
  });

  it("refuses a request that does not come from the page of this site", async () => {
    const s = setup();
    for (const origin of ["https://evil.example", `http://${HOST}`, `https://${HOST}.evil.example`, "null", null]) {
      const res = await start(s, { origin });
      expect(res.status).toBe(403);
    }
    const crossSite = await start(s, { headers: { "sec-fetch-site": "cross-site" } });
    expect(crossSite.status).toBe(403);
    expect(s.sandboxes.started).toHaveLength(0);
  });

  it("takes no parameter: a body or a query that names an image, a command or a time limit changes nothing", async () => {
    const plain = setup();
    await start(plain);
    const s = setup();
    const hostile = JSON.stringify({ image: "evil/image", command: "/bin/sh", cmd: "sh", timeout: 86_400_000, vcpus: 8, snapshotId: "x", networkPolicy: "allow-all" });
    const headers = new Headers({ host: HOST, origin: ORIGIN, [ADDRESS_HEADER]: "203.0.113.7", "content-type": "application/json" });
    const res = await createSession(
      new Request(`${ORIGIN}/api/session?image=evil&command=sh&timeout=999999&egress=allow-all`, { method: "POST", headers, body: hostile }),
      s.deps,
    );
    expect(res.status).toBe(201);
    const spec = s.sandboxes.started[0]!;
    // The spec has exactly these fields, and none comes from the request body or query.
    expect(Object.keys(spec).sort()).toEqual(["allowedOrigin", "apiBaseUrl", "egressHost", "reducedMotion", "tokenSha256"]);
    expect(spec.reducedMotion).toBe(false);
    expect(spec.allowedOrigin).toBe(plain.sandboxes.started[0]!.allowedOrigin);
    expect(spec.egressHost).toBe(HOST);
    expect(JSON.stringify(spec)).not.toMatch(/evil|\/bin\/sh|allow-all|999999/);
  });

  it("the one input is less motion: the body is exactly {\"motion\":\"reduce\"}", async () => {
    const motionOf = async (body: string | undefined) => {
      const s = setup();
      await start(s, body === undefined ? {} : { body });
      return s.sandboxes.started[0]!.reducedMotion;
    };
    expect(await motionOf(undefined)).toBe(false);
    expect(await motionOf("{}")).toBe(false);
    expect(await motionOf('{"motion":"reduce"}')).toBe(true);
    expect(await motionOf('{"motion":"REDUCE"}')).toBe(false);
    expect(await motionOf('{"motion":true}')).toBe(false);
    expect(await motionOf('{"motion":"reduce","image":"evil"}')).toBe(false);
    expect(await motionOf('{"motion":"reduce","pad":"' + "x".repeat(100) + '"}')).toBe(false);
    expect(await motionOf("not json")).toBe(false);
  });

  it("the sandbox may reach only this site, and verbum's API base URL is the proxy on this site", async () => {
    const s = setup();
    await start(s);
    const spec = s.sandboxes.started[0]!;
    expect(spec.egressHost).toBe(HOST);
    expect(spec.apiBaseUrl).toMatch(new RegExp(`^https://${HOST.replaceAll(".", "\\.")}/bible/[A-Za-z0-9_-]{32}$`));
    const proxyKey = spec.apiBaseUrl.split("/").pop()!;
    expect(await s.store.get(proxyKeyRecord(proxyKey))).toBeDefined();
  });

  it("reads the address from the platform header, not from a header the client can set", async () => {
    const s = setup();
    // The same platform address with different x-forwarded-for values is one visitor.
    const first = await start(s, { address: "203.0.113.9", headers: { "x-forwarded-for": "1.1.1.1" } });
    expect(first.status).toBe(201);
    const second = await start(s, { address: "203.0.113.9", headers: { "x-forwarded-for": "2.2.2.2", "x-real-ip": "3.3.3.3" } });
    expect(second.status).toBe(429);
    // Without the platform header the request is refused.
    const headers = new Headers({ host: HOST, origin: ORIGIN, "x-forwarded-for": "9.9.9.9" });
    const missing = await createSession(new Request(`${ORIGIN}/api/session`, { method: "POST", headers }), s.deps);
    expect(missing.status).toBe(400);
  });

  it("treats every address of one IPv6 /64 as one visitor", async () => {
    const s = setup();
    expect((await start(s, { address: "2001:db8:1:2:aaaa::1" })).status).toBe(201);
    const same = await start(s, { address: "2001:db8:1:2:ffff:1:2:3" });
    expect(same.status).toBe(429);
    expect(((await same.json()) as { error: string }).error).toBe("address-active");
    expect((await start(s, { address: "2001:db8:1:3::1" })).status).toBe(201);
  });

  it("shows a clear message when a limit is reached", async () => {
    const s = setup();
    await start(s);
    const res = await start(s);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "address-active", message: LIMIT_MESSAGES["address-active"] });
  });

  it("when the sandbox does not start: 503, the visitor can try again, and the error text stays in the log", async () => {
    const s = setup({ fail: true });
    for (let i = 0; i < 5; i++) {
      const res = await start(s);
      expect(res.status).toBe(503);
      expect(JSON.stringify(await res.json())).not.toContain("VERCEL_TOKEN");
    }
    expect(s.logs.length).toBe(5);
    // A failed start counts in the day: a broken snapshot cannot be retried without limit.
    const sixth = await start(s);
    expect(sixth.status).toBe(429);
    expect(((await sixth.json()) as { error: string }).error).toBe("address-day");
    expect(s.sandboxes.started).toHaveLength(5);
  });

  it("when the session records cannot be written: the sandbox is stopped at once and the visitor can try again", async () => {
    const s = setup();
    const put = s.store.put.bind(s.store);
    let failing = true;
    s.store.put = (key, value, ttl) => (failing && key.startsWith("demo:proxy:") ? Promise.reject(new Error("store: timeout")) : put(key, value, ttl));
    const res = await start(s);
    expect(res.status).toBe(503);
    expect(s.sandboxes.stopped).toEqual(["sb-1"]);
    expect(s.logs.join("\n")).toContain("records not written");
    // No record is left, and the address is not held as active.
    failing = false;
    const again = await start(s);
    expect(again.status).toBe(201);
  });

  it("refuses a sandbox address that is not a wss address on the sandbox domain, and stops that sandbox", async () => {
    for (const url of ["ws://sb-1.vercel.run/term", "wss://evil.example/term", "wss://vercel.run.evil.example/term"]) {
      const s = setup({ url });
      expect((await start(s)).status).toBe(503);
      expect(s.sandboxes.stopped).toEqual(["sb-1"]);
    }
  });
});

describe("POST /api/session-end", () => {
  const end = (s: ReturnType<typeof setup>, body: unknown, init: Parameters<typeof post>[1] = {}) =>
    closeSession(post("/api/session-end", { ...init, body: typeof body === "string" ? body : JSON.stringify(body) }), s.deps);

  it("with the credential: stops the sandbox and frees the visitor's place", async () => {
    const s = setup();
    const { sessionId, token } = (await (await start(s)).json()) as { sessionId: string; token: string };
    expect((await start(s)).status).toBe(429);
    const res = await end(s, { sessionId, token });
    expect(res.status).toBe(204);
    expect(s.sandboxes.stopped).toEqual(["sb-1"]);
    expect((await start(s)).status).toBe(201);
    // The session is over: a second end finds nothing.
    expect((await end(s, { sessionId, token })).status).toBe(404);
  });

  it("when the records cannot be written and the stop fails too: the address keeps its place until the time limit", async () => {
    const s = setup({ failStop: true });
    const put = s.store.put.bind(s.store);
    s.store.put = (key, value, ttl) => (key.startsWith("demo:proxy:") ? Promise.reject(new Error("store: timeout")) : put(key, value, ttl));
    expect((await start(s)).status).toBe(503);
    expect(s.logs.join("\n")).toContain("stop failed");
    // The sandbox may still run, so it still counts.
    const again = await start(s);
    expect(again.status).toBe(429);
    expect(((await again.json()) as { error: string }).error).toBe("address-active");
  });

  it("when the sandbox cannot be stopped: the session keeps its place and its record, and the end can be asked again", async () => {
    const s = setup({ failStop: true });
    const { sessionId, token } = (await (await start(s)).json()) as { sessionId: string; token: string };
    expect((await end(s, { sessionId, token })).status).toBe(502);
    // The sandbox may still run, so the address still has its one session.
    expect((await start(s)).status).toBe(429);
    expect((await end(s, { sessionId, token })).status).toBe(502);
    expect(s.logs.join("\n")).toContain("stop failed");
  });

  it("without the right credential: nothing is stopped", async () => {
    const s = setup();
    const { sessionId, token } = (await (await start(s)).json()) as { sessionId: string; token: string };
    expect((await end(s, { sessionId, token: `${token}x` })).status).toBe(403);
    expect((await end(s, { sessionId, token: "" })).status).toBe(403);
    expect((await end(s, { sessionId })).status).toBe(400);
    expect((await end(s, { sessionId: "unknown", token })).status).toBe(404);
    expect((await end(s, "not json")).status).toBe(400);
    expect((await end(s, { sessionId, token }, { origin: "https://evil.example" })).status).toBe(403);
    expect(s.sandboxes.stopped).toEqual([]);
  });
});

describe("sameOrigin", () => {
  const request = (headers: Record<string, string>) => new Request("https://x/api/session", { method: "POST", headers });
  it("accepts the site's own https origin, and http only for the local dev server", () => {
    expect(sameOrigin(request({ host: HOST, origin: ORIGIN }))).toBe(true);
    expect(sameOrigin(request({ host: HOST, origin: ORIGIN, "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(sameOrigin(request({ host: "localhost:3000", origin: "http://localhost:3000" }))).toBe(true);
    expect(sameOrigin(request({ host: HOST, origin: `http://${HOST}` }))).toBe(false);
    expect(sameOrigin(request({ host: HOST, origin: ORIGIN, "sec-fetch-site": "same-site" }))).toBe(false);
    expect(sameOrigin(request({ host: HOST }))).toBe(false);
  });
});
