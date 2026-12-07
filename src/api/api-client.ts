// Why: one place sends every request to the Bible API, so the rules of a
// request hold for all of them: an https base URL, a User-Agent that names
// verbum, no redirect, a time limit and a size limit on the response.
// The API is a free service that belongs to someone else; verbum is a guest.

import { Effect, Schema, Stream, type Duration } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { NetworkError } from "@/domain/errors";
import type { Result } from "@/domain/result";
import pkg from "../../package.json" with { type: "json" };

export const DEFAULT_API_BASE_URL = "https://bible.helloao.org/api";

// The environment variable that points verbum at another copy of the API
// (a mirror or a caching proxy). Only an https URL is accepted.
export const API_BASE_URL_VARIABLE = "VERBUM_API_BASE_URL";

// The API owner can see which client sends a request, and where to find it.
export const USER_AGENT = `verbum/${pkg.version} (+${pkg.homepage})`;

// A chapter is a few KB and answers in well under a second. The translation
// list is the largest response (about 1.3 MB): it gets a longer time limit,
// so a slow connection (down to about 25 KB/s) can still load it.
export const REQUEST_TIMEOUT: Duration.Input = "15 seconds";
export const LARGE_REQUEST_TIMEOUT: Duration.Input = "60 seconds";
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

// apiBaseUrl — the base URL for a setting of VERBUM_API_BASE_URL. No setting
// (or an empty one) is the default. A setting must be an https URL without
// credentials, query or fragment; anything else is an error message.
export function apiBaseUrl(setting: string | undefined): Result<string, string> {
  if (setting === undefined || setting.trim() === "") return { ok: true, value: DEFAULT_API_BASE_URL };
  const refuse = (): Result<string, string> => ({
    ok: false,
    error: `${API_BASE_URL_VARIABLE} must be an https URL without credentials, query or fragment`,
  });
  let url: URL;
  try {
    url = new URL(setting.trim());
  } catch {
    return refuse();
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    return refuse();
  }
  return { ok: true, value: `${url.origin}${url.pathname.replace(/\/+$/, "")}` };
}

// Retries. A request that fails for a passing reason (no connection, no
// answer in time, 429 Too Many Requests, 503 Service Unavailable) is sent
// again, at most MAX_ATTEMPTS times in all. The wait before attempt n + 1 is
// RETRY_BASE_DELAY_MS × 2^(n − 1), shortened by a random part of up to half
// (jitter), so many clients do not come back at the same moment.
// A Retry-After header on a 429 or 503 is obeyed: the wait is at least that
// long. When the server asks for more than MAX_RETRY_AFTER_MS, verbum does
// not wait and does not ask again: the caller gets the answer as it is.
export const MAX_ATTEMPTS = 3;
export const RETRY_BASE_DELAY_MS = 500;
export const MAX_RETRY_AFTER_MS = 10_000;
const RETRY_STATUSES = new Set([429, 503]);

// retryAfterMs — the wait a Retry-After header asks for, in milliseconds:
// a number of seconds or an HTTP date. undefined when there is no usable value.
export function retryAfterMs(header: string | undefined, now: number): number | undefined {
  if (header === undefined || header.trim() === "") return undefined;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds)) return seconds >= 0 ? Math.round(seconds * 1000) : undefined;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

// backoffMs — the wait before the attempt that follows attempt `attempt`
// (1 for the first), with `random` in [0, 1).
export function backoffMs(attempt: number, random: number): number {
  const full = RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
  return Math.round(full * (0.5 + random / 2));
}

export interface ApiClientOptions {
  // The value of VERBUM_API_BASE_URL, if any.
  readonly baseUrlSetting?: string | undefined;
  // For tests: one time limit for every request.
  readonly timeout?: Duration.Input;
  readonly maxResponseBytes?: number;
  // For tests: how to wait, and the source of the jitter.
  readonly sleep?: (ms: number) => Effect.Effect<void>;
  readonly random?: () => number;
}

// What the adapter needs from a response: the status, and the parsed JSON
// body of a 2xx response (undefined for every other status).
export interface ApiResponse {
  readonly status: number;
  readonly json: unknown;
}

type NetworkError = typeof NetworkError.Type;
const isNetworkError = Schema.is(NetworkError);
const networkError = (message: string): NetworkError => NetworkError.make({ message });

