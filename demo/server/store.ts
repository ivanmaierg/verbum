// The store behind the limits and the session records. The interface is a
// few atomic operations; the limit logic (limits.ts) is plain TypeScript on
// top of them, so it is the same code with the memory store (tests, local
// dev) and with Upstash Redis (production).

export interface Store {
  // Adds `member` (stamped `now`) to the set `key`, after dropping every
  // member stamped before `expiredBefore`. Returns the size of the set with
  // the new member in it. The key expires after `ttlSeconds` without a write.
  // One atomic step.
  reserve(key: string, member: string, now: number, expiredBefore: number, ttlSeconds: number): Promise<number>;
  // Removes `member` from the set `key`.
  release(key: string, member: string): Promise<void>;
  // Adds 1 to the counter `key` and returns it. A new counter expires after
  // `ttlSeconds`. One atomic step.
  count(key: string, ttlSeconds: number): Promise<number>;
  put(key: string, value: string, ttlSeconds: number): Promise<void>;
  get(key: string): Promise<string | undefined>;
  remove(key: string): Promise<void>;
}

// The store in memory: tests and the local dev server. `clock` gives the
// time in milliseconds (tests move it).
export function memoryStore(clock: () => number = Date.now): Store {
  const sets = new Map<string, { members: Map<string, number>; expiresAt: number }>();
  const values = new Map<string, { value: string; expiresAt: number }>();
  const live = <T extends { expiresAt: number }>(map: Map<string, T>, key: string): T | undefined => {
    const entry = map.get(key);
    if (entry !== undefined && entry.expiresAt <= clock()) {
      map.delete(key);
      return undefined;
    }
    return entry;
  };
  return {
    async reserve(key, member, now, expiredBefore, ttlSeconds) {
      const set = live(sets, key) ?? { members: new Map<string, number>(), expiresAt: 0 };
      for (const [m, stamp] of set.members) if (stamp < expiredBefore) set.members.delete(m);
      set.members.set(member, now);
      set.expiresAt = clock() + ttlSeconds * 1000;
      sets.set(key, set);
      return set.members.size;
    },
    async release(key, member) {
      live(sets, key)?.members.delete(member);
    },
    async count(key, ttlSeconds) {
      const entry = live(values, key) ?? { value: "0", expiresAt: clock() + ttlSeconds * 1000 };
      entry.value = String(Number(entry.value) + 1);
      values.set(key, entry);
      return Number(entry.value);
    },
    async put(key, value, ttlSeconds) {
      values.set(key, { value, expiresAt: clock() + ttlSeconds * 1000 });
    },
    async get(key) {
      return live(values, key)?.value;
    },
    async remove(key) {
      values.delete(key);
    },
  };
}

// The store on Upstash Redis, through its REST API. Each operation is one
// HTTPS request; `reserve` and `count` are one MULTI/EXEC transaction, so
// they are atomic. The URL and the token come from the environment of the
// Vercel project (the Upstash integration sets them); they never reach the
// browser or a sandbox.
export function upstashStore(url: string, token: string, fetchImpl: typeof fetch = fetch): Store {
  const base = url.replace(/\/+$/, "");
  const call = async (path: string, body: unknown): Promise<unknown> => {
    const res = await fetchImpl(`${base}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`store: HTTP ${res.status}`);
    return res.json();
  };
  const command = async (...args: ReadonlyArray<string | number>) => {
    const answer = (await call("", args)) as { result?: unknown; error?: string };
    if (answer.error !== undefined) throw new Error("store: command failed");
    return answer.result;
  };
  const transaction = async (commands: ReadonlyArray<ReadonlyArray<string | number>>) => {
    const answers = (await call("/multi-exec", commands)) as ReadonlyArray<{ result?: unknown; error?: string }>;
    if (!Array.isArray(answers) || answers.some((a) => a.error !== undefined)) throw new Error("store: transaction failed");
    return answers.map((a) => a.result);
  };
  return {
    async reserve(key, member, now, expiredBefore, ttlSeconds) {
      const results = await transaction([
        ["ZREMRANGEBYSCORE", key, "-inf", `(${expiredBefore}`],
        ["ZADD", key, now, member],
        ["ZCARD", key],
        ["EXPIRE", key, ttlSeconds],
      ]);
      return Number(results[2]);
    },
    async release(key, member) {
      await command("ZREM", key, member);
    },
    async count(key, ttlSeconds) {
      const results = await transaction([
        ["SET", key, 0, "EX", ttlSeconds, "NX"],
        ["INCR", key],
      ]);
      return Number(results[1]);
    },
    async put(key, value, ttlSeconds) {
      await command("SET", key, value, "EX", ttlSeconds);
    },
    async get(key) {
      const result = await command("GET", key);
      return typeof result === "string" ? result : undefined;
    },
    async remove(key) {
      await command("DEL", key);
    },
  };
}
