// The checks behind the git hooks and the CI job. One entry point:
//
//   bun scripts/hooks/check.ts pre-commit
//   bun scripts/hooks/check.ts commit-msg <message file>
//   bun scripts/hooks/check.ts pre-push <remote name> <remote url>   (refs on stdin)
//   bun scripts/hooks/check.ts ci                                     (range from the environment)
//
// Nothing here asks a question: agents run the hooks. A failure says what
// failed and how to fix it, and exits 1. No matched text is printed (CI logs
// of a public repository are public), only the file, the line and the rule.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  addedLines,
  blockedPath,
  commitMessageProblem,
  LINE_RULES,
  localRules,
  messageFindings,
  privateFindings,
  refProblem,
  sizeProblem,
  termRules,
  type Finding,
  type LineRule,
} from "./rules";

const ZERO = /^0+$/;
const MAX_TREE_FILE = 2 * 1024 * 1024;

export class HookFailure extends Error {
  constructor(
    readonly what: string,
    readonly details: ReadonlyArray<string>,
    readonly fix: string,
  ) {
    super(what);
  }
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

// The environment without the variables git sets for a hook (GIT_DIR,
// GIT_INDEX_FILE, ...): a test that makes its own repository must not reach
// this one through them.
export function withoutGitVariables(env: NodeJS.ProcessEnv): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !k.startsWith("GIT_")) clean[k] = v;
  return clean;
}

