# The verbum demo site

A real verbum in the browser. The visitor starts a session; a route handler creates one Vercel Sandbox for that visitor; the page shows a terminal with the real verbum binary. A session lasts 10 minutes at most.

- Security: [`docs/demo-security.md`](../docs/demo-security.md) (the threat model and the status of every requirement).
- Look: [`DESIGN.md`](DESIGN.md).

**Status: Part 1.** The site builds and runs locally. Nothing exists on Vercel yet.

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
| `DEMO_SECRET` | the server secret: the key of the address hash and of the proxy's internal header. 32 characters or more. | Ivan, once |
| `DEMO_SNAPSHOT_ID` | the sandbox snapshot with verbum | printed by `sandbox/build-snapshot.ts` |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | the limit store | the Upstash Redis integration |
| `VERCEL_OIDC_TOKEN` and the `VERCEL_*` variables | the credential for Vercel Sandbox, the deployment's host | Vercel |

When a setting is missing, the route handlers answer 503. The demo is closed, never half open.

## Part 2: what Ivan runs

These steps create resources on Ivan's personal Vercel account (Hobby). **Do not run them before Ivan says so.**

```sh
# 1. Install the CLI and sign in (opens the browser).
npm install --global vercel
vercel login

# 2. Link the folder demo/ as its own project. Answer: personal account, a new project, name verbum-demo.
cd demo
vercel link

# 3. In the Vercel dashboard, for the project verbum-demo:
#    - Settings > General > Root Directory: demo
#      (the build command comes from demo/vercel.json: the two-pass build with the policy check)
#    - Storage > Create > Upstash for Redis (free plan), connect it to the project (all environments).
#    - Sandbox must be available for the account.

# 4. The server secret (the value is not printed).
openssl rand -base64 48 | vercel env add DEMO_SECRET preview
openssl rand -base64 48 | vercel env add DEMO_SECRET production

# 5. Pull the environment for the snapshot build (it holds the OIDC token; the file is git-ignored).
vercel env pull .env.local
```

Then tell the agent that the account is ready. The agent verifies the open points on a real sandbox, builds the snapshot (`bun run sandbox/build-snapshot.ts`), sets `DEMO_SNAPSHOT_ID`, and deploys a **preview** only (`vercel deploy`). Production comes after Ivan's word.

One decision for Ivan, explained in the threat model (open point 10): a preview on Hobby asks for a Vercel login, and a sandbox cannot log in. With the protection on, a preview session can read the seeded translation only.
