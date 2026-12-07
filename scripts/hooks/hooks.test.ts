// Tests of the git hooks: for each rule, a case that must be blocked and a
// case that must pass. The first part tests the rules; the second drives real
// git commands in temporary repositories with core.hooksPath pointing here.
// Run: bun test ./scripts/hooks (needs gitleaks: bun run hooks:install).
//
// Private strings are built at run time, so this file itself passes the
// private-pattern check.

import { describe, it, expect, afterAll, setDefaultTimeout } from "bun:test";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitleaks, keptMessage, pinnedGitleaksVersion, withoutGitVariables } from "./check";
import {
  addedLines,
  blockedPath,
  commitMessageProblem,
  LINE_RULES,
  localRules,
  privateFindings,
  MAX_FILE_BYTES,
  refProblem,
  sizeProblem,
  termRules,
} from "./rules";

const HOOKS = import.meta.dir;
const home = (name: string) => ["", "Users", name, "src"].join("/");
const linuxHome = (name: string) => ["", "home", name, "x"].join("/");
const mail = (user: string, domain: string) => `${user}@${domain}`;
const fakeToken = () => `ghp_${randomBytes(27).toString("base64").replace(/[^A-Za-z0-9]/g, "x").slice(0, 36)}`;
const flagged = (line: string) => LINE_RULES.filter((r) => r.test(line)).map((r) => r.rule);

// ── Rules ──────────────────────────────────────────────────────────────────

describe("commit messages (Conventional Commits)", () => {
  it("passes type: description, with a scope, with !, with a body, and git's own messages", () => {
    for (const m of [
      "feat: add the verse of the day",
      "fix(cache): clear removes only the files verbum wrote",
      "refactor(tui)!: drop the old reader",
      "docs: a title\n\nA body after a blank line.\n\nCo-Authored-By: A <a@example.com>",
      "chore: x\n# a comment line from git\n",
      "Merge pull request #55 from owner/branch",
      "Merge branch 'main' into feat/x",
      'Revert "feat: add x"',
      "fixup! feat: add x",
      "squash! fix: y",
    ]) {
      expect([m, commitMessageProblem(m)]).toEqual([m, null]);
    }
  });

  it("blocks a message without a type, with an unknown type, without the space, with an empty scope, or with no blank line before the body", () => {
    for (const m of ["update stuff", "feature: add x", "Feat: add x", "feat:add x", "feat(): add x", "feat: ", "feat: x\nbody on line two"]) {
      expect([m, commitMessageProblem(m)]).not.toEqual([m, null]);
    }
  });

  it("blocks an empty message (only comments)", () => {
    expect(commitMessageProblem("# Please enter the commit message\n\n")).toBe("the message is empty");
  });
});

describe("file names that never belong in the repository", () => {
  it("blocks environment files, keys, local agent files, local feature documents and the Vercel link", () => {
    for (const p of [".env", "demo/.env.local", ".env.production", "certs/server.pem", "deploy.key", "id_ed25519", ".ssh/id_rsa", ".claude/settings.local.json", ".atl/skill-registry.md", "odd/tasks/x.md", "demo/.vercel/project.json"]) {
      expect([p, blockedPath(p)]).not.toEqual([p, null]);
    }
  });

  it("passes example environment files, shared agent settings and ordinary files", () => {
    for (const p of [".env.example", "demo/.env.sample", ".claude/settings.json", "src/odd.ts", "docs/odd-notes.md", "README.md", "src/api/keys.ts"]) {
      expect([p, blockedPath(p)]).toEqual([p, null]);
    }
  });
});

