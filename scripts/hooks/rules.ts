// The rules the git hooks and CI apply. Pure functions: no git, no files.
// check.ts feeds them; hooks.test.ts tests each rule with a case that must
// be blocked and a case that must pass.

// ── Commit messages: Conventional Commits ─────────────────────────────────

export const COMMIT_TYPES = [
  "build",
  "chore",
  "ci",
  "docs",
  "feat",
  "fix",
  "perf",
  "refactor",
  "revert",
  "style",
  "test",
] as const;

// type(scope)!: description — scope and ! are optional.
const HEADER = /^([a-z]+)(\([^()\s]+\))?(!)?: (\S.*)$/;

// Messages that git or GitHub write themselves, and the autosquash markers.
const GENERATED = /^(Merge |Revert "|fixup! |squash! |amend! )/;

// The message as git keeps it: no comment lines, nothing below the
// scissors line of `git commit --verbose`, no trailing blank lines.
export function cleanMessage(raw: string): string {
  const lines: string[] = [];
  for (const line of raw.replace(/\r\n/g, "\n").split("\n")) {
    if (/^# -+ >8 -+$/.test(line)) break;
    if (line.startsWith("#")) continue;
    lines.push(line);
  }
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop();
  while (lines.length > 0 && lines[0]!.trim() === "") lines.shift();
  return lines.join("\n");
}

// null when the message is fine, else what is wrong.
export function commitMessageProblem(raw: string): string | null {
  const message = cleanMessage(raw);
  if (message === "") return "the message is empty";
  const [header = "", second] = message.split("\n");
  if (GENERATED.test(header)) return null;
  const match = HEADER.exec(header);
  if (match === null) return `the first line is not "type(scope): description"`;
  const type = match[1]!;
  if (!(COMMIT_TYPES as readonly string[]).includes(type)) {
    return `"${type}" is not a commit type; use one of: ${COMMIT_TYPES.join(", ")}`;
  }
  if (second !== undefined && second.trim() !== "") return "the second line must be empty (the body starts after a blank line)";
  return null;
}

// ── Private data in what is committed ─────────────────────────────────────

export interface Finding {
  readonly path: string;
  // 0 for a finding about the file itself (its name).
  readonly line: number;
  readonly rule: string;
}

// Files that never belong in this public repository. The path is relative
// to the repository root, with "/" separators.
const BLOCKED_PATHS: ReadonlyArray<{ readonly rule: string; readonly test: (path: string) => boolean }> = [
  {
    rule: "an environment file (.env); keep settings out of git, document them in a README",
    test: (p) => /(^|\/)\.env(\.[^/]+)?$/.test(p) && !/(^|\/)\.env\.(example|sample)$/.test(p),
  },
  {
    rule: "a private key or certificate file",
    test: (p) => /\.(pem|p12|pfx|key)$/.test(p) || /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/.test(p),
  },
  { rule: "a local agent file (.claude/settings.local.json)", test: (p) => /(^|\/)\.claude\/settings\.local\.json$/.test(p) },
  { rule: "a local agent folder (.atl/)", test: (p) => /(^|\/)\.atl\//.test(p) },
  { rule: "a local feature document (odd/)", test: (p) => p.startsWith("odd/") },
  { rule: "a Vercel link folder (.vercel/)", test: (p) => /(^|\/)\.vercel\//.test(p) },
];

export function blockedPath(path: string): string | null {
  return BLOCKED_PATHS.find((b) => b.test(path))?.rule ?? null;
}

// Large files make every clone slower and are often generated or private
// exports. The largest tracked file today is under 300 KB.
export const MAX_FILE_BYTES = 512 * 1024;

export function sizeProblem(bytes: number): string | null {
  return bytes > MAX_FILE_BYTES
    ? `a file over ${MAX_FILE_BYTES / 1024} KiB; keep large or generated files out of git (compress a screenshot)`
    : null;
}

// The accepted cases of the home-folder rule, each with its reason. They live
// here, next to the rule, so a new case is a reviewed code change.
const PUBLIC_HOMES = new Set([
  "demo", // the unprivileged user of the demo sandbox (demo/server/config.ts)
  "runner", // the GitHub Actions runner, in CI logs and examples
  "Shared", // macOS's shared folder, which belongs to no person
]);

// Domains of personal mailboxes. Addresses at example domains, at
// users.noreply.github.com or at a project's own domain pass.
const PERSONAL_MAIL =
  /[A-Za-z0-9._%+-]+@(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|pm|gmx|mail|yandex|zoho)\.[a-z.]{2,6}\b/i;

export interface LineRule {
  readonly rule: string;
  readonly test: (line: string) => boolean;
}

// The look-behind skips URL paths (https://example.com/Users/list).
const homeFolder = (line: string): boolean => {
  for (const m of line.matchAll(/(?<![A-Za-z0-9.-])(?:\/Users|\/home|[A-Za-z]:[\\/]Users)[\\/]([A-Za-z0-9._-]+)/g)) {
    if (!PUBLIC_HOMES.has(m[1]!)) return true;
  }
  return false;
};

export const LINE_RULES: ReadonlyArray<LineRule> = [
  { rule: "an absolute path of a home folder; use a relative path, ~ or $HOME", test: homeFolder },
  {
    rule: "a temporary folder of one machine (/var/folders, /private/tmp); use a relative path or $TMPDIR",
    test: (l) => /\/(private\/)?var\/folders\/|\/private\/tmp\//.test(l),
  },
  { rule: "a personal e-mail address; use an example.com address or a GitHub noreply address", test: (l) => PERSONAL_MAIL.test(l) },
];

// Extra rules from a file that is never committed (.git/info/private-patterns)
// or from the VERBUM_PRIVATE_PATTERNS setting: one regular expression per
// line, # starts a comment. A pattern that does not compile is an error.
// Messages name the line of the pattern, never the pattern: it is private.
export function localRules(text: string, source: string): LineRule[] {
  const rules: LineRule[] = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    let re: RegExp;
    try {
      re = new RegExp(line, "i");
    } catch {
      throw new Error(`line ${i + 1} of ${source} is not a regular expression`);
    }
    rules.push({ rule: `a private word (line ${i + 1} of ${source})`, test: (l) => re.test(l) });
  });
  return rules;
}

// The private terms file shared by the owner's repositories
// (~/.config/repo-security/private-terms.txt): one term per line, matched as
// plain text, any case. Like the patterns above, a message names the line of
// the term and never the term.
export function termRules(text: string, source: string): LineRule[] {
  const rules: LineRule[] = [];
  text.split("\n").forEach((raw, i) => {
    const term = raw.trim().toLowerCase();
    if (term === "") return;
    rules.push({ rule: `a private term (line ${i + 1} of ${source})`, test: (l) => l.toLowerCase().includes(term) });
  });
  return rules;
}

// The lines of a commit message that break a rule (the message is public too).
export function messageFindings(message: string, rules: ReadonlyArray<LineRule>): string[] {
  const out: string[] = [];
  message.split("\n").forEach((text, i) => {
    for (const r of rules) if (r.test(text)) out.push(`line ${i + 1}: ${r.rule}`);
  });
  return out;
}

// The lines a diff adds, per file. Input: `git diff` or `git show` output
// with -U0 and --no-color (any number of files).
export interface AddedFile {
  readonly path: string;
  readonly lines: ReadonlyArray<{ readonly line: number; readonly text: string }>;
}

export function addedLines(diff: string): AddedFile[] {
  const files: { path: string; lines: { line: number; text: string }[] }[] = [];
  let current: { path: string; lines: { line: number; text: string }[] } | undefined;
  let next = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      current = undefined;
      continue;
    }
    if (line.startsWith("+++ ")) {
      const target = line.slice(4);
      if (target === "/dev/null") {
        current = undefined;
      } else {
        current = { path: target.replace(/^b\//, ""), lines: [] };
        files.push(current);
      }
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk !== null) {
      next = Number(hunk[1]);
      continue;
    }
    if (current !== undefined && line.startsWith("+")) {
      current.lines.push({ line: next, text: line.slice(1) });
      next++;
    }
  }
  return files;
}

export function privateFindings(files: ReadonlyArray<AddedFile>, extra: ReadonlyArray<LineRule> = []): Finding[] {
  const findings: Finding[] = [];
  const rules = [...LINE_RULES, ...extra];
  for (const file of files) {
    const blocked = blockedPath(file.path);
    if (blocked !== null) findings.push({ path: file.path, line: 0, rule: blocked });
    for (const { line, text } of file.lines) {
      for (const r of rules) if (r.test(text)) findings.push({ path: file.path, line, rule: r.rule });
    }
  }
  return findings;
}

// ── What a push may update ────────────────────────────────────────────────

// Only branches and tags. Other refs (local checkpoints, notes, stashes of
// tools) stay on this machine.
export function refProblem(remoteRef: string): string | null {
  return remoteRef.startsWith("refs/heads/") || remoteRef.startsWith("refs/tags/")
    ? null
    : `${remoteRef} is not a branch or a tag; push branches (refs/heads/...) and tags only`;
}
