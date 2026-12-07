import { describe, it, expect } from "bun:test";
import { admit, endSession, proxyAllowed, upstreamAllowed } from "../server/limits";
import type { Store } from "../server/store";
import { memoryStore } from "../server/store";
import {
  DAY_SECONDS,
  MAX_ACTIVE_SESSIONS,
  MAX_SESSIONS_PER_ADDRESS_PER_DAY,
  MAX_SESSIONS_PER_DAY,
  PROXY_BURST,
  PROXY_SUSTAINED,
  SESSION_SECONDS,
  UPSTREAM_PER_MINUTE,
} from "../server/config";

// A store with a clock the test moves.
function world() {
  let now = Date.parse("2026-12-07T10:00:00Z");
  const store = memoryStore(() => now);
  let n = 0;
  return {
    store,
    now: () => now,
    advance: (seconds: number) => void (now += seconds * 1000),
    id: () => `session-${++n}`,
  };
}

describe("limits per address (Ivan's rule)", () => {
  it("allows 5 sessions in 24 hours for one address, and refuses the 6th", async () => {
    expect(MAX_SESSIONS_PER_ADDRESS_PER_DAY).toBe(5);
    const w = world();
    for (let i = 0; i < 5; i++) {
      const id = w.id();
      expect(await admit(w.store, "alice", id, w.now())).toEqual({ ok: true });
      await endSession(w.store, "alice", id);
      w.advance(60);
    }
    expect(await admit(w.store, "alice", w.id(), w.now())).toEqual({ ok: false, code: "address-day" });
  });

  it("the 24 hours slide: a session is free again 24 hours after it started", async () => {
    const w = world();
    for (let i = 0; i < 5; i++) {
      const id = w.id();
      await admit(w.store, "alice", id, w.now());
      await endSession(w.store, "alice", id);
      w.advance(3600); // one session per hour
    }
    expect((await admit(w.store, "alice", w.id(), w.now())).ok).toBe(false);
    // 24 hours after the first session (it started 5 hours ago).
    w.advance(DAY_SECONDS - 5 * 3600 + 1);
    const id = w.id();
    expect(await admit(w.store, "alice", id, w.now())).toEqual({ ok: true });
    await endSession(w.store, "alice", id);
    // Only one slot came back.
    expect(await admit(w.store, "alice", w.id(), w.now())).toEqual({ ok: false, code: "address-day" });
  });

  it("allows 1 session at a time for one address", async () => {
    const w = world();
    const first = w.id();
    expect(await admit(w.store, "alice", first, w.now())).toEqual({ ok: true });
    expect(await admit(w.store, "alice", w.id(), w.now())).toEqual({ ok: false, code: "address-active" });
    await endSession(w.store, "alice", first);
    expect(await admit(w.store, "alice", w.id(), w.now())).toEqual({ ok: true });
  });

  it("a session that never ended frees its place when its time limit has passed", async () => {
    const w = world();
    await admit(w.store, "alice", w.id(), w.now());
    w.advance(SESSION_SECONDS - 1);
    expect(await admit(w.store, "alice", w.id(), w.now())).toEqual({ ok: false, code: "address-active" });
    w.advance(60);
    expect(await admit(w.store, "alice", w.id(), w.now())).toEqual({ ok: true });
  });

  it("a refused request does not use up a session of the day", async () => {
    const w = world();
    const first = w.id();
    await admit(w.store, "alice", first, w.now());
    for (let i = 0; i < 20; i++) expect((await admit(w.store, "alice", w.id(), w.now())).ok).toBe(false);
    await endSession(w.store, "alice", first);
    for (let i = 0; i < 4; i++) {
      const id = w.id();
      expect(await admit(w.store, "alice", id, w.now())).toEqual({ ok: true });
      await endSession(w.store, "alice", id);
    }
    expect(await admit(w.store, "alice", w.id(), w.now())).toEqual({ ok: false, code: "address-day" });
    // The site's active set holds nothing of the failed session either.
    for (let i = 0; i < 5; i++) expect(await admit(w.store, `visitor-${i}`, w.id(), w.now())).toEqual({ ok: true });
  });

  it("another address has its own limits", async () => {
    const w = world();
    await admit(w.store, "alice", w.id(), w.now());
    expect(await admit(w.store, "bob", w.id(), w.now())).toEqual({ ok: true });
  });

  it("ten requests at the same moment from one address: exactly one is admitted", async () => {
    const w = world();
    const results = await Promise.all(Array.from({ length: 10 }, () => admit(w.store, "alice", w.id(), w.now())));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it("when the store fails partway, every place already taken is given back", async () => {
    const w = world();
    // The third reserve (the site's active set) fails once, after the store
    // took the place: the answer was lost, not the write.
    let reserves = 0;
    const flaky: Store = {
      ...w.store,
      reserve: async (...args) => {
        const size = await w.store.reserve(...args);
        if (++reserves === 3) throw new Error("store: timeout");
        return size;
      },
    };
    await expect(admit(flaky, "alice", w.id(), w.now())).rejects.toThrow("store: timeout");
    // Nothing is held: the address can start a session, and has its 5 of the day.
    for (let i = 0; i < 5; i++) {
      const id = w.id();
      expect(await admit(w.store, "alice", id, w.now())).toEqual({ ok: true });
      await endSession(w.store, "alice", id);
    }
    expect(await admit(w.store, "alice", w.id(), w.now())).toEqual({ ok: false, code: "address-day" });
  });
});

describe("limits for the whole site", () => {
  it(`allows ${MAX_ACTIVE_SESSIONS} sessions at once (the plan allows 10), and refuses the next`, async () => {
    expect(MAX_ACTIVE_SESSIONS).toBeLessThan(10);
    const w = world();
    const ids: string[] = [];
    for (let i = 0; i < MAX_ACTIVE_SESSIONS; i++) {
      ids.push(w.id());
      expect(await admit(w.store, `visitor-${i}`, ids[i]!, w.now())).toEqual({ ok: true });
    }
    expect(await admit(w.store, "late", w.id(), w.now())).toEqual({ ok: false, code: "site-active" });
    await endSession(w.store, "visitor-0", ids[0]!);
    expect(await admit(w.store, "late", w.id(), w.now())).toEqual({ ok: true });
  });

  it(`allows ${MAX_SESSIONS_PER_DAY} sessions in 24 hours for the site, and refuses the next`, async () => {
    const w = world();
    for (let i = 0; i < MAX_SESSIONS_PER_DAY; i++) {
      const id = w.id();
      expect(await admit(w.store, `visitor-${i}`, id, w.now())).toEqual({ ok: true });
      await endSession(w.store, `visitor-${i}`, id);
      w.advance(10);
    }
    expect(await admit(w.store, "late", w.id(), w.now())).toEqual({ ok: false, code: "site-day" });
    // A site refusal does not use up the visitor's own day.
    w.advance(DAY_SECONDS);
    expect(await admit(w.store, "late", w.id(), w.now())).toEqual({ ok: true });
  });
});

describe("rate limit of the Bible API proxy", () => {
  it("allows a small burst, then refuses with the seconds to wait", async () => {
    const w = world();
    for (let i = 0; i < PROXY_BURST.max; i++) expect(await proxyAllowed(w.store, "s:1", w.now())).toEqual({ ok: true });
    const refused = await proxyAllowed(w.store, "s:1", w.now());
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.retryAfterSeconds).toBeGreaterThan(0);
    expect(!refused.ok && refused.retryAfterSeconds).toBeLessThanOrEqual(PROXY_BURST.windowSeconds);
    // Another subject is not affected.
    expect(await proxyAllowed(w.store, "s:2", w.now())).toEqual({ ok: true });
    // The next window allows requests again.
    w.advance(PROXY_BURST.windowSeconds);
    expect(await proxyAllowed(w.store, "s:1", w.now())).toEqual({ ok: true });
  });

  it("a held key is stopped by the sustained limit", async () => {
    const w = world();
    let allowed = 0;
    // 5 requests a second for one minute.
    for (let i = 0; i < 300; i++) {
      if ((await proxyAllowed(w.store, "s:1", w.now())).ok) allowed++;
      w.advance(0.2);
    }
    expect(allowed).toBeLessThanOrEqual(PROXY_SUSTAINED.max + PROXY_BURST.max);
    expect(allowed).toBeGreaterThanOrEqual(PROXY_BURST.max);
  });

  it("a wider limit (the address of several sandboxes) allows that many times more", async () => {
    const w = world();
    for (let i = 0; i < PROXY_BURST.max * 5; i++) expect((await proxyAllowed(w.store, "a:1", w.now(), 5)).ok).toBe(true);
    expect((await proxyAllowed(w.store, "a:1", w.now(), 5)).ok).toBe(false);
  });

  it(`the whole site sends at most ${UPSTREAM_PER_MINUTE} requests a minute to the Bible API`, async () => {
    const w = world();
    for (let i = 0; i < UPSTREAM_PER_MINUTE; i++) expect((await upstreamAllowed(w.store, w.now())).ok).toBe(true);
    expect((await upstreamAllowed(w.store, w.now())).ok).toBe(false);
    w.advance(60);
    expect((await upstreamAllowed(w.store, w.now())).ok).toBe(true);
  });
});