describe("private data in added lines", () => {
  it("blocks the home folder of a person on macOS, Linux and Windows", () => {
    for (const line of [`const dir = "${home("alice")}";`, `cd ${linuxHome("bob")}`, ["C:", "Users", "carol", "x"].join("\\")]) {
      expect(flagged(line).some((r) => r.includes("home folder"))).toBe(true);
    }
  });

  it("passes the demo user, the CI runner, the shared folder, ~, $HOME and URL paths", () => {
    for (const line of [linuxHome("demo"), linuxHome("runner"), home("Shared"), "~/Library/Caches/verbum", "$HOME/.config/verbum", "https://example.com/Users/list"]) {
      expect([line, flagged(line)]).toEqual([line, []]);
    }
  });

  it("blocks a temporary folder of one machine and passes /tmp", () => {
    expect(flagged(["", "var", "folders", "w3", "T", "x"].join("/")).length).toBe(1);
    expect(flagged(["", "private", "tmp", "session", "x"].join("/")).length).toBe(1);
    expect(flagged("/tmp/verbum-test-cache")).toEqual([]);
  });

  it("blocks a personal e-mail address and passes example and noreply addresses", () => {
    expect(flagged(mail("someone", "gmail.com")).length).toBe(1);
    expect(flagged(mail("someone", "proton.me")).length).toBe(1);
    for (const line of [mail("user", "example.com"), mail("61503872+someone", "users.noreply.github.com"), mail("noreply", "anthropic.com"), mail("secret", "demo.example")]) {
      expect([line, flagged(line)]).toEqual([line, []]);
    }
  });

  it("applies local patterns, which never live in the repository", () => {
    const rules = localRules("# private words\nacme\\s+corp\n\n", ".git/info/private-patterns");
    expect(rules.length).toBe(1);
    expect(rules[0]!.test("Made at ACME  Corp")).toBe(true);
    expect(rules[0]!.test("Made at home")).toBe(false);
    expect(() => localRules("(unclosed", "VERBUM_PRIVATE_PATTERNS")).toThrow("not a regular expression");
  });

  it("reads the added lines of a diff with their line numbers, and reports file names too", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -3,0 +4,2 @@ context",
      "+const ok = 1;",
      `+const dir = "${home("alice")}";`,
      "diff --git a/.env b/.env",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/.env",
      "@@ -0,0 +1 @@",
      "+TOKEN=x",
      "diff --git a/gone.ts b/gone.ts",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-old",
    ].join("\n");
    const files = addedLines(diff);
    expect(files.map((f) => f.path)).toEqual(["src/a.ts", ".env"]);
    expect(files[0]!.lines).toEqual([
      { line: 4, text: "const ok = 1;" },
      { line: 5, text: `const dir = "${home("alice")}";` },
    ]);
    const findings = privateFindings(files);
    expect(findings.map((f) => `${f.path}:${f.line}`)).toEqual(["src/a.ts:5", ".env:0"]);
  });
});

describe("refs a push may update", () => {
  it("passes branches and tags", () => {
    expect(refProblem("refs/heads/main")).toBeNull();
    expect(refProblem("refs/tags/v1.0.0")).toBeNull();
  });

  it("blocks other refs (local checkpoints, notes)", () => {
    expect(refProblem("refs/orca/checkpoints/abc/turn-1")).not.toBeNull();
    expect(refProblem("refs/notes/commits")).not.toBeNull();
  });
});

describe("the pinned gitleaks", () => {
  it("install.sh pins one version with a checksum for each supported machine", () => {
    const script = readFileSync(join(HOOKS, "install.sh"), "utf8");
    expect(pinnedGitleaksVersion(script)).toMatch(/^\d+\.\d+\.\d+$/);
    for (const platform of ["darwin_arm64", "darwin_x64", "linux_arm64", "linux_x64"]) {
      expect(script).toMatch(new RegExp(`${platform}\\) echo "[0-9a-f]{64}"`));
    }
  });
});

// ── Real git, real hooks ───────────────────────────────────────────────────

// Each git command below starts the hooks (Bun and gitleaks): seconds, not
// milliseconds.
setDefaultTimeout(60_000);

// Looked up when a test needs it: the rule tests above run without gitleaks.
let found: string | undefined;
const GITLEAKS = (): string => (found ??= gitleaks());
const VERSION = pinnedGitleaksVersion(readFileSync(join(HOOKS, "install.sh"), "utf8"));
const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

interface Result {
  readonly code: number;
  readonly out: string;
}

