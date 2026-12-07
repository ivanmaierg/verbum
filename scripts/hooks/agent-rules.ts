// The rules of the coding-agent hooks (.claude/settings.json) for shell
// commands. Pure functions: a small shell parser and the checks on its
// result. agent.ts feeds them; agent.test.ts tests each rule with a command
// that must be refused and one that must pass.
//
// The parser is best effort: it reads quotes, escapes, pipes, command lists,
// command substitutions and `sh -c`. A command it cannot read is not refused
// for that reason. The git hooks and CI stay the real gate.

import { isAbsolute, relative, resolve } from "node:path";

// One simple command: its words with quotes removed, and the raw text of each
// word (to see $( ) and <( ) inside it).
export interface SimpleCommand {
  readonly words: ReadonlyArray<string>;
  readonly raw: ReadonlyArray<string>;
}

// A pipeline: commands joined by |. A command line is a list of pipelines.
export type Pipeline = ReadonlyArray<SimpleCommand>;

export interface Parsed {
  readonly pipelines: ReadonlyArray<Pipeline>;
  // The text inside $( ), ` `, <( ) and >( ), to check as commands too.
  readonly nested: ReadonlyArray<string>;
}

// The end of a $( ... ) or <( ... ) that starts at `open` (the "(").
function closingParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") {
      i++;
    } else if (c === "'") {
      const end = s.indexOf("'", i + 1);
      i = end === -1 ? s.length : end;
    } else if (c === "(") {
      depth++;
    } else if (c === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return s.length;
}

export function parseShell(input: string): Parsed {
  const pipelines: SimpleCommand[][] = [];
  const nested: string[] = [];
  let pipeline: SimpleCommand[] = [];
  let words: string[] = [];
  let raws: string[] = [];
  let word = "";
  let raw = "";
  let inWord = false;
  let skipNext = false; // the target of a redirection

  const endWord = () => {
    if (!inWord) return;
    if (skipNext) skipNext = false;
    else {
      words.push(word);
      raws.push(raw);
    }
    word = "";
    raw = "";
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) pipeline.push({ words, raw: raws });
    words = [];
    raws = [];
  };
  const endPipeline = () => {
    endCommand();
    if (pipeline.length > 0) pipelines.push(pipeline);
    pipeline = [];
  };

  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    const next = input[i + 1];
    if (c === "\\") {
      if (next === "\n") {
        i++;
        continue;
      }
      word += next ?? "";
      raw += c + (next ?? "");
      inWord = true;
      i++;
    } else if (c === "'") {
      const end = input.indexOf("'", i + 1);
      const stop = end === -1 ? input.length : end;
      word += input.slice(i + 1, stop);
      raw += input.slice(i, stop + 1);
      inWord = true;
      i = stop;
    } else if (c === '"') {
      inWord = true;
      raw += c;
      let j = i + 1;
      for (; j < input.length && input[j] !== '"'; j++) {
        const d = input[j]!;
        if (d === "\\" && j + 1 < input.length && '"\\$`'.includes(input[j + 1]!)) {
          word += input[j + 1];
          raw += d + input[j + 1];
          j++;
        } else if (d === "$" && input[j + 1] === "(") {
          const end = closingParen(input, j + 1);
          nested.push(input.slice(j + 2, end));
          word += input.slice(j, end + 1);
          raw += input.slice(j, end + 1);
          j = end;
        } else if (d === "`") {
          const end = input.indexOf("`", j + 1);
          const stop = end === -1 ? input.length : end;
          nested.push(input.slice(j + 1, stop));
          word += input.slice(j, stop + 1);
          raw += input.slice(j, stop + 1);
          j = stop;
        } else {
          word += d;
          raw += d;
        }
      }
      raw += '"';
      i = j;
    } else if ((c === "$" || c === "<" || c === ">") && next === "(") {
      const end = closingParen(input, i + 1);
      nested.push(input.slice(i + 2, end));
      word += input.slice(i, end + 1);
      raw += input.slice(i, end + 1);
      inWord = true;
      i = end;
    } else if (c === "`") {
      const end = input.indexOf("`", i + 1);
      const stop = end === -1 ? input.length : end;
      nested.push(input.slice(i + 1, stop));
      word += input.slice(i, stop + 1);
      raw += input.slice(i, stop + 1);
      inWord = true;
      i = stop;
    } else if (c === "#" && !inWord) {
      const end = input.indexOf("\n", i);
      i = (end === -1 ? input.length : end) - 1;
    } else if (c === " " || c === "\t") {
      endWord();
    } else if (c === "\n" || c === ";") {
      endPipeline();
    } else if (c === "&") {
      if (next === "&") i++;
      else if (next === ">") {
        // &> file
        endWord();
        skipNext = true;
        i++;
        continue;
      }
      endPipeline();
    } else if (c === "|") {
      if (next === "|") {
        i++;
        endPipeline();
      } else {
        if (next === "&") i++;
        endCommand();
      }
    } else if (c === ">" || c === "<") {
      // A redirection: drop it and its target. A digit before it (2>) is
      // part of it.
      if (inWord && /^\d+$/.test(word)) {
        word = "";
        raw = "";
        inWord = false;
      } else endWord();
      while (input[i + 1] === ">" || input[i + 1] === "&" || input[i + 1] === "<") i++;
      if (/\d/.test(input[i + 1] ?? "") && input[i] === "&") {
        i++;
        continue;
      }
      skipNext = true;
    } else {
      word += c;
      raw += c;
      inWord = true;
    }
  }
  endPipeline();
  return { pipelines, nested };
}

