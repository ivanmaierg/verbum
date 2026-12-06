// Why: the exit-code contract and the --format flag, end to end through run()
// with the real adapter over a stub fetch (no network).

import { describe, it, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { ChapterCache } from "@/api/cached-bible-repository";
import { CacheError } from "@/domain/errors";
import { run } from "@/cli/run";
import { HelloAoBibleRepositoryLayer } from "@/api/hello-ao-bible-repository";
import { jsonResponse, noCacheLayer, stubFetch } from "@/testing/stub-layers";
import { captureOutput } from "@/testing/capture-output";
import fixtureJson from "@/api/__fixtures__/john-3-bsb.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };

const fetch = stubFetch((url) =>
  url.endsWith("/BSB/JHN/3.json") ? jsonResponse(fixtureJson) : jsonResponse({}, 404),
);
const layer = Layer.merge(
  HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer)),
  noCacheLayer,
);
const verbum = (...argv: string[]) => captureOutput(() => run(argv, layer));

const JOHN_3_16 =
  "For God so loved the world that He gave His one and only Son, that everyone who believes in Him shall not perish but have eternal life.";

describe("verbum <reference>", () => {
  it("prints the verse and exits 0 (default text format)", async () => {
    const { result, stdout, stderr } = await verbum("john", "3:16");
    expect(result).toBe(0);
    expect(stdout).toBe(JOHN_3_16 + "\n");
    expect(stderr).toBe("");
  });

  it("--format json prints one JSON object", async () => {
    const { result, stdout } = await verbum("john", "3:16", "--format", "json");
    expect(result).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      reference: "John 3:16",
      translation: "BSB",
      book: "JHN",
      chapter: 3,
      verses: [{ number: 16, text: JOHN_3_16 }],
    });
  });

  it("--format markdown, flag before the reference", async () => {
    const { result, stdout } = await verbum("--format", "markdown", "john", "3:16");
    expect(result).toBe(0);
    expect(stdout).toBe(`> ${JOHN_3_16}\n>\n> — John 3:16 (BSB)\n`);
  });

  it("unknown book → exit 2, message on stderr, nothing on stdout", async () => {
    const { result, stdout, stderr } = await verbum("xyzzy", "99:99");
    expect(result).toBe(2);
    expect(stderr).toContain('unknown book "xyzzy"');
    expect(stdout).toBe("");
  });

  it("missing verse → exit 1 (repository error) with the message on stderr", async () => {
    const { result, stderr } = await verbum("john", "3:99");
    expect(result).toBe(1);
    expect(stderr).toContain("verse not found");
  });

  it("chapter the API does not have (404) → exit 1", async () => {
    const { result, stderr } = await verbum("john", "4:1");
    expect(result).toBe(1);
    expect(stderr).toContain("chapter 4 not found");
  });

  it("an invalid --format value → exit 2", async () => {
    const { result, stdout, stderr } = await verbum("--format", "xml", "john", "3:16");
    expect(result).toBe(2);
    expect(stdout + stderr).toContain('Invalid value for flag --format: "xml"');
  });

  it("an unknown flag → exit 2", async () => {
    const { result } = await verbum("--bogus", "john", "3:16");
    expect(result).toBe(2);
  });

  it("only a flag, no reference → exit 2 (empty reference)", async () => {
    const { result, stderr } = await verbum("--format", "json");
    expect(result).toBe(2);
    expect(stderr).toContain("reference cannot be empty");
  });

  it("--version prints the package version and exits 0", async () => {
    const { result, stdout } = await verbum("--version");
    expect(result).toBe(0);
    expect(stdout).toContain(pkg.version);
  });

  it("--help lists the vod subcommand and the --format flag and exits 0", async () => {
    const { result, stdout } = await verbum("--help");
    expect(result).toBe(0);
    expect(stdout).toContain("vod");
    expect(stdout).toContain("--format");
  });
});

describe("verbum cache clear", () => {
  const repoLayer = HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer));

  it("clears the cache, names its location and exits 0", async () => {
    let cleared = 0;
    const cache = Layer.succeed(ChapterCache, {
      location: "/tmp/verbum-test-cache",
      clear: Effect.sync(() => {
        cleared++;
      }),
    });
    const { result, stdout } = await captureOutput(() =>
      run(["cache", "clear"], Layer.merge(repoLayer, cache)),
    );
    expect(result).toBe(0);
    expect(cleared).toBe(1);
    expect(stdout).toBe("Cleared the chapter cache (/tmp/verbum-test-cache).\n");
  });

  it("a cache that cannot be cleared → exit 1 with the reason on stderr", async () => {
    const cache = Layer.succeed(ChapterCache, {
      location: "/x",
      clear: Effect.fail(CacheError.make({ message: "permission denied" })),
    });
    const { result, stderr } = await captureOutput(() =>
      run(["cache", "clear"], Layer.merge(repoLayer, cache)),
    );
    expect(result).toBe(1);
    expect(stderr).toContain("could not clear the chapter cache — permission denied");
  });
});