// Git with no user or system configuration, so a global hooksPath, signing
// or ignore file of this machine changes nothing.
// HOME is an empty folder by default, so the private terms file of this
// machine is never read here; a test that needs one makes its own HOME.
const emptyHome = mkdtempSync(join(tmpdir(), "verbum-hooks-home-"));
scratch.push(emptyHome);
const env = (extra: Record<string, string> = {}): Record<string, string> => ({
  ...withoutGitVariables(process.env),
  HOME: emptyHome,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  ...extra,
});

function sh(cwd: string, cmd: ReadonlyArray<string>, extra: Record<string, string> = {}): Result {
  const p = Bun.spawnSync([...cmd], { cwd, env: env(extra), stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode ?? 1, out: p.stdout.toString() + p.stderr.toString() };
}

function ok(cwd: string, cmd: ReadonlyArray<string>): string {
  const r = sh(cwd, cmd);
  if (r.code !== 0) throw new Error(`${cmd.join(" ")} failed:\n${r.out}`);
  return r.out;
}

// A repository with the hooks installed, a commit on main and a bare remote.
function repo(scripts: { typecheck?: string; test?: string } = {}): string {
  const base = mkdtempSync(join(tmpdir(), "verbum-hooks-"));
  scratch.push(base);
  const dir = join(base, "work");
  mkdirSync(dir);
  ok(base, ["git", "init", "-q", "--bare", "-b", "main", "remote.git"]);
  ok(dir, ["git", "init", "-q", "-b", "main"]);
  ok(dir, ["git", "config", "user.name", "Test"]);
  ok(dir, ["git", "config", "user.email", mail("test", "example.com")]);
  ok(dir, ["git", "config", "core.hooksPath", HOOKS]);
  ok(dir, ["git", "remote", "add", "origin", join(base, "remote.git")]);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ scripts: { typecheck: scripts.typecheck ?? "true", test: scripts.test ?? "true" } }),
  );
  ok(dir, ["git", "add", "package.json"]);
  ok(dir, ["git", "commit", "-q", "--no-verify", "-m", "chore: start"]);
  // The pinned gitleaks where install.sh puts it (a link: no download).
  const tools = join(dir, ".git", "verbum-tools", `gitleaks-${VERSION}`);
  mkdirSync(tools, { recursive: true });
  symlinkSync(GITLEAKS(), join(tools, "gitleaks"));
  return dir;
}

function stage(dir: string, path: string, content: string): void {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), content);
  ok(dir, ["git", "add", "--", path]);
}

const commit = (dir: string, message: string, ...flags: Array<string | Record<string, string>>) => {
  const extra = flags.find((f): f is Record<string, string> => typeof f !== "string") ?? {};
  const args = flags.filter((f): f is string => typeof f === "string");
  return sh(dir, ["git", "commit", "-q", ...args, "-m", message], extra);
};

describe("pre-commit", () => {
  it("blocks a staged home folder path, names the file and line, and passes once it is gone", () => {
    const dir = repo();
    stage(dir, "src/a.ts", `export const a = 1;\nexport const dir = "${home("alice")}";\n`);
    const blocked = commit(dir, "feat: add a");
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("src/a.ts:2: an absolute path of a home folder");
    expect(blocked.out).toContain("Fix:");
    expect(blocked.out).not.toContain(home("alice"));
    stage(dir, "src/a.ts", "export const a = 1;\n");
    expect(commit(dir, "feat: add a").code).toBe(0);
  });

  it("blocks a staged secret without printing it, and passes ordinary code", () => {
    const dir = repo();
    const token = fakeToken();
    stage(dir, "src/client.ts", `export const token = "${token}";\n`);
    const blocked = commit(dir, "feat: add a client");
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("possible secret found by gitleaks");
    expect(blocked.out).not.toContain(token);
    stage(dir, "src/client.ts", "export const token = process.env.TOKEN;\n");
    expect(commit(dir, "feat: add a client").code).toBe(0);
  });

  it("blocks an environment file and passes an example one", () => {
    const dir = repo();
    stage(dir, ".env", "PORT=3000\n");
    const blocked = commit(dir, "chore: add settings");
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain(".env: an environment file");
    ok(dir, ["git", "rm", "-q", "--cached", ".env"]);
    stage(dir, ".env.example", "PORT=3000\n");
    expect(commit(dir, "chore: add settings").code).toBe(0);
  });

  it("applies the local patterns of .git/info/private-patterns", () => {
    const dir = repo();
    writeFileSync(join(dir, ".git", "info", "private-patterns"), "acme corp\n");
    stage(dir, "README.md", "Built at Acme Corp.\n");
    const blocked = commit(dir, "docs: add a readme");
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("README.md:1: a private word (line 1 of .git/info/private-patterns)");
    stage(dir, "README.md", "Built at home.\n");
    expect(commit(dir, "docs: add a readme").code).toBe(0);
  });
});

