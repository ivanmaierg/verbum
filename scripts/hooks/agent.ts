// Hooks for coding agents (.claude/settings.json). They stop an agent before
// the damage, with the same rules as the git hooks:
//
//   bun scripts/hooks/agent.ts pre-shell    before a shell command
//   bun scripts/hooks/agent.ts pre-file     before a file is written or edited
//   bun scripts/hooks/agent.ts post-file    after a file is written or edited
//
// Each reads the hook input (JSON) on stdin. pre-* refuse with exit code 2 and
// a message on stderr: what was refused and what to do instead. post-file
// cannot undo the write; it tells the agent, as a "block" decision, what to
// remove. No question is asked, and no matched value is printed.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { extraRules, gitleaks, HookFailure } from "./check";
import { shellRefusals, type Refusal } from "./agent-rules";
import { LINE_RULES, messageFindings, type LineRule } from "./rules";

interface HookInput {
  readonly cwd?: string;
  readonly tool_name?: string;
  readonly tool_input?: Record<string, unknown>;
}

function git(cwd: string, ...args: string[]): { code: number; out: string } {
  const p = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode ?? 1, out: p.stdout.toString() };
}

// The repository the agent works in: $CLAUDE_PROJECT_DIR, else the input cwd.
function repositoryRoot(input: HookInput): string | undefined {
  const start = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  const r = git(start, "rev-parse", "--show-toplevel");
  return r.code === 0 ? r.out.trim() : undefined;
}

// The real path of a file that may not exist yet: its nearest existing folder.
function realPath(path: string): string {
  let dir = path;
  const tail: string[] = [];
  while (!existsSync(dir)) {
    tail.unshift(dir.slice(dir.lastIndexOf("/") + 1));
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return join(realpathSync(dir), ...tail);
}

// The path of the file inside the repository, or undefined when the rules do
// not apply: outside the repository, or ignored by git (never committed).
function trackedPath(root: string, file: string): string | undefined {
  const full = realPath(isAbsolute(file) ? file : resolve(root, file));
  const rel = relative(realpathSync(root), full);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return undefined;
  // A tracked file is checked even when an ignore pattern matches it.
  const tracked = git(root, "ls-files", "--error-unmatch", "--", rel).code === 0;
  if (!tracked && git(root, "check-ignore", "-q", "--no-index", "--", rel).code === 0) return undefined;
  return rel;
}

// The new text of a Write, Edit, MultiEdit or NotebookEdit call.
function newText(toolInput: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const key of ["content", "new_string", "new_source"]) {
    const v = toolInput[key];
    if (typeof v === "string") parts.push(v);
  }
  const edits = toolInput.edits;
  if (Array.isArray(edits)) {
    for (const e of edits) if (e && typeof (e as { new_string?: unknown }).new_string === "string") parts.push((e as { new_string: string }).new_string);
  }
  return parts.join("\n");
}

// gitleaks on a text: the rule and the line of each finding, never the value.
function secretFindings(root: string, text: string): string[] {
  const p = Bun.spawnSync([gitleaks(), "stdin", "--redact", "--no-banner", "--verbose", "--exit-code", "1"], {
    cwd: root,
    stdin: new TextEncoder().encode(text),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (p.exitCode === 0) return [];
  const out = p.stdout.toString() + p.stderr.toString();
  const rules = [...out.matchAll(/^RuleID:\s*(\S+)/gm)].map((m) => m[1]);
  const lines = [...out.matchAll(/^Line:\s*(\d+)/gm)].map((m) => m[1]);
  // Exit 1 with findings is a secret. Anything else is gitleaks failing: say
  // so, and print no output (it could hold the text).
  if (p.exitCode !== 1 || rules.length === 0) {
    throw new HookFailure(
      `gitleaks did not finish (exit code ${p.exitCode ?? "none"})`,
      [],
      "run `bun run hooks:install` to reinstall the pinned gitleaks, then try again",
    );
  }
  return rules.map((rule, i) => `line ${lines[i] ?? "?"}: a possible secret (gitleaks rule ${rule})`);
}

function contentFindings(root: string, text: string): string[] {
  const rules: LineRule[] = [...LINE_RULES, ...extraRules()];
  return [...messageFindings(text, rules), ...secretFindings(root, text)];
}

function refuse(lines: ReadonlyArray<string>): never {
  process.stderr.write(`${lines.join("\n")}\n`);
  process.exit(2);
}

function preShell(input: HookInput, root: string): void {
  const command = input.tool_input?.command;
  if (typeof command !== "string") return;
  const refusals: Refusal[] = shellRefusals(command, { cwd: input.cwd ?? root, root, realPath });
  if (refusals.length === 0) return;
  refuse([
    "verbum agent hook: this shell command was refused.",
    ...refusals.flatMap((r) => [`- Refused: ${r.what}.`, `  Instead: ${r.instead}.`]),
  ]);
}

function preFile(input: HookInput, root: string): void {
  const toolInput = input.tool_input ?? {};
  const file = toolInput.file_path ?? toolInput.notebook_path;
  if (typeof file !== "string") return;
  const rel = trackedPath(root, file);
  if (rel === undefined) return;
  const found = contentFindings(root, newText(toolInput));
  if (found.length === 0) return;
  refuse([
    `verbum agent hook: the change to ${rel} was refused: its new text has private data or a possible secret:`,
    ...found.map((f) => `- ${f}`),
    "Instead: leave the value out (use a relative path, an example.com address, or a setting read at run time), then write the file again.",
  ]);
}

function postFile(input: HookInput, root: string): void {
  const toolInput = input.tool_input ?? {};
  const file = toolInput.file_path ?? toolInput.notebook_path;
  if (typeof file !== "string") return;
  const rel = trackedPath(root, file);
  if (rel === undefined || !existsSync(join(root, rel))) return;
  const bytes = readFileSync(join(root, rel));
  if (bytes.includes(0)) return;
  const found = contentFindings(root, bytes.toString("utf8"));
  if (found.length === 0) return;
  const reason = [
    `verbum agent hook: ${rel} now has private data or a possible secret.`,
    ...found.map((f) => `- ${f}`),
    "Remove it from the file now, before any commit; the git hooks refuse it too.",
  ].join("\n");
  process.stdout.write(`${JSON.stringify({ decision: "block", reason })}\n`);
}

async function main(command: string | undefined): Promise<void> {
  let input: HookInput;
  try {
    input = JSON.parse(await Bun.stdin.text()) as HookInput;
  } catch {
    refuse(["verbum agent hook: the hook input is not JSON.", "Instead: run this script only from the hooks in .claude/settings.json."]);
  }
  const root = repositoryRoot(input);
  if (root === undefined) return;
  process.chdir(root);
  try {
    if (command === "pre-shell") preShell(input, root);
    else if (command === "pre-file") preFile(input, root);
    else if (command === "post-file") postFile(input, root);
    else refuse([`verbum agent hook: unknown command "${command ?? ""}".`, "Instead: use pre-shell, pre-file or post-file."]);
  } catch (error) {
    if (!(error instanceof HookFailure)) throw error;
    refuse([`verbum agent hook: ${error.what}.`, ...error.details.map((d) => `- ${d}`), `Instead: ${error.fix}.`]);
  }
}

if (import.meta.main) await main(process.argv[2]);
