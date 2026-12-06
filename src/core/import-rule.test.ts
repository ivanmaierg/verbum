// The dependency rule (plan §11, opencode's client/core split): clients —
// src/cli and src/tui — drive verbum through @/core and the pure @/domain.
// They never import use cases (@/application), adapters (@/api) or the
// composition root (@/runtime). Test files may (they wire stub Layers).

import { describe, it, expect } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(import.meta.dir, "..");
const CLIENT_DIRS = ["cli", "tui"];
const FORBIDDEN = /from\s+["']@\/(application|api|runtime)(\/[^"']*)?["']/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("import rule: clients depend only on @/core and @/domain", () => {
  it("no file in src/cli or src/tui imports @/application, @/api or @/runtime", () => {
    const violations = CLIENT_DIRS.flatMap((dir) => sourceFiles(join(SRC, dir))).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(FORBIDDEN)].map(
        (m) => `${relative(SRC, file)}: ${m[0]}`,
      ),
    );
    expect(violations).toEqual([]);
  });

  it("the rule catches a forbidden import (guards the regex itself)", () => {
    expect('import { x } from "@/api/hello-ao-bible-repository";'.match(FORBIDDEN)).not.toBeNull();
    expect('import { x } from "@/core/verbum";'.match(FORBIDDEN)).toBeNull();
  });
});