describe("the private terms file (~/.config/repo-security/private-terms.txt)", () => {
  // A HOME with a terms file. The terms are made up for the test.
  const termsHome = (terms: string): string => {
    const dir = mkdtempSync(join(tmpdir(), "verbum-hooks-terms-"));
    scratch.push(dir);
    mkdirSync(join(dir, ".config", "repo-security"), { recursive: true });
    writeFileSync(join(dir, ".config", "repo-security", "private-terms.txt"), terms);
    return dir;
  };

  it("blocks a staged line with a term, in any case, and names the line of the term but never the term", () => {
    const dir = repo();
    const home = termsHome("Zebulon Works\nquillfeather\n");
    stage(dir, "notes.md", "Made with QuillFeather tools.\n");
    const blocked = commit(dir, "docs: add notes", { HOME: home });
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("notes.md:1: a private term (line 2 of ~/.config/repo-security/private-terms.txt)");
    expect(blocked.out.toLowerCase()).not.toContain("quillfeather");
    stage(dir, "notes.md", "Made with care.\n");
    expect(commit(dir, "docs: add notes", { HOME: home }).code).toBe(0);
  });

  it("blocks a commit message with a term", () => {
    const dir = repo();
    const home = termsHome("zebulon works\n");
    stage(dir, "a.txt", "a\n");
    const blocked = commit(dir, "docs: notes from Zebulon Works", { HOME: home });
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("line 1: a private term (line 1 of ~/.config/repo-security/private-terms.txt)");
    expect(blocked.out.toLowerCase()).not.toContain("zebulon");
  });

  it("passes everything when there is no terms file", () => {
    const dir = repo();
    stage(dir, "notes.md", "Made with QuillFeather tools.\n");
    expect(commit(dir, "docs: add notes").code).toBe(0);
  });

  it("matches terms as plain text and reports only line numbers", () => {
    const rules = termRules("\nAcme.Corp\n", "terms.txt");
    expect(rules.length).toBe(1);
    expect(rules[0]!.rule).toBe("a private term (line 2 of terms.txt)");
    expect(rules[0]!.test("made at ACME.CORP")).toBe(true);
    expect(rules[0]!.test("made at AcmeXCorp")).toBe(false);
  });
});

describe("private data in commit messages", () => {
  it("blocks a personal e-mail address in a trailer and passes a noreply one", () => {
    const dir = repo();
    stage(dir, "a.txt", "a\n");
    const blocked = commit(dir, `docs: add a\n\nSigned-off-by: Someone <${mail("someone", "gmail.com")}>`);
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("line 3: a personal e-mail address");
    expect(commit(dir, `docs: add a\n\nCo-Authored-By: Someone <${mail("noreply", "example.com")}>`).code).toBe(0);
  });
});

describe("commit-msg", () => {
  it("blocks a message that is not a Conventional Commit and passes one that is", () => {
    const dir = repo();
    stage(dir, "a.txt", "a\n");
    const blocked = commit(dir, "update stuff");
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("does not follow Conventional Commits");
    expect(blocked.out).toContain("Fix:");
    expect(commit(dir, "docs: add a").code).toBe(0);
  });
});

