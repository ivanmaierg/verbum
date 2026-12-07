# Notes for coding agents

verbum is a public repository. These rules apply to any coding agent that works on it.

- **Nothing private enters the repository.** No absolute path of a home folder, no personal e-mail address, no name of a private project or an employer, no secret. This covers files, commit messages, pull request texts and comments.
- **Use the git hooks, never skip them.** Install them once with `bun run hooks:install`. Do not use `--no-verify`, and do not change `core.hooksPath`. CI runs the same checks, so a skipped hook fails there.
- **Commit messages follow Conventional Commits**: `type(scope): description`.
- **Run the checks before a push**: `bun run typecheck` and `bun run test`. When `demo/` changed, run them in `demo/` too.
- **Never rewrite pushed history**: no force push, no `git push --mirror`. Push branches and tags only.

For Claude Code, `.claude/settings.json` turns these rules into hooks. Before a shell command, they refuse `--no-verify`, a force push, `git push --mirror`, a push of a ref that is not a branch or a tag, a change of `core.hooksPath`, a script from the network piped into a shell, and a delete outside the repository. Before and after a file is written, they refuse private data and secrets in files that git tracks. They also deny reads of `.env` files (except the examples) and of private keys. Other tools: follow the same rules by hand.

More: [CONTRIBUTING.md](CONTRIBUTING.md) (setup, what each hook checks) and [SECURITY.md](SECURITY.md) (how to report a vulnerability).