function run(cmd: ReadonlyArray<string>, options: { cwd?: string; stdin?: string; env?: Record<string, string> } = {}): Run {
  const proc = Bun.spawnSync([...cmd], {
    cwd: options.cwd ?? process.cwd(),
    env: options.env ?? withoutUndefined(process.env),
    stdin: options.stdin === undefined ? "ignore" : new TextEncoder().encode(options.stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: proc.exitCode ?? 1, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

function withoutUndefined(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) out[k] = v;
  return out;
}

function git(...args: string[]): string {
  const r = run(["git", ...args]);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.err.trim()}`);
  return r.out;
}

const root = (): string => git("rev-parse", "--show-toplevel").trim();
const commonDir = (): string => git("rev-parse", "--path-format=absolute", "--git-common-dir").trim();

// ── Tools ──────────────────────────────────────────────────────────────────

// The pinned gitleaks version lives in install.sh, next to its checksums.
export function pinnedGitleaksVersion(installScript: string): string {
  const m = /^GITLEAKS_VERSION="([0-9.]+)"$/m.exec(installScript);
  if (m === null) throw new Error("install.sh has no GITLEAKS_VERSION line");
  return m[1]!;
}

// The gitleaks to use: $VERBUM_GITLEAKS, the copy install.sh put in the git
// folder, or one on the PATH; each only when it is the pinned version.
export function gitleaks(): string {
  const version = pinnedGitleaksVersion(readFileSync(join(import.meta.dir, "install.sh"), "utf8"));
  const override = process.env.VERBUM_GITLEAKS;
  const installed = join(commonDir(), "verbum-tools", `gitleaks-${version}`, "gitleaks");
  // install.sh checked the copy it installed; asking it for its version
  // costs half a second on every commit.
  if ((override === undefined || override === "") && existsSync(installed)) return installed;
  const candidates = [override, Bun.which("gitleaks") ?? undefined].filter(
    (c): c is string => c !== undefined && c !== "" && existsSync(c),
  );
  for (const bin of candidates) {
    if (run([bin, "version"]).out.trim() === version) return bin;
  }
  throw new HookFailure(
    `gitleaks ${version} is not installed`,
    [],
    "run `bun run hooks:install` (it downloads the pinned gitleaks and checks its checksum)",
  );
}

// ── Checks ─────────────────────────────────────────────────────────────────

// The private words of this machine and of CI, which never live in the
// repository: the owner's terms file, this clone's patterns, a CI setting.
export function extraRules(): LineRule[] {
  try {
    return loadExtraRules();
  } catch (error) {
    throw new HookFailure(
      "a private pattern does not compile",
      [error instanceof Error ? error.message : String(error)],
      "fix or remove that line of the file (the message names the line, never the pattern)",
    );
  }
}

function loadExtraRules(): LineRule[] {
  const rules: LineRule[] = [];
  const terms = join(homedir(), ".config", "repo-security", "private-terms.txt");
  if (existsSync(terms)) rules.push(...termRules(readFileSync(terms, "utf8"), "~/.config/repo-security/private-terms.txt"));
  const file = join(commonDir(), "info", "private-patterns");
  if (existsSync(file)) rules.push(...localRules(readFileSync(file, "utf8"), ".git/info/private-patterns"));
  const setting = process.env.VERBUM_PRIVATE_PATTERNS;
  if (setting !== undefined && setting.trim() !== "") rules.push(...localRules(setting, "VERBUM_PRIVATE_PATTERNS"));
  return rules;
}

const describe = (f: Finding, commit?: string): string =>
  `${commit === undefined ? "" : `${commit.slice(0, 8)} `}${f.path}${f.line > 0 ? `:${f.line}` : ""}: ${f.rule}`;

function checkPrivateStaged(): void {
  const diff = git("diff", "--cached", "-U0", "--no-color", "--no-ext-diff", "--diff-filter=ACMR");
  const findings = privateFindings(addedLines(diff), extraRules());
  const big = oversized(stagedSizes());
  if (findings.length > 0 || big.length > 0) {
    throw new HookFailure(
      "private data or a file that must not be committed, in the staged changes",
      [...findings.map((f) => describe(f)), ...big],
      "remove it from the file (or unstage the file: git restore --staged <file>), then commit again",
    );
  }
}

// The size of each staged file that is added or changed, in two git calls.
// A submodule (mode 160000) is skipped: its commit lives in another repository.
function stagedSizes(): Array<{ path: string; bytes: number }> {
  const fields = git("diff", "--cached", "--raw", "-z", "--no-abbrev", "--no-renames", "--diff-filter=ACMR").split("\0");
  const files: Array<{ path: string; blob: string }> = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, mode = "", , blob = ""] = fields[i]!.split(" ");
    if (mode !== "160000") files.push({ path: fields[i + 1]!, blob });
  }
  if (files.length === 0) return [];
  const r = run(["git", "cat-file", "--batch-check=%(objectsize)"], { stdin: files.map((f) => f.blob).join("\n") + "\n" });
  const sizes = r.out.trim().split("\n").map(Number);
  // A size git cannot give is an error, never a pass.
  if (r.code !== 0 || sizes.length !== files.length || sizes.some((n) => !Number.isFinite(n))) {
    throw new HookFailure("git could not give the sizes of the staged files", [r.err.trim()].filter((l) => l !== ""), "check the repository with `git fsck`, then commit again");
  }
  return files.map((f, i) => ({ path: f.path, bytes: sizes[i]! }));
}

// "path: rule" for each file over the size limit.
function oversized(files: ReadonlyArray<{ path: string; bytes: number }>): string[] {
  return files.flatMap((f) => {
    const problem = sizeProblem(f.bytes);
    return problem === null ? [] : [`${f.path}: ${problem}`];
  });
}

// The size of each file that a commit adds or changes.
function commitSizes(sha: string): Array<{ path: string; bytes: number }> {
  const paths = new Set(git("show", "--format=", "--name-only", "-z", "--diff-filter=ACMR", sha).split("\0").filter((p) => p !== ""));
  if (paths.size === 0) return [];
  // One listing of the whole tree, not every path as an argument (a huge
  // commit would pass the limit of a command line). Submodules have no size.
  return git("ls-tree", "-r", "-l", "-z", sha)
    .split("\0")
    .filter((l) => l !== "")
    .map((l) => {
      const [meta = "", path = ""] = l.split("\t");
      const [, type = "", , size = ""] = meta.trim().split(/\s+/);
      return { path, type, bytes: Number(size) };
    })
    .filter((f) => f.type === "blob" && paths.has(f.path))
    .map(({ path, bytes }) => ({ path, bytes }));
}

// The commits that a range adds, oldest first, merge commits included.
function commits(revs: ReadonlyArray<string>): string[] {
  const out = git("rev-list", "--reverse", ...revs).trim();
  return out === "" ? [] : out.split("\n");
}

// What a commit adds. For a merge, --remerge-diff (git 2.36 or later) shows only
// what the merge itself adds over an automatic merge: a conflict resolution.
function commitDiff(sha: string): string {
  const parents = git("rev-list", "--parents", "-n", "1", sha).trim().split(" ").length - 1;
  const merge = parents > 1 ? ["--remerge-diff"] : [];
  return git("show", ...merge, "--format=", "-U0", "--no-color", "--no-ext-diff", "--diff-filter=ACMR", sha);
}

function checkPrivateCommits(list: ReadonlyArray<string>): void {
  const extra = extraRules();
  const lines: string[] = [];
  for (const sha of list) {
    const diff = commitDiff(sha);
    for (const f of privateFindings(addedLines(diff), extra)) lines.push(describe(f, sha));
    for (const big of oversized(commitSizes(sha))) lines.push(`${sha.slice(0, 8)} ${big}`);
  }
  if (lines.length > 0) {
    throw new HookFailure(
      "private data in the commits",
      lines,
      "remove it in a new commit is not enough: it stays in history. Rewrite the unpushed commits (git rebase -i, git commit --amend), then try again",
    );
  }
}

function checkMessages(list: ReadonlyArray<string>): void {
  const rules = [...LINE_RULES, ...extraRules()];
  const lines: string[] = [];
  const privateLines: string[] = [];
  for (const sha of list) {
    const message = git("log", "-1", "--format=%B", sha);
    const problem = commitMessageProblem(message);
    if (problem !== null) lines.push(`${sha.slice(0, 8)}: ${problem}`);
    for (const f of messageFindings(message, rules)) privateLines.push(`${sha.slice(0, 8)} message ${f}`);
  }
  if (privateLines.length > 0) {
    throw new HookFailure(
      "private data in commit messages",
      privateLines,
      "reword them (git commit --amend, or git rebase -i with reword), then try again",
    );
  }
  if (lines.length > 0) {
    throw new HookFailure(
      "commit messages that do not follow Conventional Commits",
      lines,
      "reword them (git commit --amend, or git rebase -i with reword); see CONTRIBUTING.md",
    );
  }
}

function scanSecrets(args: ReadonlyArray<string>): void {
  const r = run([gitleaks(), ...args, "--redact", "--no-banner", "--verbose", "--exit-code", "1"], { cwd: root() });
  if (r.code !== 0) {
    const details = (r.out + r.err)
      .split("\n")
      .filter((l) => /^(Finding|Secret|RuleID|File|Line|Commit|Fingerprint):|leaks found|ERR|error/i.test(l.trim()))
      .map((l) => l.trim());
    throw new HookFailure(
      "possible secret found by gitleaks (values are redacted)",
      details,
      "remove the secret and rotate it if it is real. For a false positive, add the fingerprint to .gitleaksignore in a reviewed change",
    );
  }
}

// Every tracked text file at HEAD: the private rules and the file names.
function checkTree(): void {
  const top = root();
  const extra = extraRules();
  const rules = [...LINE_RULES, ...extra];
  const lines: string[] = [];
  for (const path of git("ls-files", "-z").split("\0").filter((p) => p !== "")) {
    const blocked = blockedPath(path);
    if (blocked !== null) lines.push(`${path}: ${blocked}`);
    const full = join(top, path);
    if (!existsSync(full)) continue;
    const bytes = readFileSync(full);
    const size = sizeProblem(bytes.length);
    if (size !== null) lines.push(`${path}: ${size}`);
    if (bytes.length > MAX_TREE_FILE || bytes.includes(0)) continue;
    bytes
      .toString("utf8")
      .split("\n")
      .forEach((text, i) => {
        for (const r of rules) if (r.test(text)) lines.push(`${path}:${i + 1}: ${r.rule}`);
      });
  }
  if (lines.length > 0) {
    throw new HookFailure("private data in the tracked files", lines, "remove it in a pull request");
  }
}

// ── Tests run by pre-push ──────────────────────────────────────────────────

function step(label: string, cmd: ReadonlyArray<string>, cwd: string, fix: string): void {
  process.stdout.write(`verbum hooks: ${label} …\n`);
  const r = run(cmd, { cwd, env: withoutGitVariables(process.env) });
  if (r.code !== 0) {
    const tail = (r.out + r.err).trimEnd().split("\n").slice(-40);
    throw new HookFailure(`${label} failed`, tail, fix);
  }
}

function changedPaths(list: ReadonlyArray<string>): Set<string> {
  const paths = new Set<string>();
  for (const sha of list) {
    for (const p of git("show", "--format=", "--name-only", sha).split("\n")) if (p !== "") paths.add(p);
  }
  return paths;
}

function runTests(list: ReadonlyArray<string>): void {
  const top = root();
  const paths = changedPaths(list);
  const touches = (prefix: string) => [...paths].some((p) => p.startsWith(prefix));
  step("typecheck", ["bun", "run", "typecheck"], top, "fix the type errors above, then push again");
  step("tests", ["bun", "run", "test"], top, "fix the failing tests above, then push again");
  if (touches("demo/")) {
    if (!existsSync(join(top, "demo", "node_modules"))) {
      throw new HookFailure("the demo has no dependencies installed", [], "run `bun install` in demo/, then push again");
    }
    step("demo typecheck", ["bun", "run", "typecheck"], join(top, "demo"), "fix the type errors above, then push again");
    step("demo tests", ["bun", "run", "test"], join(top, "demo"), "fix the failing tests above, then push again");
  }
  if (touches("scripts/hooks/")) {
    step("hook tests", ["bun", "test", "./scripts/hooks"], top, "fix the failing tests above, then push again");
  }
}

// ── Commands ───────────────────────────────────────────────────────────────

function preCommit(): void {
  checkPrivateStaged();
  scanSecrets(["git", "--pre-commit", "--staged"]);
}

// The lines git will keep. Git sets GIT_EDITOR=":" for the hook when no
// editor opens (git commit -m or -F); then the default cleanup keeps "#"
// lines. With an editor it drops them, and they are git's own template
// (# Author: ... among them). commit.cleanup can choose either way.
export function keptMessage(raw: string, editor = process.env.GIT_EDITOR, cleanup = commitCleanup()): string {
  const text = raw.replace(/\r\n/g, "\n").split(/^# -+ >8 -+$/m)[0] ?? "";
  const edited = editor !== ":";
  const keep = cleanup === "verbatim" || cleanup === "whitespace" || (!edited && cleanup !== "strip");
  return keep ? text : text.split("\n").filter((l) => !l.startsWith("#")).join("\n");
}

function commitCleanup(): string {
  return run(["git", "config", "--get", "commit.cleanup"]).out.trim();
}

function commitMsg(file: string | undefined): void {
  if (file === undefined) throw new HookFailure("commit-msg needs the message file", [], "run it from git");
  const raw = readFileSync(file, "utf8");
  const found = messageFindings(keptMessage(raw), [...LINE_RULES, ...extraRules()]);
  if (found.length > 0) {
    throw new HookFailure(
      "private data in the commit message",
      found,
      "remove it from the message and commit again. Your message is kept in .git/COMMIT_EDITMSG",
    );
  }
  const problem = commitMessageProblem(raw);
  if (problem !== null) {
    throw new HookFailure(
      `the commit message does not follow Conventional Commits: ${problem}`,
      [],
      `write "type(scope): description", with type one of feat, fix, docs, test, refactor, perf, style, build, ci, chore, revert; see CONTRIBUTING.md. Your message is kept in .git/COMMIT_EDITMSG`,
    );
  }
}

// stdin: one line per ref: <local ref> <local sha> <remote ref> <remote sha>.
async function prePush(remote: string | undefined): Promise<void> {
  const input = await Bun.stdin.text();
  const all: string[] = [];
  const revSets: string[][] = [];
  const tips: string[] = [];
  for (const line of input.split("\n")) {
    const parts = line.trim().split(/\s+/);
    if (parts.length !== 4) continue;
    const [, localSha, remoteRef, remoteSha] = parts as [string, string, string, string];
    if (ZERO.test(localSha)) continue; // a deletion
    const problem = refProblem(remoteRef);
    if (problem !== null) {
      throw new HookFailure("this push updates a ref that must stay local", [problem], "push a branch or a tag (git push origin <branch>)");
    }
    const known = !ZERO.test(remoteSha) && run(["git", "cat-file", "-e", `${remoteSha}^{commit}`]).code === 0;
    const revs = known ? [`${remoteSha}..${localSha}`] : [localSha, "--not", `--remotes=${remote ?? "origin"}`];
    revSets.push(revs);
    tips.push(localSha);
    for (const sha of commits(revs)) if (!all.includes(sha)) all.push(sha);
  }
  if (all.length === 0) return;
  checkPrivateCommits(all);
  checkMessages(all);
  for (const revs of revSets) scanSecrets(["git", `--log-opts=${revs.join(" ")}`]);
  runTests(all);
  // The typecheck and the tests run on the files of this worktree. Say so when
  // those are not the pushed commit.
  const head = git("rev-parse", "HEAD").trim();
  const dirty = git("status", "--porcelain", "--untracked-files=no").trim() !== "";
  if (dirty || tips.some((t) => t !== head)) {
    process.stdout.write(
      "verbum hooks: note: the typecheck and the tests ran on the checked-out files, which differ from what you push. Check out the pushed branch, with no local edits, for a full check; CI runs them on the pushed commits.\n",
    );
  }
}

// CI: VERBUM_CI_EVENT is the GitHub event name; VERBUM_CI_BASE and
// VERBUM_CI_HEAD bound the commits of a pull request or a push.
function ci(): void {
  const event = process.env.VERBUM_CI_EVENT ?? "";
  const base = process.env.VERBUM_CI_BASE ?? "";
  const head = process.env.VERBUM_CI_HEAD ?? "";
  const sha = /^[0-9a-f]{40}$/;
  checkTree();
  const isCommit = (rev: string) => run(["git", "cat-file", "-e", `${rev}^{commit}`]).code === 0;
  const ranged = (event === "pull_request" || event === "push") && sha.test(base) && !ZERO.test(base) && sha.test(head);
  if (ranged && !isCommit(base)) {
    // After a force-push the old tip is in no ref, so the clone lacks it. A
    // scan of secrets alone would leave the pushed commits unchecked: fail.
    throw new HookFailure(
      `the base commit ${base.slice(0, 8)} is not in this clone (a force-push?), so the pushed commits cannot be listed`,
      [],
      "push the change as new commits on top, or open a pull request, whose base is always known",
    );
  }
  if (ranged) {
    const revs = [`${base}..${head}`];
    const list = commits(revs);
    process.stdout.write(`verbum hooks: ${list.length} commits in ${base.slice(0, 8)}..${head.slice(0, 8)}\n`);
    checkPrivateCommits(list);
    checkMessages(list);
    scanSecrets(["git", `--log-opts=${revs.join(" ")}`]);
  } else {
    if (!ranged) process.stdout.write("verbum hooks: no commit range; scanning the whole history for secrets\n");
    scanSecrets(["git", "--log-opts=--all"]);
  }
}

async function main(argv: ReadonlyArray<string>): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case "pre-commit":
        preCommit();
        break;
      case "commit-msg":
        commitMsg(rest[0]);
        break;
      case "pre-push":
        await prePush(rest[0]);
        break;
      case "ci":
        ci();
        break;
      default:
        throw new HookFailure(`unknown command "${command ?? ""}"`, [], "use pre-commit, commit-msg, pre-push or ci");
    }
    return 0;
  } catch (error) {
    if (!(error instanceof HookFailure)) throw error;
    const lines = [`verbum hooks: ${command} failed: ${error.what}.`, ...error.details.map((d) => `  ${d}`), `Fix: ${error.fix}.`];
    process.stderr.write(`${lines.join("\n")}\n`);
    return 1;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