// A failed attempt: the error for the caller, and whether another attempt
// can help (a connection problem or a timeout can pass; a response that is
// too large or is not JSON will be the same next time).
interface Failed {
  readonly error: NetworkError;
  readonly retryable: boolean;
}
const failed = (message: string, retryable: boolean): Failed => ({ error: networkError(message), retryable });

// The body as text, read chunk by chunk: the read stops with an error as soon
// as the body is larger than `limit`, so a huge response is never held.
const readBody = (stream: Stream.Stream<Uint8Array, unknown>, limit: number) =>
  Effect.gen(function* () {
    const chunks: Uint8Array[] = [];
    let total = 0;
    yield* stream.pipe(
      Stream.runForEach((chunk) => {
        total += chunk.byteLength;
        if (total > limit) return Effect.fail(networkError(`the response is larger than ${limit} bytes`));
        chunks.push(chunk);
        return Effect.void;
      }),
      Effect.mapError((e) => (isNetworkError(e) ? e : networkError(e instanceof Error ? e.message : String(e)))),
    );
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
  });

export const makeApiClient = (options: ApiClientOptions = {}) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const base = apiBaseUrl(options.baseUrlSetting);
    const limit = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;

    const sleep = options.sleep ?? ((ms: number) => Effect.sleep(ms));
    const random = options.random ?? Math.random;

    // once — one GET of `url` within `timeout` (the whole request, body
    // included), no retry. `retryAfter` is the wait a 429 or 503 response
    // asks for.
    const once = (
      url: string,
      timeout: Duration.Input,
    ): Effect.Effect<ApiResponse & { readonly retryAfter?: number | undefined }, Failed> =>
      Effect.gen(function* () {
        const res = yield* client
          .get(url, { headers: { "user-agent": USER_AGENT } })
          .pipe(Effect.mapError((e) => failed(e.message, true)));
        if (res.status < 200 || res.status >= 300) {
          return { status: res.status, json: undefined, retryAfter: retryAfterMs(res.headers["retry-after"], Date.now()) };
        }
        const declared = Number(res.headers["content-length"]);
        if (Number.isFinite(declared) && declared > limit) {
          return yield* Effect.fail(failed(`the response is larger than ${limit} bytes`, false));
        }
        const text = yield* readBody(res.stream, limit).pipe(Effect.mapError((error) => ({ error, retryable: false })));
        const json = yield* Effect.try({
          try: () => JSON.parse(text) as unknown,
          catch: () => failed("the response is not JSON", false),
        });
        return { status: res.status, json };
      }).pipe(
        // A redirect is an error, not a new request: a response can never
        // send verbum to another host or to plain http.
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.timeoutOrElse({
          duration: options.timeout ?? timeout,
          orElse: () => Effect.fail(failed("the request timed out", true)),
        }),
      );

    // attempt — attempt number `n` of `url`, then the next one when the
    // outcome can pass and attempts are left.
    const attempt = (url: string, timeout: Duration.Input, n: number): Effect.Effect<ApiResponse, NetworkError> =>
      once(url, timeout).pipe(
        Effect.matchEffect({
          onFailure: ({ error, retryable }) =>
            retryable && n < MAX_ATTEMPTS
              ? Effect.andThen(sleep(backoffMs(n, random())), attempt(url, timeout, n + 1))
              : Effect.fail(error),
          onSuccess: ({ status, json, retryAfter }) => {
            const answer: ApiResponse = { status, json };
            if (!RETRY_STATUSES.has(status) || n >= MAX_ATTEMPTS) return Effect.succeed(answer);
            if (retryAfter !== undefined && retryAfter > MAX_RETRY_AFTER_MS) return Effect.succeed(answer);
            const wait = Math.max(backoffMs(n, random()), retryAfter ?? 0);
            return Effect.andThen(sleep(wait), attempt(url, timeout, n + 1));
          },
        }),
      );

    // get — a GET of `path` (it starts with "/") under the base URL, with
    // the retries above. Each attempt has `timeout` for the whole request.
    const get = (path: string, timeout: Duration.Input = REQUEST_TIMEOUT): Effect.Effect<ApiResponse, NetworkError> =>
      // A bad VERBUM_API_BASE_URL fails every request: verbum never falls
      // back to another host than the one the user asked for.
      base.ok ? attempt(`${base.value}${path}`, timeout, 1) : Effect.fail(networkError(base.error));

    return { get };
  });

export type ApiClient = Effect.Success<ReturnType<typeof makeApiClient>>;
