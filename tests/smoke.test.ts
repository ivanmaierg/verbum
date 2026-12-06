// Why: end-to-end smoke test wires getPassage + render with a fixture-backed
// stub so no real HTTP hits CI — REQ-13. The compiled-binary CI step (T-18)
// is the only place real HTTP runs.

import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { getPassage } from "@/application/get-passage";
import { createHelloAoBibleRepository } from "@/api/hello-ao-bible-repository";
import { parseReference } from "@/domain/reference";
import { renderPassage, renderParseError } from "@/cli/render";
import fixtureJson from "@/api/__fixtures__/john-3-bsb.json" with { type: "json" };

// The real adapter over a fetch stub that serves the recorded fixture — no real
// HTTP, and the adapter's own content flattening is what gets exercised.
const fixtureRepo = createHelloAoBibleRepository();
const originalFetch = globalThis.fetch;

beforeAll(() => {
  // @ts-expect-error — replacing fetch with a fixture-backed stub
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => fixtureJson });
});

afterAll(() => {
  globalThis.fetch = originalFetch;
});

describe("smoke — john 3:16 happy path", () => {
  it("getPassage returns ok:true with verse text containing 'loved'", async () => {
    const refResult = parseReference("john 3:16");
    expect(refResult.ok).toBe(true);
    if (!refResult.ok) return;

    const passageResult = await getPassage(fixtureRepo, refResult.value);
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