describe("pre-push", () => {
  it("passes a clean branch and runs the typecheck and the tests", () => {
    const dir = repo();
    stage(dir, "a.txt", "a\n");
    expect(commit(dir, "docs: add a").code).toBe(0);
    const pushed = sh(dir, ["git", "push", "-q", "origin", "main"]);
    expect(pushed.code).toBe(0);
    expect(pushed.out).toContain("verbum hooks: typecheck");
    expect(pushed.out).toContain("verbum hooks: tests");
  });

  it("blocks a ref that is not a branch or a tag", () => {
    const dir = repo();
    const blocked = sh(dir, ["git", "push", "-q", "origin", "HEAD:refs/orca/checkpoints/x"]);
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("refs/orca/checkpoints/x is not a branch or a tag");
    expect(sh(dir, ["git", "push", "-q", "origin", "HEAD:refs/heads/feat/x"]).code).toBe(0);
  });

  it("blocks private data in a commit made with --no-verify", () => {
    const dir = repo();
    stage(dir, "a.txt", `${linuxHome("bob")}\n`);
    expect(commit(dir, "docs: add a", "--no-verify").code).toBe(0);
    const blocked = sh(dir, ["git", "push", "-q", "origin", "main"]);
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("a.txt:1: an absolute path of a home folder");
  });

  it("blocks a commit message made with --no-verify", () => {
    const dir = repo();
    stage(dir, "a.txt", "a\n");
    expect(commit(dir, "wip", "--no-verify").code).toBe(0);
    const blocked = sh(dir, ["git", "push", "-q", "origin", "main"]);
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("commit messages that do not follow Conventional Commits");
  });

  it("blocks a secret in the pushed range without printing it", () => {
    const dir = repo();
    const token = fakeToken();
    stage(dir, "a.ts", `const t = "${token}";\n`);
    expect(commit(dir, "feat: add a", "--no-verify").code).toBe(0);
    stage(dir, "a.ts", "const t = process.env.T;\n");
    expect(commit(dir, "fix: read the token from the environment").code).toBe(0);
    const blocked = sh(dir, ["git", "push", "-q", "origin", "main"]);
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("possible secret found by gitleaks");
    expect(blocked.out).not.toContain(token);
  });

  it("blocks a push whose tests fail, and one whose typecheck fails", () => {
    const failingTests = repo({ test: "echo 1 test failed; exit 1" });
    stage(failingTests, "a.txt", "a\n");
    expect(commit(failingTests, "docs: add a").code).toBe(0);
    const tests = sh(failingTests, ["git", "push", "-q", "origin", "main"]);
    expect(tests.code).not.toBe(0);
    expect(tests.out).toContain("tests failed");
    expect(tests.out).toContain("1 test failed");

    const failingTypes = repo({ typecheck: "echo type error; exit 2" });
    stage(failingTypes, "a.txt", "a\n");
    expect(commit(failingTypes, "docs: add a").code).toBe(0);
    const types = sh(failingTypes, ["git", "push", "-q", "origin", "main"]);
    expect(types.code).not.toBe(0);
    expect(types.out).toContain("typecheck failed");
  });
});

