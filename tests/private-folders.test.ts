// The cache folder holds which chapters a person reads. A folder that verbum
// creates is private (0700); a folder that already exists keeps its mode, since
// $VERBUM_CACHE_DIR can name a folder other programs use.

import { describe, it, expect, afterAll, setDefaultTimeout } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "verbum-folders-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

// Each test starts verbum as a process: seconds on a busy machine.
setDefaultTimeout(30_000);

const ENTRY = join(import.meta.dir, "..", "src", "index.ts");

function cacheClear(cacheDir: string): number {
  const p = Bun.spawnSync(["bun", ENTRY, "cache", "clear"], {
    env: { ...process.env, VERBUM_CACHE_DIR: cacheDir, VERBUM_CONFIG_DIR: join(root, "config"), NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  return p.exitCode ?? 1;
}

describe("the cache folder", () => {
  it("is created private (0700)", () => {
    const dir = join(root, "new", "cache");
    expect(cacheClear(dir)).toBe(0);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  it("keeps the mode of a folder that already exists", () => {
    const dir = join(root, "shared");
    mkdirSync(dir);
    chmodSync(dir, 0o755);
    expect(cacheClear(dir)).toBe(0);
    expect(statSync(dir).mode & 0o777).toBe(0o755);
  });
});
