// Why: end-to-end smoke test wires getPassage + render with a fixture-backed
// stub so no real HTTP hits CI — REQ-13. The compiled-binary CI step (T-18)
// is the only place real HTTP runs.

import { describe, it, expect } from "bun:test";
import { Layer } from "effect";
import { getPassage } from "@/application/get-passage";
import { HelloAoBibleRepositoryLayer } from "@/api/hello-ao-bible-repository";
import { parseReference } from "@/domain/reference";
import { renderPassage, renderParseError } from "@/cli/render";
import { runAsResult } from "@/runtime/run-as-result";
import { jsonResponse, stubFetch } from "@/testing/stub-layers";
import fixtureJson from "@/api/__fixtures__/john-3-bsb.json" with { type: "json" };

// The real adapter over a fetch stub (provided through a Layer, no global
// patch) that serves the recorded fixture only for the John 3 URL.
const fetch = stubFetch((url) =>
  url.endsWith("/BSB/JHN/3.json") ? jsonResponse(fixtureJson) : jsonResponse({}, 404),
);
const fixtureLayer = HelloAoBibleRepositoryLayer.pipe(Layer.provide(fetch.httpLayer));

describe("smoke — john 3:16 happy path", () => {
  it("getPassage returns ok:true with verse text containing 'loved'", async () => {
    const refResult = parseReference("john 3:16");
    expect(refResult.ok).toBe(true);
    if (!refResult.ok) return;

    const passageResult = await runAsResult(getPassage(refResult.value), fixtureLayer);
    expect(passageResult.ok).toBe(true);
    if (!passageResult.ok) return;

    const rendered = renderPassage(passageResult.value);
    expect(rendered).toContain("loved");
    // stdout has the verse text; stderr is empty (no stderr in this test).
    expect(rendered.length).toBeGreaterThan(0);
  });
});

describe("smoke — xyzzy 99:99 unknown-book error path", () => {
  it("parseReference returns unknown_book for 'xyzzy 99:99'", () => {
    const result = parseReference("xyzzy 99:99");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("unknown_book");
  });

  it("renderParseError output is non-empty and names 'xyzzy'", () => {
    const result = parseReference("xyzzy 99:99");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const msg = renderParseError(result.error);
    expect(msg.length).toBeGreaterThan(0);
    expect(msg).toContain("xyzzy");
  });
});