describe("install.sh", () => {
  // A clone with the hook scripts, so install.sh finds scripts/hooks/check.ts.
  function clone(): string {
    const dir = repo();
    ok(dir, ["git", "config", "--unset", "core.hooksPath"]);
    rmSync(join(dir, ".git", "verbum-tools"), { recursive: true, force: true });
    mkdirSync(join(dir, "scripts", "hooks"), { recursive: true });
    for (const f of ["install.sh", "check.ts", "rules.ts", "pre-commit", "commit-msg", "pre-push"]) {
      copyFileSync(join(HOOKS, f), join(dir, "scripts", "hooks", f));
    }
    return dir;
  }

  const placeGitleaks = (dir: string) => {
    const target = join(dir, ".git", "verbum-tools", `gitleaks-${VERSION}`);
    mkdirSync(target, { recursive: true });
    symlinkSync(GITLEAKS(), join(target, "gitleaks"));
  };

  it("refuses an archive whose checksum is not the pinned one, and installs nothing", () => {
    const dir = clone();
    writeFileSync(join(dir, "fake.tar.gz"), "not gitleaks");
    const r = sh(dir, ["bash", "scripts/hooks/install.sh", "--archive", "fake.tar.gz"]);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("checksum mismatch");
    expect(r.out).toContain("Fix:");
    expect(existsSync(join(dir, ".git", "verbum-tools", `gitleaks-${VERSION}`, "gitleaks"))).toBe(false);
    expect(sh(dir, ["git", "config", "--get", "core.hooksPath"]).out.trim()).toBe("");
  });

  it("sets core.hooksPath for this clone when the pinned gitleaks is in place, and can run again", () => {
    const dir = clone();
    placeGitleaks(dir);
    const r = sh(dir, ["bash", "scripts/hooks/install.sh"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`gitleaks ${VERSION} is already installed`);
    expect(ok(dir, ["git", "config", "--local", "--get", "core.hooksPath"]).trim()).toBe("scripts/hooks");
    expect(sh(dir, ["bash", "scripts/hooks/install.sh"]).code).toBe(0);
  });

  it("stops when another hooks setup exists, and replaces it with --force", () => {
    const dir = clone();
    placeGitleaks(dir);
    ok(dir, ["git", "config", "core.hooksPath", ".husky"]);
    const r = sh(dir, ["bash", "scripts/hooks/install.sh"]);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("core.hooksPath is already set to .husky");
    expect(sh(dir, ["bash", "scripts/hooks/install.sh", "--force"]).code).toBe(0);
    expect(ok(dir, ["git", "config", "--get", "core.hooksPath"]).trim()).toBe("scripts/hooks");
  });
});

describe("review follow-up: edge cases of the checks", () => {
  it("blocks private data that a merge commit adds itself (a conflict resolution)", () => {
    const dir = repo();
    stage(dir, "a.txt", "base\n");
    expect(commit(dir, "docs: add a").code).toBe(0);
    ok(dir, ["git", "switch", "-q", "-c", "side"]);
    stage(dir, "a.txt", "side\n");
    expect(commit(dir, "docs: side").code).toBe(0);
    ok(dir, ["git", "switch", "-q", "main"]);
    stage(dir, "a.txt", "main\n");
    expect(commit(dir, "docs: main").code).toBe(0);
    sh(dir, ["git", "merge", "-q", "--no-verify", "side"]);
    writeFileSync(join(dir, "a.txt"), `${linuxHome("bob")}\n`);
    ok(dir, ["git", "add", "a.txt"]);
    expect(commit(dir, "Merge branch side", "--no-verify").code).toBe(0);
    const blocked = sh(dir, ["git", "push", "-q", "origin", "main"]);
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("a.txt:1: an absolute path of a home folder");
  });

  it("blocks private data on a # line that git keeps (git commit -m)", () => {
    const dir = repo();
    stage(dir, "a.txt", "a\n");
    const blocked = sh(dir, ["git", "commit", "-q", "-m", "docs: add a", "-m", `# from ${home("alice")}`]);
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("an absolute path of a home folder");
  });

  it("reports a private pattern that does not compile with a fix, not a stack trace", () => {
    const dir = repo();
    writeFileSync(join(dir, ".git", "info", "private-patterns"), "ok\n(unclosed\n");
    stage(dir, "a.txt", "a\n");
    const blocked = commit(dir, "docs: add a");
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("line 2 of .git/info/private-patterns is not a regular expression");
    expect(blocked.out).toContain("Fix:");
    expect(blocked.out).not.toMatch(/\n\s+at /);
  });

  it("CI fails, with a fix and no stack trace, when the base commit is not in the clone (a force-push)", () => {
    const dir = repo();
    const r = sh(dir, ["bun", join(HOOKS, "check.ts"), "ci"], {
      VERBUM_CI_EVENT: "push",
      VERBUM_CI_BASE: "1".repeat(40),
      VERBUM_CI_HEAD: ok(dir, ["git", "rev-parse", "HEAD"]).trim(),
    });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("is not in this clone");
    expect(r.out).toContain("Fix:");
    expect(r.out).not.toMatch(/\n\s+at /);
  });

  it("says when the tests ran on files that differ from the pushed commit", () => {
    const dir = repo();
    ok(dir, ["git", "switch", "-q", "-c", "other"]);
    stage(dir, "b.txt", "b\n");
    expect(commit(dir, "docs: add b").code).toBe(0);
    ok(dir, ["git", "switch", "-q", "main"]);
    const pushed = sh(dir, ["git", "push", "-q", "origin", "other"]);
    expect(pushed.code).toBe(0);
    expect(pushed.out).toContain("the typecheck and the tests ran on the checked-out files");
  });

  it("retries the download of gitleaks", () => {
    expect(readFileSync(join(HOOKS, "install.sh"), "utf8")).toContain("--retry 3 --retry-connrefused");
  });
});

describe("the file size limit", () => {
  it("passes the largest tracked file and refuses a file over the limit", () => {
    expect(sizeProblem(300 * 1024)).toBeNull();
    expect(sizeProblem(MAX_FILE_BYTES)).toBeNull();
    expect(sizeProblem(MAX_FILE_BYTES + 1)).toContain("a file over 512 KiB");
  });

  it("blocks a staged file over the limit and passes a smaller one", () => {
    const dir = repo();
    mkdirSync(join(dir, "img"));
    writeFileSync(join(dir, "img", "big.png"), randomBytes(MAX_FILE_BYTES + 10));
    ok(dir, ["git", "add", "img/big.png"]);
    const blocked = commit(dir, "docs: add a picture");
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("img/big.png: a file over 512 KiB");
    writeFileSync(join(dir, "img", "big.png"), randomBytes(100 * 1024));
    ok(dir, ["git", "add", "img/big.png"]);
    expect(commit(dir, "docs: add a picture").code).toBe(0);
  });

  it("blocks a pushed commit with a file over the limit", () => {
    const dir = repo();
    writeFileSync(join(dir, "big.bin"), randomBytes(MAX_FILE_BYTES + 10));
    ok(dir, ["git", "add", "big.bin"]);
    expect(commit(dir, "chore: add a blob", "--no-verify").code).toBe(0);
    const blocked = sh(dir, ["git", "push", "-q", "origin", "main"]);
    expect(blocked.code).not.toBe(0);
    expect(blocked.out).toContain("big.bin: a file over 512 KiB");
  });
});

describe("commit-msg and the lines git keeps", () => {
  it("keeps # lines without an editor and drops them with one, unless commit.cleanup says otherwise", () => {
    const raw = "docs: a\n\n# a line\n";
    expect(keptMessage(raw, ":", "")).toContain("# a line");
    expect(keptMessage(raw, "vim", "")).not.toContain("# a line");
    expect(keptMessage(raw, ":", "strip")).not.toContain("# a line");
    expect(keptMessage(raw, "vim", "verbatim")).toContain("# a line");
    expect(keptMessage(raw, "vim", "whitespace")).toContain("# a line");
  });

  it("passes an edited commit whose template names another author with a personal address", () => {
    const dir = repo();
    stage(dir, "a.txt", "a\n");
    const r = sh(dir, ["git", "commit", "-q", `--author=Other <${mail("other", "gmail.com")}>`], {
      GIT_EDITOR: "sed -i.bak 1s/^/docs:\\ add\\ a/",
    });
    expect([r.code, r.out]).toEqual([0, ""]);
    expect(ok(dir, ["git", "log", "-1", "--format=%s"]).trim()).toBe("docs: add a");
  });
});

describe("review follow-up 2: robustness", () => {
  it("passes a staged submodule (a gitlink) instead of failing on its size", () => {
    const dir = repo();
    // The commit of a submodule lives in another repository: not here.
    ok(dir, ["git", "update-index", "--add", "--cacheinfo", `160000,${"a".repeat(40)},vendor/lib`]);
    const r = commit(dir, "chore: add a submodule");
    expect([r.code, r.out]).toEqual([0, ""]);
  });

  it("pushes a commit that adds a submodule", () => {
    const dir = repo();
    // The commit of a submodule lives in another repository: not here.
    ok(dir, ["git", "update-index", "--add", "--cacheinfo", `160000,${"a".repeat(40)},vendor/lib`]);
    expect(commit(dir, "chore: add a submodule", "--no-verify").code).toBe(0);
    expect(sh(dir, ["git", "push", "-q", "origin", "main"]).code).toBe(0);
  });
});
