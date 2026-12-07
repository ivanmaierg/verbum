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

export interface ApiClientOptions {
  // The value of VERBUM_API_BASE_URL, if any.
  readonly baseUrlSetting?: string | undefined;
  // For tests: one time limit for every request.
  readonly timeout?: Duration.Input;
  readonly maxResponseBytes?: number;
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

    // get — one GET of `path` (it starts with "/") under the base URL, within
    // `timeout` for the whole request, body included.
    const get = (path: string, timeout: Duration.Input = REQUEST_TIMEOUT): Effect.Effect<ApiResponse, NetworkError> =>
      Effect.gen(function* () {
        // A bad VERBUM_API_BASE_URL fails every request: verbum never falls
        // back to another host than the one the user asked for.
        if (!base.ok) return yield* Effect.fail(networkError(base.error));
        const res = yield* client
          .get(`${base.value}${path}`, { headers: { "user-agent": USER_AGENT } })
          .pipe(Effect.mapError((e) => networkError(e.message)));
        if (res.status < 200 || res.status >= 300) return { status: res.status, json: undefined };
        const declared = Number(res.headers["content-length"]);
        if (Number.isFinite(declared) && declared > limit) {
          return yield* Effect.fail(networkError(`the response is larger than ${limit} bytes`));
        }
        const text = yield* readBody(res.stream, limit);
        const json = yield* Effect.try({
          try: () => JSON.parse(text) as unknown,
          catch: () => networkError("the response is not JSON"),
        });
        return { status: res.status, json };
      }).pipe(
        // A redirect is an error, not a new request: a response can never
        // send verbum to another host or to plain http.
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.timeoutOrElse({
          duration: options.timeout ?? timeout,
          orElse: () => Effect.fail(networkError("the request timed out")),
        }),
      );

    return { get };
  });

export type ApiClient = Effect.Success<ReturnType<typeof makeApiClient>>;