// ── The checks ─────────────────────────────────────────────────────────────

export interface Refusal {
  readonly what: string;
  readonly instead: string;
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
const FETCHERS = new Set(["curl", "wget"]);
const DELETERS = new Set(["rm", "rmdir", "unlink"]);

const basename = (p: string) => p.slice(p.lastIndexOf("/") + 1);

// The command without leading assignments and wrappers (env, sudo, ...).
export function unwrap(words: ReadonlyArray<string>): string[] {
  let i = 0;
  const rest = [...words];
  for (;;) {
    while (i < rest.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[i]!)) i++;
    const name = basename(rest[i] ?? "");
    if (name === "env" || name === "sudo" || name === "doas") {
      i++;
      while (i < rest.length && rest[i]!.startsWith("-")) i++;
      continue;
    }
    if (name === "command" || name === "exec" || name === "nohup" || name === "time" || name === "builtin") {
      i++;
      continue;
    }
    return rest.slice(i);
  }
}

const NO_VERIFY: Refusal = {
  what: "a git command with --no-verify, which skips the git hooks",
  instead: "fix what the hook reports and run the command again (CONTRIBUTING.md says what each hook checks)",
};
const FORCE_PUSH: Refusal = {
  what: "a force push, which rewrites history on the remote",
  instead: "push new commits on top; if history must change, ask the maintainer",
};
const MIRROR: Refusal = {
  what: "git push --mirror, which pushes every local ref",
  instead: "push one branch: git push origin <branch>",
};
const OTHER_REF: Refusal = {
  what: "a push to a ref that is not a branch or a tag",
  instead: "push a branch (refs/heads/...) or a tag (refs/tags/...)",
};
const HOOKS_PATH: Refusal = {
  what: "a change of core.hooksPath, which turns the git hooks off",
  instead: "leave it as `bun run hooks:install` set it",
};
const NETWORK_SHELL: Refusal = {
  what: "a script from the network run by a shell (curl or wget into sh, bash or zsh)",
  instead: "download it to a file, read it, check its checksum, then run that file",
};
const DELETE_OUTSIDE: Refusal = {
  what: "a delete whose target is outside the repository, or is not a plain path",
  instead: "delete only inside the repository with a literal relative path; leave other files to a person",
};

// Short options of git commit that take a value: a cluster stops there.
const COMMIT_VALUE_FLAGS = new Set(["m", "F", "c", "C", "t"]);

