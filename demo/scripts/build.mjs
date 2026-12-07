// The build of the site: static pages and a strict Content-Security-Policy
// without a nonce.
//
// Next.js writes the data of a prerendered page into its HTML as inline
// scripts. A policy with `script-src 'self'` would refuse them; a nonce
// would make every page render on the server for each request. So the build
// runs twice:
//   1. build, and read the inline scripts of the prerendered pages;
//   2. write their SHA-256 to csp-hashes.json, and build again: next.config.ts
//      puts the hashes in the policy.
// Then it checks that every inline script of the final pages is in the
// policy. If one is not, it builds again with the new hashes (two more
// passes at most). If the pages and the policy still differ, the build
// fails: the site never ships with a page its own policy would break.
//
// The cost: the build takes twice as long, and the policy header grows by
// one hash per inline script.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const hashesFile = join(root, "csp-hashes.json");

function pages(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? pages(path) : name.endsWith(".html") ? [path] : [];
  });
}

// The SHA-256 (as a CSP source) of every inline script of the built pages.
export function inlineScriptHashes(appDir = join(root, ".next", "server", "app")) {
  const hashes = new Set();
  for (const page of pages(appDir)) {
    const html = readFileSync(page, "utf8");
    for (const match of html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
      if (match[1] !== "") hashes.add(`sha256-${createHash("sha256").update(match[1]).digest("base64")}`);
    }
  }
  return [...hashes].sort();
}

function build() {
  const result = spawnSync("npx", ["next", "build"], { cwd: root, stdio: "inherit", env: process.env });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // A clean start: nothing of an earlier build is reused.
  rmSync(join(root, ".next"), { recursive: true, force: true });
  rmSync(hashesFile, { force: true });
  build();
  let hashes = inlineScriptHashes();
  // Build with the policy until the pages and the policy agree. One more
  // pass is the normal case; a third pass is allowed, then the build fails.
  for (let pass = 2; ; pass++) {
    writeFileSync(hashesFile, `${JSON.stringify(hashes, null, 2)}
`);
    console.log(`csp: ${hashes.length} inline scripts hashed; build pass ${pass} with the policy`);
    build();
    const final = inlineScriptHashes();
    const missing = final.filter((hash) => !hashes.includes(hash));
    if (missing.length === 0) {
      console.log(`csp: every inline script of the final pages is in the policy (${final.length})`);
      break;
    }
    if (pass >= 4) {
      console.error(`csp: ${missing.length} inline scripts of the final pages are not in the policy. The build is not repeatable.`);
      process.exit(1);
    }
    hashes = final;
  }
}
