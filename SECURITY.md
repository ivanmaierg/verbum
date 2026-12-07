# Security policy

## Report a vulnerability

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** ([direct link](https://github.com/ivanmaierg/verbum/security/advisories/new)). Only the maintainer sees the report.

Do not open a public issue or pull request for a vulnerability.

Include:

- what an attacker can do, and what they need first;
- the steps to reproduce it, with the verbum version (`verbum --version`) and your system;
- the affected part: the `verbum` program, the demo site in `demo/`, or the repository and its CI.

You get a first answer within 7 days. When a fix is ready, it ships in a release or on `main`, and the advisory is published with credit to you, unless you ask not to be named.

## Supported versions

verbum is before its first stable release. Only the latest code on `main` gets security fixes.

## Scope

In scope:

- the `verbum` program (CLI and TUI), including the files it writes and the text it shows from the Bible API;
- the demo site in `demo/` and its server code;
- this repository's workflows and git hooks.

Out of scope:

- the Free Use Bible API (`bible.helloao.org`) itself: report its problems to its owners;
- a denial of service that needs only many requests to the demo site, beyond the limits it documents.
