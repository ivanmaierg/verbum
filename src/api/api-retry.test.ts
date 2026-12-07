// Retries of a request to the Bible API: backoff with jitter, a small number
// of attempts, Retry-After on 429 and 503.

import { describe, it, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { MAX_ATTEMPTS, backoffMs, makeApiClient, retryAfterMs } from "@/api/api-client";

// Runs api.get against a list of answers (one per attempt; the last repeats).
// Waits are recorded, not slept. `random` is the jitter source.
async function getWith(answers: ReadonlyArray<() => Response>, random = 0) {
  let calls = 0;
  const waits: number[] = [];
  const fetchStub = (async () => {
    const answer = answers[Math.min(calls, answers.length - 1)]!;
    calls++;
    return answer();
  }) as unknown as typeof globalThis.fetch;
  const outcome = await Effect.runPromise(
    makeApiClient({
      sleep: (ms) => Effect.sync(() => void waits.push(ms)),
      random: () => random,
    }).pipe(
      Effect.flatMap((api) => api.get("/BSB/JHN/3.json")),
      Effect.result,
      Effect.provide(FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetchStub)))),
    ),
  );
  return { outcome, calls: () => calls, waits };
}

const ok = () => new Response(JSON.stringify({ fine: true }));
const status = (code: number, headers: Record<string, string> = {}) => () => new Response("", { status: code, headers });
const throws = () => {
  throw new Error("connection refused");
};

describe("backoffMs and retryAfterMs", () => {
  it("the wait doubles with each attempt, and the jitter takes off at most half", () => {
    expect([backoffMs(1, 0), backoffMs(1, 0.5), backoffMs(1, 0.999999)]).toEqual([250, 375, 500]);
    expect([backoffMs(2, 0), backoffMs(2, 0.999999)]).toEqual([500, 1000]);
  });

  it("Retry-After is a number of seconds or an HTTP date", () => {
    const now = Date.parse("2026-12-07T10:00:00Z");
    expect(retryAfterMs("2", now)).toBe(2000);
    expect(retryAfterMs("Mon, 07 Dec 2026 10:00:03 GMT", now)).toBe(3000);
    expect(retryAfterMs("Mon, 07 Dec 2026 09:00:00 GMT", now)).toBe(0);
    expect(retryAfterMs(undefined, now)).toBeUndefined();
    expect(retryAfterMs("soon", now)).toBeUndefined();
    expect(retryAfterMs("-5", now)).toBeUndefined();
  });
});

describe("makeApiClient.get retries", () => {
  it("a 503 then a 200: the request is sent again after the backoff, and succeeds", async () => {
    const { outcome, calls, waits } = await getWith([status(503), ok]);
    expect(outcome._tag === "Success" && outcome.success).toEqual({ status: 200, json: { fine: true } });
    expect(calls()).toBe(2);
    expect(waits).toEqual([250]);
  });

  it("the wait grows from one attempt to the next (backoff), with the jitter applied", async () => {
    expect((await getWith([status(503)], 0)).waits).toEqual([250, 500]);
    expect((await getWith([status(503)], 0.5)).waits).toEqual([375, 750]);
  });

  it(`stops after ${MAX_ATTEMPTS} attempts and returns the last answer`, async () => {
    const { outcome, calls } = await getWith([status(429)]);
    expect(MAX_ATTEMPTS).toBe(3);
    expect(calls()).toBe(3);
    expect(outcome._tag === "Success" && outcome.success).toEqual({ status: 429, json: undefined });
  });

  it("a connection error is retried; the last error is returned when every attempt fails", async () => {
    const recovered = await getWith([throws, throws, ok]);
    expect(recovered.calls()).toBe(3);
    expect(recovered.outcome._tag).toBe("Success");
    const down = await getWith([throws]);
    expect(down.calls()).toBe(3);
    expect(down.outcome._tag === "Failure" && down.outcome.failure._tag).toBe("NetworkError");
  });

  it("Retry-After on a 429 or a 503 is obeyed: the wait is at least that long", async () => {
    const limited = await getWith([status(429, { "retry-after": "2" }), ok]);
    expect(limited.waits).toEqual([2000]);
    expect(limited.calls()).toBe(2);
    const unavailable = await getWith([status(503, { "retry-after": "3" }), ok]);
    expect(unavailable.waits).toEqual([3000]);
    // A Retry-After shorter than the backoff does not shorten the wait.
    expect((await getWith([status(429, { "retry-after": "0" }), ok])).waits).toEqual([250]);
  });

  it("a Retry-After longer than 10 seconds is not waited for: no retry, the 429 is returned", async () => {
    const { outcome, calls, waits } = await getWith([status(429, { "retry-after": "3600" }), ok]);
    expect(calls()).toBe(1);
    expect(waits).toEqual([]);
    expect(outcome._tag === "Success" && outcome.success.status).toBe(429);
  });

  it("answers that will not change are not retried: 200, 400, 404, 500", async () => {
    for (const answer of [ok, status(400), status(404), status(500)]) {
      const { calls, waits } = await getWith([answer, ok]);
      expect(calls()).toBe(1);
      expect(waits).toEqual([]);
    }
  });

  it("a response that is not JSON or is too large is not retried", async () => {
    const notJson = await getWith([() => new Response("<html>"), ok]);
    expect(notJson.calls()).toBe(1);
    expect(notJson.outcome._tag).toBe("Failure");
    const tooLarge = await getWith([() => new Response("{}", { headers: { "content-length": "999999999" } }), ok]);
    expect(tooLarge.calls()).toBe(1);
    expect(tooLarge.outcome._tag).toBe("Failure");
  });
});
