// The rules of every request to the Bible API: https base URL, User-Agent,
// no redirect, a time limit and a size limit.

import { describe, it, expect } from "bun:test";
import { ConfigProvider, Effect, Layer, type Duration } from "effect";
import { FetchHttpClient } from "effect/http";
import { DEFAULT_API_BASE_URL, USER_AGENT, apiBaseUrl, makeApiClient, type ApiClientOptions } from "@/api/api-client";
import { LARGE_REQUEST_TIMEOUT, REQUEST_TIMEOUT } from "@/api/api-client";
import { HelloAoBibleRepositoryLayer, makeHelloAoBibleRepositoryWith } from "@/api/hello-ao-bible-repository";
import { BibleRepository } from "@/application/ports/bible-repository";
import { makeBookId } from "@/domain/book-id";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";
import pkg from "../../package.json" with { type: "json" };

interface Call {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

// A fetch stand-in that records the URL and the init of every call.
function recordingFetch(respond: (url: string, init: RequestInit | undefined) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return respond(url, init);
  }) as typeof globalThis.fetch;
  const layer = FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetchStub)));
  return { calls, layer };
}

const ok = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

const getWith = async (
  respond: (url: string, init: RequestInit | undefined) => Response | Promise<Response>,
  options: ApiClientOptions = {},
  path = "/BSB/JHN/3.json",
) => {
  const fetch = recordingFetch(respond);
  const outcome = await Effect.runPromise(
    makeApiClient(options).pipe(
      Effect.flatMap((api) => api.get(path)),
      Effect.result,
      Effect.provide(fetch.layer),
    ),
  );
  return { outcome, calls: fetch.calls };
};

const headerOf = (init: RequestInit | undefined, name: string) => new Headers(init?.headers as HeadersInit).get(name);

describe("apiBaseUrl (VERBUM_API_BASE_URL)", () => {
  it("no setting or an empty setting is the default API", () => {
    expect(apiBaseUrl(undefined)).toEqual({ ok: true, value: "https://bible.helloao.org/api" });
    expect(apiBaseUrl("  ")).toEqual({ ok: true, value: DEFAULT_API_BASE_URL });
  });

  it("an https URL is accepted, without its trailing slash", () => {
    expect(apiBaseUrl("https://demo.example/api/bible/")).toEqual({ ok: true, value: "https://demo.example/api/bible" });
    expect(apiBaseUrl("https://demo.example")).toEqual({ ok: true, value: "https://demo.example" });
  });

  it("anything that is not a plain https URL is refused", () => {
    for (const setting of [
      "http://demo.example/api",
      "file:///etc/passwd",
      "ftp://demo.example",
      "demo.example/api",
      "not a url",
      "https://user:secret@demo.example/api",
      "https://demo.example/api?x=1",
      "https://demo.example/api#frag",
    ]) {
      const result = apiBaseUrl(setting);
      expect(result.ok).toBe(false);
      expect(!result.ok && result.error).toContain("VERBUM_API_BASE_URL must be an https URL");
    }
  });
});

describe("makeApiClient.get", () => {
  it("sends a User-Agent that names verbum and its version", async () => {
    const { calls } = await getWith(() => ok({}));
    expect(USER_AGENT).toBe(`verbum/${pkg.version} (+https://github.com/ivanmaierg/verbum#readme)`);
    expect(headerOf(calls[0]!.init, "user-agent")).toBe(USER_AGENT);
  });

  it("asks fetch to treat a redirect as an error", async () => {
    const { calls } = await getWith(() => ok({}));
    expect(calls[0]!.init?.redirect).toBe("error");
  });

  it("returns the status and the parsed body of a 2xx response; no body for another status", async () => {
    const good = await getWith(() => ok({ a: 1 }));
    expect(good.outcome._tag === "Success" && good.outcome.success).toEqual({ status: 200, json: { a: 1 } });
    const missing = await getWith(() => new Response("nope", { status: 404 }));
    expect(missing.outcome._tag === "Success" && missing.outcome.success).toEqual({ status: 404, json: undefined });
  });

  it("a request that gets no answer fails with NetworkError after the time limit, and is aborted", async () => {
    let aborted = false;
    const { outcome } = await getWith(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
        }),
      { timeout: "30 millis" },
    );
    expect(outcome._tag === "Failure" && outcome.failure).toEqual({ _tag: "NetworkError", message: "the request timed out" });
    expect(aborted).toBe(true);
  });

  it("the time limit of one call can be longer than the default (the translation list)", async () => {
    expect(REQUEST_TIMEOUT).toBe("15 seconds");
    expect(LARGE_REQUEST_TIMEOUT).toBe("60 seconds");
    const slow = () => new Promise<Response>((resolve) => setTimeout(() => resolve(ok({ late: true })), 60));
    const run = async (timeout: Duration.Input) => {
      const fetch = recordingFetch(slow);
      return Effect.runPromise(
        makeApiClient().pipe(
          Effect.flatMap((api) => api.get("/available_translations.json", timeout)),
          Effect.result,
          Effect.provide(fetch.layer),
        ),
      );
    };
    const short = await run("20 millis");
    expect(short._tag === "Failure" && short.failure.message).toBe("the request timed out");
    const long = await run("2 seconds");
    expect(long._tag === "Success" && long.success.json).toEqual({ late: true });
  });

  it("a body that does not end in time also fails with NetworkError", async () => {
    const { outcome } = await getWith(
      () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode("{")) })),
      { timeout: "30 millis" },
    );
    expect(outcome._tag === "Failure" && outcome.failure).toEqual({ _tag: "NetworkError", message: "the request timed out" });
  });

  it("a response that declares more bytes than the limit fails before the body is read", async () => {
    const { outcome } = await getWith(() => new Response("{}", { headers: { "content-length": "5000" } }), {
      maxResponseBytes: 1000,
    });
    expect(outcome._tag === "Failure" && outcome.failure).toEqual({
      _tag: "NetworkError",
      message: "the response is larger than 1000 bytes",
    });
  });

  it("a body that grows past the limit without a declared length fails", async () => {
    const big = JSON.stringify({ text: "x".repeat(5000) });
    const stream = () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          const bytes = new TextEncoder().encode(big);
          for (let at = 0; at < bytes.length; at += 512) controller.enqueue(bytes.slice(at, at + 512));
          controller.close();
        },
      });
    const over = await getWith(() => new Response(stream()), { maxResponseBytes: 1000 });
    expect(over.outcome._tag === "Failure" && over.outcome.failure).toEqual({
      _tag: "NetworkError",
      message: "the response is larger than 1000 bytes",
    });
    // The control: the same body under the limit is read whole.
    const under = await getWith(() => new Response(stream()), { maxResponseBytes: 10_000 });
    expect(under.outcome._tag === "Success" && under.outcome.success.json).toEqual({ text: "x".repeat(5000) });
  });

  it("a body that is not JSON fails with NetworkError", async () => {
    const { outcome } = await getWith(() => new Response("<html>"));
    expect(outcome._tag === "Failure" && outcome.failure).toEqual({ _tag: "NetworkError", message: "the response is not JSON" });
  });

  it("a bad VERBUM_API_BASE_URL fails every request and sends none", async () => {
    const { outcome, calls } = await getWith(() => ok({}), { baseUrlSetting: "http://demo.example/api" });
    expect(outcome._tag === "Failure" && outcome.failure._tag).toBe("NetworkError");
    expect(calls).toEqual([]);
  });
});

