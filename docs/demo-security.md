# The verbum demo: threat model and security requirements

The demo is a small site on Vercel. A visitor opens it, starts a session, and gets a terminal in the browser with the real verbum binary. The binary runs in a Vercel Sandbox (a Firecracker microVM) made for that visitor.

This document says what can go wrong, what the design does about it, and how each requirement is checked. The code is in [`demo/`](../demo/). The security fixes in verbum itself are in `src/`.

**Status on 2026-12-07: Part 1 is done. Nothing runs on Vercel yet.** No Vercel project, sandbox, token or deployment exists. Every check below ran on a laptop: unit tests, and one local run with the bridge as a local process. The points that need a real sandbox are listed in [Open points for Part 2](#open-points-for-part-2).

## What runs where

```
browser ── GET /                     static page, from the CDN (prerendered at build time)
        ── POST /api/session         route handler: limits, then one sandbox
        ── wss://<sandbox>/term      the terminal bridge in the sandbox
        ── POST /api/session-end     route handler: stops the sandbox

sandbox ── GET https://<site>/bible/<session key>/<path>     route handler: the gate
site    ── GET https://<site>/bible-cache/<path>             route handler behind the CDN cache
        ── GET https://bible.helloao.org/api/<path>          the Bible API (someone else's service)
```

The site is built with Next.js. **Every page is static**: it is prerendered at build time, served from the CDN, and reads no request data. **Only two things run on the server**, as route handlers, and they cannot be static:

1. **The session function** (`/api/session`, `/api/session-end`). It creates and stops sandboxes, so it holds the Vercel credential (the platform's OIDC token), and it enforces the limits.
2. **The Bible API proxy** (`/bible/…`, `/bible-cache/…`). It checks a session key, applies rate limits and asks the Bible API.

A full static export (`output: 'export'`) is not possible with these two handlers. They stay on the same project; they are not split to another host.

## Assets

| Asset | Why it matters |
|---|---|
| The visitor's browser | A terminal stream can carry control sequences. The page must not let one act on the browser. |
| Ivan's Vercel account (Hobby) | Quota: 5 h active CPU, 420 GB-hours of memory, 5,000 sandbox creations and 20 GB of transfer per month, 10 sandboxes at once. When the quota is used up, creation pauses; nothing is charged. |
| The Vercel credential and the server secret | They can create sandboxes and read the limit store. |
| Other people on the internet | A sandbox with open egress is a free machine for scans and abuse. |
| The Bible API (bible.helloao.org) | A free service that belongs to AO Lab. The demo must not load it. |
| The visitor's network address | Personal data. It is needed only to count sessions. |

## Who attacks, and how

| # | Threat | Answer |
|---|---|---|
| T1 | A visitor escapes verbum into a shell. | The bridge starts verbum directly, with no shell, once. No argument or environment variable comes from the visitor. When verbum ends, the bridge ends. |
| T2 | verbum is tricked into starting a process, opening a file or following a URL. | verbum has no code that does this from the TUI. Tests read the source and fail if such code appears. |
| T3 | A sandbox is used to attack other hosts. | Egress is denied except our own domain. The sandbox lives 10 minutes at most. |
| T4 | A secret leaks into the sandbox. | The sandbox gets no secret: a SHA-256 of the session credential, two URLs of this site and paths. |
| T5 | One person uses up the quota. | 5 sessions per address in 24 hours, 1 at a time, an IPv6 /64 is one address. Site caps: 5 at once, 30 per day. |
| T6 | Someone attaches to another visitor's terminal. | Each session has a 256-bit credential, sent in the first WebSocket message. One client, once. |
| T7 | Another site starts sessions with the visitor's browser (CSRF). | POST only, same-origin check (`Origin`, `Sec-Fetch-Site`). No cookie exists, so there is no ambient authority. |
| T8 | A request chooses the image, the command, the time limit or the egress. | The session function reads none of these from the request. They are constants. |
| T9 | Text from the Bible API carries control sequences to the terminal. | verbum removes control codes at every boundary (PR #46). The browser terminal also swallows the sequences the demo does not need. |
| T10 | A translation id or book id leaves its folder or changes the request path. | verbum checks the shape of every id before it builds a URL or a file name (PR #47). |
| T11 | The demo or verbum loads the Bible API. | Sessions talk only to our caching proxy. The proxy has rate limits and a site-wide cap. verbum itself paces `sync`, bounds the prefetch and backs off (PRs #48, #49, #50). |
| T12 | Script injection in the page. | A strict Content-Security-Policy: no `unsafe-inline`, no `eval`, no nonce, no third-party origin. |
| T13 | A dependency or a CI action is replaced. | Exact pins and lockfiles, checksums for downloaded binaries, actions pinned by commit SHA. |
| T14 | The raw address of a visitor is stored or logged. | The store holds a keyed hash (HMAC-SHA256) with an expiry. Logs hold no address and no credential. |

Out of scope: an escape from the Firecracker microVM, and an attack on Vercel itself. A visitor who shares their own session credential shares their own session.

## Requirements and status

Legend: **Tested** = an automated test in the repository. **Checked** = a recorded manual check in Part 1. **Part 2** = needs a real sandbox or deployment.

### The visitor only gets verbum

| Requirement | How | Status |
|---|---|---|
| The terminal runs verbum and nothing else. | `demo/sandbox/bridge.ts` starts one program with `Bun.spawn([program])` (exec, no shell), fixed arguments (none) and a fixed environment. | Tested: `demo/tests/bridge.test.ts` ("the program gets no argument and only the fixed environment"). |
| No shell on quit. | When the program ends, the socket closes, the bridge stops listening and exits. Nothing is started again. | Tested ("when the program quits…"). Checked: after `q` in the browser, no bridge and no verbum process was left. |
| No shell on a crash. | The same path as quit. | Tested ("when the program crashes…"). |
| No shell through any key. | Ctrl+C, Ctrl+Z, Ctrl+D and Ctrl+\ reach the program as bytes; the terminal is in raw mode and has no shell as parent. | Tested ("control keys are bytes…"). Checked in the browser: after Ctrl+Z and Ctrl+D, the process tree under the bridge was `bridge → verbum`, with 0 shells. |
| verbum runs as an unprivileged user. | The snapshot has a user `demo` with no sudo. The session function starts the bridge with `sandbox.asUser("demo")`. The binaries belong to root. | Part 2. |
| verbum cannot start a process. | No process API in `src/`. | Tested: `src/core/reach.test.ts`. |
| verbum cannot open a chosen file path. | Only the cache, the preferences and the debug log (named by an environment variable) touch the file system. The TUI takes no path from the reader. | Tested: `src/core/reach.test.ts`. |
| verbum cannot follow a chosen URL. | One place sends requests: the API client, to the configured base URL, with redirects refused. | Tested: `src/core/reach.test.ts`, `src/api/api-client.test.ts`. |
| `verbum sync` is not reachable from a session. | The bridge passes no argument, and the TUI has no sync command. | Tested: bridge test (no argument) and `src/core/reach.test.ts` ("the TUI cannot run a sync…"). |

### The sandbox cannot be used against others

| Requirement | How | Status |
|---|---|---|
| Egress is denied, except one host. | `networkPolicy: { allow: [<our own host>] }`. The one host is **the demo's own domain** (the proxy), not the Bible API. No other domain, no IP range. | Tested: the session function passes only its own host (`demo/tests/session.test.ts`). The firewall itself: Part 2. |
| No secret and no token enters the sandbox. | The sandbox environment: the SHA-256 of the session credential, the allowed origin, the proxy URL with the session key, paths. | Tested: "the sandbox gets only its SHA-256", and the list of spec fields. |
| Hard time limit of 10 minutes. | `timeout: 600000` on the sandbox (the platform stops it), `timeoutMs` on the bridge command, and the bridge's own timer. | Tested: the bridge timer ("at the time limit…"). The platform limit: Part 2. |
| A start that fails does not leave a sandbox or a held place. | If the sandbox does not start, or the session records cannot be written, the sandbox is stopped and the places of a running session are free again. The attempt still counts in the day, so a broken snapshot cannot be retried without limit. If a stop fails and the sandbox may still run, the session keeps its place until its time limit; a sandbox that is already gone counts as stopped. | Tested: `demo/tests/session.test.ts`, `demo/tests/limits.test.ts`. |
| The sandbox stops on quit and on disconnect. | The bridge exits on both. The page then calls `/api/session-end`, which stops and deletes the sandbox. `sendBeacon` covers a closed tab. The time limit is the backstop. | Tested: bridge exit on quit and disconnect; `/api/session-end` stops the sandbox. Part 2: whether a sandbox can also stop itself when the bridge exits. |

The session key in the proxy URL is the only session value inside the sandbox. It is not a secret of ours: it gives rate-limited Bible text for the life of the session, and nothing else.

### Limits per person (Ivan's rule)

| Requirement | How | Status |
|---|---|---|
| At most 5 sessions per address in 24 hours. | A sliding window: a session is free again 24 hours after it started. | Tested: `demo/tests/limits.test.ts`. |
| 1 session at a time per address. | A place that the session holds until it ends, or until its time limit plus 30 seconds. | Tested. |
| An IPv6 /64 is one address. | `addressGroup` keeps the first 64 bits. An IPv4-mapped address is its IPv4 address. | Tested: `demo/tests/address.test.ts`, and through the session function. |
| The address comes from Vercel, not from a client header. | `x-vercel-forwarded-for`. Vercel sets it and overwrites a value the client sent. Without it the request is refused. | Tested. Part 2: confirm the header on a real deployment. |
| No raw address is stored. | The store key is HMAC-SHA256(server secret, address group). Every entry expires (24 hours at most). | Tested ("nothing in the store holds the credential or the raw address"). |
| A site cap on sessions at once, below the plan's 10. | 5. | Tested. |
| A site cap per day inside the Hobby quota. | 30 a day: at most 900 a month, 300 GB-hours of memory (limit 420), and under 4 hours of CPU at 15 seconds each (limit 5). | Tested. Part 2: measure the real CPU of a session and adjust. |
| A clear message at a limit. | HTTP 429 with a message for each of the four limits, shown on the page's last line. | Tested. |
| Two requests at the same moment cannot pass a limit. | Each step is "take the place, then count" in one atomic store operation. | Tested ("ten requests at the same moment…"). |
| A store that works on Hobby. | **Upstash Redis** from the Vercel Marketplace (free tier), through its REST API. Reason: it is the store Vercel offers on Hobby, and MULTI/EXEC makes the two store operations atomic. The client is 60 lines of `fetch` (no dependency). The limit logic is plain TypeScript over a 6-function interface, so the same code runs in tests with a memory store. | The logic: tested. The Upstash client: its requests are tested with a stand-in for `fetch` (`demo/tests/production.test.ts`); against a real database: Part 2. |

### The session address is not a secret by luck

| Requirement | How | Status |
|---|---|---|
| Each session has its own unguessable credential. | 32 random bytes. The browser gets it once. The store and the sandbox hold only its SHA-256. | Tested. |
| Without the credential nobody can attach. | The bridge closes a socket whose first message is not the credential, and a socket that sends none in 10 seconds. The comparison is constant-time. | Tested (6 wrong first messages, binary input before auth, the timeout). |
| The credential is not in the address. | It goes in the first WebSocket message. | Tested (page code), checked in the browser. |
| One client, once. | After a client is accepted, every other socket is refused, also after that client is gone. | Tested. |
| POST only. | Only `POST` is exported from the route handlers; the handler also checks. | Tested; checked on the local server (`GET /api/session` → 405). |
| No parameter chooses the image, the command or the time limit. | The request can say one thing: `{"motion":"reduce"}` (the visitor's reduced-motion setting; verbum then runs without animation). Every other body, field and query is ignored. | Tested ("takes no parameter…", "the one input is less motion…"). |
| The origin is checked. | `Origin` must be this site's own https origin; `Sec-Fetch-Site`, when present, must be `same-origin`. | Tested; checked on the local server (403 for another origin). |
| A sandbox address is accepted only on the sandbox domain. | The session function refuses an address that is not `wss://…​.vercel.run`, and stops that sandbox. | Tested. Part 2: confirm the real domain suffix. |

### The page

| Requirement | How | Status |
|---|---|---|
| A strict Content-Security-Policy. | `default-src 'none'; script-src 'self' <hashes>; style-src 'self'; connect-src 'self' wss://*.vercel.run; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`. | Tested: `demo/tests/headers.test.ts`. Checked: the header on the local server; a session started and ran in a browser under this policy. |
| Frame and connect sources limited. | No frame in either direction: the page draws the terminal itself (xterm.js from our bundle). The only outside connection is the sandbox WebSocket. | Tested. |
| No third-party script. | Everything is in the bundle. No CDN, no font service, no tweakcn at run time. | Tested ("loads nothing from another origin"). |
| `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, a frame policy. | `nosniff`, `no-referrer`, every listed feature off (clipboard read off), `X-Frame-Options: DENY`. Also HSTS, COOP and CORP. | Tested. |
| Cookies. | There are none. | Tested (no `set-cookie`, no `document.cookie`, no storage). |
| No analytics, no personal data. | None. | Tested. |

**Static pages and a strict policy.** Next.js writes the data of a prerendered page into its HTML as inline scripts. `script-src 'self'` alone would refuse them. A nonce would work, but a nonce is new for every response, so every page would render on the server for each request. The choice: **hashes**. `demo/scripts/build.mjs` builds, reads the inline scripts of the prerendered pages, writes their SHA-256 into the policy, and builds again. Then it checks that every inline script of the final pages is in the policy; if one is not, the build fails. The cost: the build runs twice, the policy header grows by one hash per inline script (5 today), and a Next.js upgrade that changes those scripts needs no manual step but is caught by the same check.

**One known console message.** xterm.js tries to add a style element when it starts. The policy refuses it (`style-src 'self'`), and the terminal uses its WebGL renderer, which needs none. Without WebGL the terminal still runs but with fewer colors. The policy stays strict.

### The terminal stream

| Requirement | How | Status |
|---|---|---|
| API text cannot send control sequences. | Found: verbum printed verse text, translation names, language names and book ids as they came; a saved translation name too. Fixed in verbum: `inertText` removes C0 controls (ESC), DEL and C1 controls at the API adapter, the cache and the preferences store. | Tested with RED tests: `src/domain/inert-text.test.ts`, `src/api/inert-api-text.test.ts`. PR #46, merged. |
| The browser terminal has what the demo does not need turned off. | `demo/lib/terminal-policy.ts`: OSC 52 (clipboard), OSC 8 (hyperlinks), OSC 0/1/2 (title), OSC 7, OSC 9/777 (notifications) and Sixel are swallowed; links are never opened; window operations are off; no proposed API. `Permissions-Policy` turns clipboard read off. | Part of the page code; the options are constants. Not covered by an automated browser test. |

### verbum itself

| Requirement | Finding | Status |
|---|---|---|
| Cache paths. | Safe before: the file store encodes the key (`encodeURIComponent`) and refuses `.` and `..`. | Reviewed. |
| Preferences path. | One fixed file name in the config directory. Hardened earlier (PR #32). | Reviewed. |
| Translation ids in a URL. | Not checked before: `../../x` changed the request path. Fixed: `isTranslationId` at the adapter, the cache, the API list and the preferences. | Tested (RED). PR #47, merged. |
| Book ids. | Safe before: only the 66 canonical ids are accepted. | Reviewed. |
| HTTPS only. | The base URL is https; `VERBUM_API_BASE_URL` accepts only https; a redirect is an error. | Tested. PR #48, merged. |
| A timeout on every request. | 15 seconds; 60 for the translation list (1.3 MB). | Tested. PR #48. |
| A size limit on responses. | 8 MB, checked while the body is read. | Tested. PR #48. |

### Protect the Bible API

The Bible API (bible.helloao.org) is a free service of AO Lab. Neither the demo nor verbum may load or abuse it.

**The owner's rules.** Read on 2026-12-07 at <https://bible.helloao.org/docs/>:

- "No usage limits", "No API key", "No account, key or approval".
- "Store & cache: Yes. Cache, store and download without expiry", "Copy and store on your own hardware, servers, or on a device so it works offline."
- "AO Lab adds no restrictions; each text keeps its own notice."

No rate limit is published and no rule forbids a proxy or a cache. The proxy passes the JSON on unchanged, so each translation keeps its own notice. The demo and verbum name themselves in the `User-Agent`.

| Requirement | How | Status |
|---|---|---|
| Sessions do not talk to the Bible API. | The sandbox may reach only our own domain. verbum gets `VERBUM_API_BASE_URL=https://<site>/bible/<session key>`. | Tested (session spec). Part 2: the firewall. |
| The upstream sees at most one request per path per cache lifetime. | `/bible-cache/<path>` answers with `CDN-Cache-Control: public, max-age=2592000` (30 days). The CDN serves a kept answer without running the function. | Tested: the header. Part 2: confirm that the CDN keeps it and that the gate's request to its own deployment is served from the CDN. |
| Only the paths verbum uses. | `available_translations.json`, `<translation>/books.json`, `<translation>/<book>/<chapter>.json`. Each segment is checked against a strict pattern and the upstream path is built again from the checked values. | Tested: `demo/tests/bible.test.ts` (21 refused shapes). |
| Never follow a redirect to another host. | `redirect: "manual"`; a 3xx is a 502 that is not kept. | Tested. |
| A timeout and a size limit. | 15 seconds, 8 MB; the answer must be JSON. | Tested. |
| No visitor header or cookie goes upstream. | The upstream request has two headers: `accept` and our `user-agent`. | Tested. |
| A rate limit per session and per address, with a small burst. | 12 requests in 10 seconds and 40 in a minute for a session. The address the proxy sees is the sandbox's, and sandboxes may share one, so an address gets 5 times that (the number of sessions that can run at once). | Tested ("a held key…"). |
| Only a live session can make the site ask the Bible API. | The gate needs a live session key. The cache route needs an internal header (derived from the server secret), so only the gate can cause a cache miss. | Tested. |
| A site-wide cap on upstream requests. | 60 a minute. | Tested. |
| When a limit is hit, verbum shows its normal error. | The gate answers 429 with `Retry-After`. verbum's retry obeys it up to 10 seconds, then shows its normal notice. | Tested on both sides (`demo/tests/bible.test.ts`, `src/api/api-retry.test.ts`). The two together: Part 2. |
| The snapshot holds a synced translation. | `demo/sandbox/build-snapshot.ts` runs `verbum sync BSB` and checks one verse. | Part 2 (the script has never run). |
| verbum can point at the proxy. | `VERBUM_API_BASE_URL`, https only, documented in the README. The default is unchanged. | Tested. PR #48. |
| `verbum sync` limits and paces its requests. | 4 at once (was 8), a 250 ms pause after each request. | Tested (RED). PR #50. |
| Retries back off, stop, and obey `Retry-After`. | 3 attempts, 250–500 ms then 500–1000 ms with jitter, `Retry-After` on 429 and 503 up to 10 seconds. | Tested (RED). PR #49. |
| The prefetch stays bounded. | One request at a time, never a fan-out, and it stops when the reader moves on. | Tested (RED). PR #50. |
| A `User-Agent` that names verbum and its version. | `verbum/<version> (+<project URL>)`. | Tested. PR #48. |

### Supply chain

| Requirement | How | Status |
|---|---|---|
| Exact pins and a lockfile for the site. | `demo/package.json` has exact versions only; `demo/bun.lock` is committed; CI installs with `--frozen-lockfile`. Versions newer than two weeks were not chosen (Next.js 16.4.6, `@vercel/sandbox` 4.1.0). | Done. |
| Checksums for downloaded binaries. | The snapshot build downloads one binary: Bun 1.3.14 for Linux, checked against the SHA-256 its release publishes. verbum and the bridge are built from source at a pinned commit. No ttyd is used. | Written; Part 2 to run. |
| GitHub Actions pinned by SHA, least privilege. | `actions/checkout` and `oven-sh/setup-bun` are pinned by commit. `permissions: contents: read`. `persist-credentials: false`. No job has a secret. | Done. |
| No secret in the repository. | Every setting comes from the Vercel project's environment (`demo/server/production.ts`). | Done; GitHub secret scanning and push protection are on. |

**Repository settings, read with `gh api` on 2026-12-07 (not changed):**

| Setting | Value |
|---|---|
| Visibility | public |
| Secret scanning | enabled |
| Push protection | enabled |
| Dependabot alerts | **disabled** |
| Dependabot security updates | disabled |
| Branch protection on `main` | **none** (no protection rule, no ruleset) |
| Private vulnerability reporting | disabled |
| Default workflow token permission | read |

Recommended, for Ivan to decide: turn on Dependabot alerts, and protect `main` (require the CI check).

## Why a bridge of our own, and not ttyd

The brief suggested ttyd. The demo uses a 200-line bridge (`demo/sandbox/bridge.ts`) for these reasons:

1. **The credential.** ttyd's credentials are HTTP basic auth (a page on another origin cannot send it with a WebSocket) or a secret path in the URL. The bridge takes the credential in the first message and checks its SHA-256, so the sandbox never holds the credential and the URL is not the secret.
2. **Surface.** ttyd serves an HTML client, a token endpoint and client options. The bridge serves one WebSocket path and nothing else.
3. **Supply chain.** The bridge is built with the same pinned Bun as verbum. There is no other binary to download and verify.

The cost: it is our code, and it needs Bun's terminal support (Bun 1.3.5 or later). It has 14 tests. One fact from them: until verbum puts the terminal in raw mode (its first milliseconds), Ctrl+C is a signal and ends verbum. The session then ends; there is still no shell.

## What the page cannot do

- A website cannot read the theme of the visitor's terminal program. The page follows the system (light or dark, contrast, reduced motion, forced colors).
- The page uses the system's own surface and text colors (`Canvas`, `CanvasText`). The terminal needs concrete colors, so the page resolves those two colors and gives them to the terminal. verbum then chooses its accent set from the terminal's background, as it does in a real terminal.

## Open points for Part 2

These need Ivan's Vercel account. Nothing here was verified.

1. The terminal connection through an exposed sandbox port (WebSocket through `sandbox.domain()`), and the real domain suffix (`.vercel.run` is assumed).
2. The native OpenTUI library on the sandbox's Linux (x64, glibc).
3. The glyphs `☞ ☜ ★ ✦ ⇥` in the web terminal on real devices. On this Mac they render.
4. The start time from a snapshot.
5. The egress firewall with an allow list of one host, on Hobby; and which address a sandbox presents to the proxy (the per-address limit assumes sandboxes can share one).
6. The unprivileged user: `sandbox.asUser("demo")` without sudo.
7. Whether the functions build and run on Vercel as written (Next.js 16 route handlers, `@vercel/sandbox` 4.1.0 with the OIDC token).
8. The Upstash REST client against a real database.
9. The CDN keeps `/bible-cache/…`, and the gate's request to its own deployment is served from it.
10. **Deployment Protection.** On Hobby a preview deployment asks for a Vercel login by default. A sandbox cannot log in, so the proxy is not reachable from a sandbox on a protected preview. Ordinary reading still works (the snapshot holds BSB); other translations show verbum's normal error. To test the proxy on a preview, Ivan turns Vercel Authentication off for the project, or the test waits for production. This is Ivan's decision.
11. The real CPU use of a session, to confirm the cap of 30 sessions a day.
12. Stopped sandboxes leave nothing behind (`persistent: false`, `delete()`). And what the API answers for a sandbox that is already gone: the provider treats HTTP 404 and 410 as "stopped", so a visitor who quits is not held as active.
13. The terminal on a real phone. In headless Chrome with an emulated pixel ratio of 2 the terminal canvas was drawn at twice its size; on a real Retina display it was correct.

## What Part 1 could not verify

- Everything in the list above.
- The browser terminal's swallowed sequences have no automated browser test.
- On Linux the tests of the bridge and of the server ran (69 tests in a container, arm64, and the full site job in CI on x64). The compiled verbum also started its TUI on Linux once: x86_64, glibc 2.41, in a container under emulation, in a pseudo-terminal; the welcome screen was drawn and no error was printed. That is not the sandbox image (Amazon Linux), so open point 2 (the native OpenTUI library on the sandbox's Linux) stays open. The browser runs were on macOS.
- During one local browser run, keys arrived in the terminal that the test did not send. The browser was shared with other tools on this machine and its pages were closed several times from outside. Later runs used a private headless Chrome and showed no such keys. The cause was not found.
