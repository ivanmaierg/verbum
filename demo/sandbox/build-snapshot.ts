// Builds the sandbox snapshot of the demo: the verbum binary, the bridge
// binary, a synced translation and the unprivileged user. A session starts
// from this snapshot, so it needs no build and no download.
//
// PART 2 ONLY. This script creates a Vercel Sandbox and a snapshot. It was
// written in Part 1 and has never been run. Run it after Ivan signs in and
// links the project (README.md):
//
//   cd demo && bun run sandbox/build-snapshot.ts
//
// It prints the snapshot id. Put it in the project's environment as
// DEMO_SNAPSHOT_ID.
//
// Everything is pinned: the verbum commit, the Bun release and its SHA-256.
// The binary is built inside the sandbox (Linux), not on a laptop.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Sandbox } from "@vercel/sandbox";
import { SANDBOX_BRIDGE, SANDBOX_CACHE_DIR, SANDBOX_CONFIG_DIR, SANDBOX_USER, SANDBOX_VERBUM } from "../server/config";

// The commit of verbum to build. It must hold the security fixes (PRs #46 to
// #50). Change it on purpose, in a reviewed commit.
const VERBUM_REPOSITORY = "https://github.com/ivanmaierg/verbum.git";
const VERBUM_COMMIT = "5c07babb49e0cced06b52453d5bfaefde66f1a86"; // main after PR #50

// Bun, from its GitHub release, checked against the SHA-256 the release
// publishes (SHASUMS256.txt of bun-v1.3.14).
const BUN_VERSION = "1.3.14";
const BUN_ZIP = `https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/bun-linux-x64.zip`;
const BUN_SHA256 = "951ee2aee855f08595aeec6225226a298d3fea83a3dcd6465c09cbccdf7e848f";

// The translation a session can read with no network at all.
const SEED_TRANSLATION = "BSB";

// The build sandbox may reach only what the build needs.
const BUILD_EGRESS = ["github.com", "codeload.github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com", "registry.npmjs.org", "bible.helloao.org"];

async function main() {
  const sandbox = await Sandbox.create({
    ports: [],
    timeout: 20 * 60 * 1000,
    resources: { vcpus: 2 },
    networkPolicy: { allow: BUILD_EGRESS },
    persistent: false,
  });
  const run = async (cmd: string, args: string[], options: { sudo?: boolean; cwd?: string; env?: Record<string, string> } = {}) => {
    const result = await sandbox.runCommand({ cmd, args, ...options });
    if (result.exitCode !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (${result.exitCode}): ${await result.stderr()}`);
    return result.stdout();
  };
  try {
    // Bun, verified.
    await run("curl", ["-fsSL", "--proto", "=https", "-o", "/tmp/bun.zip", BUN_ZIP]);
    const sum = (await run("sha256sum", ["/tmp/bun.zip"])).split(" ")[0];
    if (sum !== BUN_SHA256) throw new Error(`bun: checksum mismatch (${sum})`);
    await run("unzip", ["-q", "-o", "/tmp/bun.zip", "-d", "/tmp"]);
    const bun = "/tmp/bun-linux-x64/bun";

    // verbum at the pinned commit, with its lockfile.
    await run("git", ["clone", "--quiet", VERBUM_REPOSITORY, "/tmp/verbum"]);
    await run("git", ["checkout", "--quiet", VERBUM_COMMIT], { cwd: "/tmp/verbum" });
    await run(bun, ["install", "--frozen-lockfile"], { cwd: "/tmp/verbum" });
    await run(bun, ["test"], { cwd: "/tmp/verbum" });
    await run("mkdir", ["-p", "/opt/verbum"], { sudo: true });
    await run("chmod", ["777", "/opt/verbum"], { sudo: true });
    await run(bun, ["build", "--compile", "src/index.ts", "--outfile", SANDBOX_VERBUM], { cwd: "/tmp/verbum" });

    // The bridge, from this repository (not from the network).
    await sandbox.writeFiles([{ path: "/tmp/bridge.ts", content: Buffer.from(readFileSync(join(import.meta.dir, "bridge.ts"))) }]);
    await run(bun, ["build", "--compile", "/tmp/bridge.ts", "--outfile", SANDBOX_BRIDGE]);

    // The unprivileged user, and a synced translation in the cache.
    await sandbox.createUser(SANDBOX_USER);
    await run(SANDBOX_VERBUM, ["sync", SEED_TRANSLATION], { env: { VERBUM_CACHE_DIR: SANDBOX_CACHE_DIR } });
    await run(SANDBOX_VERBUM, ["john", "3:16"], { env: { VERBUM_CACHE_DIR: SANDBOX_CACHE_DIR } });
    await run("mkdir", ["-p", SANDBOX_CONFIG_DIR], { sudo: true });
    // The binaries belong to root and cannot be changed by the demo user.
    // The cache and the config are the demo user's.
    await run("chown", ["-R", "root:root", "/opt/verbum"], { sudo: true });
    await run("chmod", ["755", "/opt/verbum", SANDBOX_VERBUM, SANDBOX_BRIDGE], { sudo: true });
    await run("chown", ["-R", `${SANDBOX_USER}:${SANDBOX_USER}`, SANDBOX_CACHE_DIR, `/home/${SANDBOX_USER}`], { sudo: true });
    // Nothing of the build stays: no source, no toolchain, no package cache.
    await run("rm", ["-rf", "/tmp/verbum", "/tmp/bun.zip", "/tmp/bun-linux-x64", "/tmp/bridge.ts"], { sudo: true });

    const snapshot = await sandbox.snapshot();
    console.log(`DEMO_SNAPSHOT_ID=${snapshot.snapshotId}`);
  } catch (error) {
    await sandbox.stop().catch(() => {});
    throw error;
  }
}

await main();