function gitRefusals(args: ReadonlyArray<string>): Refusal[] {
  const out: Refusal[] = [];
  let i = 0;
  // Global options before the subcommand.
  for (; i < args.length; i++) {
    const a = args[i]!;
    if (a === "-C" || a === "-c" || a === "--git-dir" || a === "--work-tree" || a === "--namespace") {
      i++;
      continue;
    }
    if (!a.startsWith("-")) break;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (sub === "commit" || sub === "merge" || sub === "push") {
    if (rest.includes("--no-verify")) out.push(NO_VERIFY);
  }
  if (sub === "commit") {
    for (const a of rest) {
      if (!/^-[A-Za-z]+$/.test(a)) continue;
      for (const f of a.slice(1)) {
        if (COMMIT_VALUE_FLAGS.has(f)) break;
        if (f === "n") out.push(NO_VERIFY);
      }
    }
  }
  if (sub === "push") {
    const positional: string[] = [];
    for (let j = 0; j < rest.length; j++) {
      const a = rest[j]!;
      if (a === "--force" || a.startsWith("--force-with-lease") || a === "--force-if-includes") out.push(FORCE_PUSH);
      else if (/^-[A-Za-z]+$/.test(a) && a.includes("f")) out.push(FORCE_PUSH);
      else if (a === "--mirror") out.push(MIRROR);
      else if (a === "-o" || a === "--push-option" || a === "--repo" || a === "--receive-pack" || a === "--exec") j++;
      else if (!a.startsWith("-")) positional.push(a);
    }
    for (const spec of positional.slice(1)) {
      if (spec.startsWith("+")) out.push(FORCE_PUSH);
      const target = spec.replace(/^\+/, "").split(":").pop() ?? "";
      if (target.startsWith("refs/") && !target.startsWith("refs/heads/") && !target.startsWith("refs/tags/")) {
        out.push(OTHER_REF);
      }
    }
  }
  return out;
}

// A read of core.hooksPath is fine; anything else that names it is not.
function hooksPathRefusal(words: ReadonlyArray<string>): Refusal | null {
  if (!words.some((w) => /core\.hookspath/i.test(w))) return null;
  const cmd = unwrap(words);
  const readOnly =
    basename(cmd[0] ?? "") === "git" &&
    cmd.includes("config") &&
    cmd.some((w) => w === "--get" || w === "--get-all" || w === "get" || w === "--list" || w === "-l");
  return readOnly ? null : HOOKS_PATH;
}

// The targets of rm, rmdir or unlink that are outside `root` (or not plain).
function deleteRefusal(
  cmd: ReadonlyArray<string>,
  raw: ReadonlyArray<string>,
  cwd: string,
  root: string,
  real: (path: string) => string,
): Refusal | null {
  const offset = raw.length - cmd.length;
  let options = true;
  for (let j = 1; j < cmd.length; j++) {
    const target = cmd[j]!;
    if (options && target === "--") {
      options = false;
      continue;
    }
    if (options && target.startsWith("-")) continue;
    const text = raw[j + offset] ?? target;
    if (/[$`*?~[]/.test(text) || target === "") return DELETE_OUTSIDE;
    const full = real(isAbsolute(target) ? target : resolve(cwd, target));
    const rel = relative(real(root), full);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return DELETE_OUTSIDE;
  }
  return null;
}

export interface ShellContext {
  // The folder the command runs in, and the repository root.
  readonly cwd: string;
  readonly root: string;
  // Resolves symbolic links (/var and /private/var on macOS). Default: none.
  readonly realPath?: (path: string) => string;
}

export function shellRefusals(command: string, context: ShellContext, depth = 0): Refusal[] {
  if (depth > 3) return [];
  const parsed = parseShell(command);
  const out: Refusal[] = [];
  for (const pipeline of parsed.pipelines) {
    let fetched = false;
    for (const simple of pipeline) {
      const cmd = unwrap(simple.words);
      const name = basename(cmd[0] ?? "");
      const hooks = hooksPathRefusal(simple.words);
      if (hooks !== null) out.push(hooks);
      if (name === "git") out.push(...gitRefusals(cmd.slice(1)));
      if (FETCHERS.has(name)) fetched = true;
      if (SHELLS.has(name)) {
        if (fetched) out.push(NETWORK_SHELL);
        const fromNetwork = simple.raw.some((r) => /[$<]\(\s*(curl|wget)\b|`\s*(curl|wget)\b/.test(r));
        if (fromNetwork) out.push(NETWORK_SHELL);
        const c = cmd.findIndex((w, k) => k > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(w));
        if (c !== -1 && cmd[c + 1] !== undefined) out.push(...shellRefusals(cmd[c + 1]!, context, depth + 1));
      }
      if (name === "eval") out.push(...shellRefusals(cmd.slice(1).join(" "), context, depth + 1));
      if (DELETERS.has(name)) {
        const refusal = deleteRefusal(cmd, simple.raw, context.cwd, context.root, context.realPath ?? ((p) => p));
        if (refusal !== null) out.push(refusal);
      }
    }
  }
  for (const inner of parsed.nested) out.push(...shellRefusals(inner, context, depth + 1));
  // One line per kind of refusal.
  return out.filter((r, k) => out.indexOf(r) === k);
}
