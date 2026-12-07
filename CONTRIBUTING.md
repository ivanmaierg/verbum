# Contributing to verbum

verbum is a public repository. Everything you commit, every commit message and every pull request text is public. Keep private data out of all of them.

## Set up

1. Install [Bun](https://bun.sh) 1.3.14 or later.
2. Install the dependencies:

   ```sh
   bun install
   ```

3. Install the git hooks:

   ```sh
   bun run hooks:install
   ```

The install command does two things, for this clone only:

- It downloads the pinned [gitleaks](https://github.com/gitleaks/gitleaks) release for your machine, checks its SHA-256 against the value in `scripts/hooks/install.sh`, and keeps it in `.git/verbum-tools/`. Nothing is installed globally.
- It sets `git config core.hooksPath scripts/hooks`. The setting applies to every worktree of the clone.

Running it again is safe. To remove the hooks, run `git config --unset core.hooksPath`. If the clone already has hooks of another tool, the command stops and says so; `bash scripts/hooks/install.sh --force` replaces them. Without network access, pass a release archive you already have: `bash scripts/hooks/install.sh --archive <file>` (it is checked against the same checksum).

The hooks run on macOS and Linux (arm64 and x86_64), with git 2.36 or later. They never ask a question, so a coding agent can run them. When a hook fails, it prints what failed and how to fix it.

## What the hooks check

| Hook | Checks | Time |
|---|---|---|
| `pre-commit` | The staged changes: private data, file names that must not be committed, and a secret scan (gitleaks). | about 2 seconds |
| `commit-msg` | The message follows [Conventional Commits](https://www.conventionalcommits.org/), and has no private data. | under a second |
| `pre-push` | Only branches and tags are pushed. For every pushed commit, merge commits included: private data, the commit message, and a secret scan. Then `bun run typecheck` and `bun run test` on the checked-out files (so check out the branch you push, with no local edits); the demo's typecheck and tests when `demo/` changed; the hook tests when `scripts/hooks/` changed. | about 30 seconds |

CI runs the same checks in the job **Hooks**, because a hook can be skipped. Do not skip a hook (`--no-verify`): CI fails the same way, and a secret that reached a pushed commit stays in history.

### Private data

A line that you add is refused when it contains:

- an absolute path of a home folder (`/Users/<name>/…`, `/home/<name>/…`, `C:\Users\<name>\…`). Use a relative path, `~` or `$HOME`. The demo user, the CI runner and the shared macOS folder are allowed; these accepted cases, each with its reason, are in `scripts/hooks/rules.ts`.
- a temporary folder of one machine (under `/var/folders` or `/private/tmp`).
- a personal e-mail address (Gmail, Outlook, iCloud, Proton and similar). Use an address at `example.com`, or your GitHub noreply address as the author of your commits.
- a word from your own private lists, which never enter the repository:
  - `~/.config/repo-security/private-terms.txt`: one term per line, matched as plain text in any case;
  - `.git/info/private-patterns`: one regular expression per line (`#` starts a comment);
  - the setting `VERBUM_PRIVATE_PATTERNS`: regular expressions, one per line.

  A refusal names the line of the term in your list, never the term.

These files are refused by name: `.env` and `.env.*` (except `.env.example` and `.env.sample`), private keys and certificates (`*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa` and similar), `.claude/settings.local.json`, `.atl/`, `odd/` and `.vercel/`. A file over 512 KiB is refused too: keep large or generated files out of git, and compress a screenshot.

### Secrets

gitleaks scans the staged changes and the pushed commits with its default rules. It prints the file, the line and the rule, with the value redacted. If it finds a real secret, remove it and rotate it: a secret that was pushed is public. For a false positive, add the finding's fingerprint to `.gitleaksignore` in a pull request.

### Commit messages

The first line is `type(scope): description`. The scope is optional; `!` after the type or scope marks a breaking change. The types are `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `style`, `build`, `ci`, `chore` and `revert`. A body starts after one blank line. Messages that git writes itself (`Merge …`, `Revert "…"`, `fixup! …`, `squash! …`) pass.

```text
fix(cache): clear removes only the files verbum wrote

The longer explanation goes here.
```

## Hooks for coding agents

[AGENTS.md](AGENTS.md) has the rules for any coding agent. For Claude Code, the tracked `.claude/settings.json` adds hooks that run `scripts/hooks/agent.ts` and reuse the rules of the git hooks:

| When | Refused |
|---|---|
| Before a shell command | `--no-verify` on `git commit`, `git push` or `git merge`; a force push (`--force`, `-f`, `--force-with-lease`, `+branch`); `git push --mirror`; a push of a ref that is not a branch or a tag; a change of `core.hooksPath`; a script from the network piped into a shell (`curl … \| sh`, `bash <(wget …)`); a delete (`rm`, `rmdir`, `unlink`) whose target is outside the repository or is not a plain path. |
| Before a file is written or edited | New text with private data (the rules above, your private terms included) or a possible secret (gitleaks), in a file that git would track. Files outside the repository and ignored files are not checked. |
| After a file is written or edited | The same check on the whole file; the agent is told what to remove. |

A refusal says what was refused and what to do instead; it never prints the matched value. The settings also deny reads of `.env` files (except `.env.example` and `.env.sample`) and of private keys. The shell parser is best effort: the git hooks and CI stay the real gate.

## Make a change

1. Branch from `main`.
2. Write a test first when a test can run (`bun test`).
3. Run `bun run typecheck` and `bun run test`. For a change in `demo/`, run them in `demo/` too.
4. Open a pull request against `main`. The checks **Test and compile**, **Demo site** and **Hooks** must pass.

The code-review rules of the project are in [docs/house-rules.md](docs/house-rules.md). To report a vulnerability, see [SECURITY.md](SECURITY.md); do not open a public issue.