describe("the Bible API adapter and VERBUM_API_BASE_URL", () => {
  const jhn = (() => {
    const r = makeBookId("JHN");
    if (!r.ok) throw new Error("test setup");
    return r.value;
  })();

  const requestedWith = async (baseUrlSetting: string | undefined) => {
    const fetch = recordingFetch(() => new Response("{}", { status: 404 }));
    await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* BibleRepository;
        yield* Effect.ignore(repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3));
        yield* Effect.ignore(repo.getBooks(DEFAULT_TRANSLATION_ID));
        yield* Effect.ignore(repo.getTranslations());
      }).pipe(
        Effect.provide(
          Layer.effect(BibleRepository, makeHelloAoBibleRepositoryWith({ baseUrlSetting })).pipe(Layer.provide(fetch.layer)),
        ),
      ),
    );
    return fetch.calls.map((c) => c.url);
  };

  it("without the variable, requests go to the default API as before", async () => {
    expect(await requestedWith(undefined)).toEqual([
      "https://bible.helloao.org/api/BSB/JHN/3.json",
      "https://bible.helloao.org/api/BSB/books.json",
      "https://bible.helloao.org/api/available_translations.json",
    ]);
  });

  it("with an https base URL, every request goes under it", async () => {
    expect(await requestedWith("https://demo.example/api/bible/")).toEqual([
      "https://demo.example/api/bible/BSB/JHN/3.json",
      "https://demo.example/api/bible/BSB/books.json",
      "https://demo.example/api/bible/available_translations.json",
    ]);
  });

  it("with an http base URL, no request is sent", async () => {
    expect(await requestedWith("http://demo.example/api")).toEqual([]);
  });

  // The adapter of the app (HelloAoBibleRepositoryLayer) reads the variable
  // from the environment: here, an environment that holds only `value`.
  const requestedByAppLayer = async (value: string | undefined) => {
    const env: Record<string, string> = value === undefined ? {} : { VERBUM_API_BASE_URL: value };
    const fetch = recordingFetch(() => new Response("{}", { status: 404 }));
    await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* BibleRepository;
        yield* Effect.ignore(repo.getChapter(DEFAULT_TRANSLATION_ID, jhn, 3));
      }).pipe(
        Effect.provide(
          HelloAoBibleRepositoryLayer.pipe(
            Layer.provide(fetch.layer),
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
          ),
        ),
      ),
    );
    return fetch.calls.map((c) => c.url);
  };

  it("the app's adapter reads VERBUM_API_BASE_URL from the environment", async () => {
    expect(await requestedByAppLayer(undefined)).toEqual(["https://bible.helloao.org/api/BSB/JHN/3.json"]);
    expect(await requestedByAppLayer("https://mirror.example/v1")).toEqual(["https://mirror.example/v1/BSB/JHN/3.json"]);
    expect(await requestedByAppLayer("http://mirror.example/v1")).toEqual([]);
    expect(await requestedByAppLayer("")).toEqual(["https://bible.helloao.org/api/BSB/JHN/3.json"]);
  });
});
