import { describe, it, expect } from "bun:test";
import { NotConfigured, bibleDeps, guarded, isSandboxUrl, publicHost, sessionDeps } from "../server/production";
import { upstashStore } from "../server/store";
import { isGone } from "../server/vercel-sandbox";

describe("isSandboxUrl", () => {
  it("accepts only a wss address on the sandbox domain, default port, the bridge path", () => {
    expect(isSandboxUrl("wss://sb-abc123.vercel.run/term")).toBe(true);
    for (const url of [
      "ws://sb-abc123.vercel.run/term",
      "https://sb-abc123.vercel.run/term",
      "wss://sb-abc123.vercel.run:8443/term",
      "wss://sb-abc123.vercel.run/",
      "wss://sb-abc123.vercel.run/term/x",
      "wss://sb-abc123.vercel.run/term?x=1",
      "wss://user@sb-abc123.vercel.run/term",
      "wss://vercel.run.evil.example/term",
      "wss://evil.example/term",
      "not a url",
    ]) {
      expect({ url, ok: isSandboxUrl(url) }).toEqual({ url, ok: false });
    }
  });
});

describe("isGone (a sandbox that does not exist any more)", () => {
  it("is true for a 404 or a 410 of the platform, and false for every other error", () => {
    expect(isGone({ response: { status: 404 } })).toBe(true);
    expect(isGone({ response: { status: 410 } })).toBe(true);
    for (const error of [{ response: { status: 500 } }, { response: { status: 429 } }, new Error("network"), undefined, null, "404"]) {
      expect(isGone(error)).toBe(false);
    }
  });
});

describe("publicHost", () => {
  it("is the production domain in production, and the deployment's own address otherwise", () => {
    const env = { VERCEL_URL: "verbum-demo-abc.vercel.app", VERCEL_PROJECT_PRODUCTION_URL: "verbum-demo.vercel.app" };
    expect(publicHost({ ...env, VERCEL_ENV: "production" })).toBe("verbum-demo.vercel.app");
    expect(publicHost({ ...env, VERCEL_ENV: "preview" })).toBe("verbum-demo-abc.vercel.app");
    expect(() => publicHost({ VERCEL_ENV: "preview" })).toThrow(NotConfigured);
  });
});

describe("the settings", () => {
  const full = {
    DEMO_SECRET: "s".repeat(40),
    DEMO_SNAPSHOT_ID: "snap_1",
    KV_REST_API_URL: "https://example.upstash.io",
    KV_REST_API_TOKEN: "t",
    VERCEL_ENV: "preview",
    VERCEL_URL: "verbum-demo-abc.vercel.app",
  };

  it("with every setting the functions are wired", () => {
    expect(sessionDeps(full).publicHost).toBe("verbum-demo-abc.vercel.app");
    expect(bibleDeps(full).selfOrigin).toBe("https://verbum-demo-abc.vercel.app");
  });

  it("a missing or short setting closes the demo: NotConfigured", () => {
    for (const name of ["DEMO_SECRET", "DEMO_SNAPSHOT_ID", "KV_REST_API_URL", "KV_REST_API_TOKEN", "VERCEL_URL"] as const) {
      const env: Record<string, string | undefined> = { ...full, [name]: undefined };
      expect(() => sessionDeps(env)).toThrow(NotConfigured);
    }
    expect(() => sessionDeps({ ...full, DEMO_SECRET: "short" })).toThrow(NotConfigured);
  });

  it("guarded answers 503 without the reason, for a missing setting and for any error", async () => {
    for (const error of [new NotConfigured("missing setting: DEMO_SECRET"), new Error("token=abc")]) {
      const res = await guarded(async () => {
        throw error;
      });
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const text = await res.text();
      expect(text).not.toContain("DEMO_SECRET");
      expect(text).not.toContain("token=abc");
    }
    const ok = await guarded(async () => new Response("fine"));
    expect(await ok.text()).toBe("fine");
  });
});

describe("the Upstash store (its REST requests)", () => {
  // A fetch stand-in that records each request and answers from a queue.
  function fake(answers: unknown[]) {
    const calls: Array<{ url: string; body: unknown; auth: string | null; redirect: string | undefined }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        body: JSON.parse(String(init?.body)),
        auth: new Headers(init?.headers).get("authorization"),
        redirect: init?.redirect,
      });
      const answer = answers.shift();
      return answer instanceof Response ? answer : new Response(JSON.stringify(answer));
    }) as typeof fetch;
    return { calls, store: upstashStore("https://example.upstash.io/", "secret-token", fetchImpl) };
  }

  it("reserve is one transaction: drop the expired members, add, count, set the expiry; it returns the count", async () => {
    const { calls, store } = fake([[{ result: 2 }, { result: 1 }, { result: 4 }, { result: 1 }]]);
    expect(await store.reserve("demo:k", "session-1", 2000, 1000, 600)).toBe(4);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://example.upstash.io/multi-exec");
    expect(calls[0]!.auth).toBe("Bearer secret-token");
    expect(calls[0]!.redirect).toBe("error");
    expect(calls[0]!.body).toEqual([
      // "(1000" is exclusive: a member stamped exactly at the bound stays.
      ["ZREMRANGEBYSCORE", "demo:k", "-inf", "(1000"],
      ["ZADD", "demo:k", 2000, "session-1"],
      ["ZCARD", "demo:k"],
      ["EXPIRE", "demo:k", 600],
    ]);
  });

  it("count is one transaction: a new counter with an expiry, then add 1; it returns the counter", async () => {
    const { calls, store } = fake([[{ result: "OK" }, { result: 7 }]]);
    expect(await store.count("demo:rate", 20)).toBe(7);
    expect(calls[0]!.body).toEqual([
      ["SET", "demo:rate", 0, "EX", 20, "NX"],
      ["INCR", "demo:rate"],
    ]);
  });

  it("release, put, get and remove are single commands", async () => {
    const { calls, store } = fake([{ result: 1 }, { result: "OK" }, { result: "value" }, { result: null }, { result: 1 }]);
    await store.release("demo:k", "session-1");
    await store.put("demo:v", "value", 660);
    expect(await store.get("demo:v")).toBe("value");
    expect(await store.get("demo:missing")).toBeUndefined();
    await store.remove("demo:v");
    expect(calls.map((c) => c.body)).toEqual([
      ["ZREM", "demo:k", "session-1"],
      ["SET", "demo:v", "value", "EX", 660],
      ["GET", "demo:v"],
      ["GET", "demo:missing"],
      ["DEL", "demo:v"],
    ]);
    expect(calls.every((c) => c.url === "https://example.upstash.io")).toBe(true);
  });

  it("an HTTP error, a command error or a failed transaction is an error without the token in it", async () => {
    const http = fake([new Response("nope", { status: 500 })]);
    await expect(http.store.get("k")).rejects.toThrow("store: HTTP 500");
    const command = fake([{ error: "ERR wrong type, token secret-token" }]);
    await expect(command.store.get("k")).rejects.toThrow("store: command failed");
    const transaction = fake([[{ result: 1 }, { error: "ERR" }]]);
    await expect(transaction.store.count("k", 10)).rejects.toThrow("store: transaction failed");
  });
});
