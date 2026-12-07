# The verbum demo site

A real verbum in the browser. The visitor starts a session; a route handler creates one Vercel Sandbox for that visitor; the page shows a terminal with the real verbum binary. A session lasts 10 minutes at most.

- Security: [`docs/demo-security.md`](../docs/demo-security.md) (the threat model and the status of every requirement).
- Look: [`DESIGN.md`](DESIGN.md).

**Status:** the site builds and runs locally. Nothing is deployed yet.

## The folders

| Folder | What |
|---|---|
| `app/` | the Next.js app: one static page, four route handlers |
| `components/` | the screen, the frames, the terminal, the one shadcn component |
| `lib/` | the design tokens, the terminal policy |
| `server/` | the session function, the limits, the store, the Bible API proxy, the headers, the sandbox providers |
| `sandbox/` | the terminal bridge that runs in the sandbox, and the snapshot build script |
| `scripts/` | the build (static pages and the policy hashes), the theme writer |
| `tests/` | limits, address, session, proxy, bridge, headers, design |

## Commands

```sh
bun install --frozen-lockfile
bun run typecheck
bun test            # 110 tests; no network, no Vercel
bun run build       # two build passes; fails if a page's inline script is not in the policy
bun run theme       # after a change to lib/tokens.ts
```

## Run it locally

The sandbox is behind an interface. A local run uses a bridge process on this machine and a store in memory. It listens on 127.0.0.1 only. It is not isolation.

```sh
# 1. A verbum binary (from the repository root)
bun build --compile src/index.ts --outfile /tmp/verbum-demo-bin

# 2. The site (from demo/)
DEMO_VERBUM_BIN=/tmp/verbum-demo-bin bun run local
# open http://localhost:3000
```

`DEMO_LOCAL=1` (set by `bun run local`) selects the local wiring. It is refused when `VERCEL` is set.

## Settings on Vercel

Every setting is an environment variable of the Vercel project. The repository holds no secret.

| Variable | What | Who sets it |
|---|---|---|
| `DEMO_SECRET` | the server secret: the key of the address hash and of the proxy's internal header. 32 characters or more. | you, once (step 4 below) |
| `DEMO_SNAPSHOT_ID` | the sandbox snapshot with verbum | printed by `sandbox/build-snapshot.ts` |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | the limit store | the Upstash Redis integration |
| `VERCEL_OIDC_TOKEN` and the `VERCEL_*` variables | the credential for Vercel Sandbox, the deployment's host | Vercel |

When a setting is missing, the route handlers answer 503. The demo is closed, never half open.


## Deploy your own copy

These steps create resources on your Vercel account: a project, a Redis store and sandboxes. The account must have Vercel Sandbox. Read your plan's quota first: the site caps (5 sessions at once, 30 a day) are in `server/config.ts`; lower them if your quota is smaller.

```sh
# 1. Sign in to Vercel (opens the browser).
bunx vercel login

# 2. Link the folder demo/ as a new project.
cd demo
bunx vercel link

# 3. In the Vercel dashboard, for the new project:
#    - Settings > General > Root Directory: demo
#      (the build command comes from demo/vercel.json: the two-pass build with the policy check)
#    - Storage > Create > Upstash for Redis, connected to the project (all environments).

# 4. The server secret (the value is not printed).
openssl rand -base64 48 | bunx vercel env add DEMO_SECRET preview
openssl rand -base64 48 | bunx vercel env add DEMO_SECRET production

# 5. Pull the environment for the snapshot build (it holds the OIDC token; the file is git-ignored).
bunx vercel env pull .env.local

# 6. Build the sandbox snapshot. It prints DEMO_SNAPSHOT_ID=<id>; add that value to the project.
bun run sandbox/build-snapshot.ts
bunx vercel env add DEMO_SNAPSHOT_ID preview
bunx vercel env add DEMO_SNAPSHOT_ID production

# 7. Deploy a preview, try it, then deploy to production.
bunx vercel deploy
bunx vercel deploy --prod
```

A preview with Vercel Authentication on asks for a login, and a sandbox cannot log in. On such a preview the Bible API proxy is not reachable from the sandbox, so a session can read only the translation in the snapshot. To try the proxy on a preview, turn the protection off for the project, or try it on production.
