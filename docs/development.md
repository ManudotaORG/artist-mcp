# Development guide

This guide is the maintainer path from a fresh clone to a verified production
change. Read [scope.md](scope.md) for product scope and
[operations.md](operations.md) for infrastructure ownership and external
state.

## Repository layout

```text
apps/web        Next.js App Router web app
apps/mcp        npm package, installer, and stdio MCP server
supabase        database migrations, including hosted credential storage
docs            product, user, developer, and operations documentation
```

The MCP package owns everything to do with a user's accounts: it runs the
loopback PKCE sign-in, stores the refresh tokens on that machine, rotates them,
and calls Microsoft Graph, Gmail and Google Calendar directly. The web app owns
email sign-in, the install instructions, and `/api/client-config`, which serves
Google's client secret openly because Google refuses a Desktop-client exchange
without one.

Since [#55](https://github.com/ManudotaORG/artist-mcp/issues/55) this app also
serves the hosted MCP, so it *does* hold credentials that can read a hosted
user's account: the service role and the token encryption key. That is true of
hosted accounts only — the published package still keeps its tokens on the
user's own machine, and nothing here can reach those. Do not describe either
model in the other's terms; the difference is disclosed to hosted users and is
the point of both.

The system is deliberately stateless with respect to artist content. OneNote
remains the source of truth, and the optional agent workflow state stays locally
in the artist's project.

## Prerequisites

- Node.js 24 or newer — that is what `engines.node` promises users, and the
  CI job *Package tests on the oldest supported Node* runs the package's tests
  on exactly that version. `.nvmrc` pins 26, the newest LTS, which CI, the
  release workflow and the Vercel project run. `scripts/node-versions.test.mjs` fails if the floor,
  that job and `.nvmrc` drift apart (gap 8 in [scope.md](scope.md)).
- pnpm 11 through Corepack.
- For `apps/web` only: the Supabase CLI and Docker, for the local stack
  (`supabase start`). Work on `apps/mcp` needs neither.
- A Microsoft Entra app registration supporting organizational and personal
  Microsoft accounts.

```bash
corepack enable
corepack prepare pnpm@11.21.0 --activate
pnpm install
```

## Environment

Create the local web environment:

```bash
cp apps/web/.env.example apps/web/.env.local
```

Set every variable. The Supabase pair comes from `supabase status` after
`supabase start` — never production's values; see *Local web development* in
[operations.md](operations.md) for why, and for what is still unverified there.

| Variable                        | Runtime        | Purpose                             |
| ------------------------------- | -------------- | ----------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`      | Browser/server | Supabase API URL (local stack)      |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser/server | Publishable Supabase key            |
| `NEXT_PUBLIC_SITE_URL`          | Browser/server | Absolute base for magic-link redirects |
| `GOOGLE_DESKTOP_CLIENT_SECRET`  | Server only    | Served by `/api/client-config`      |
| `GOOGLE_REFRESH_TOKEN_DAYS`     | Server only    | Refresh-token lifetime, served alongside it |
| `DEPLOY_ENV`                    | Server only    | Optional; leave unset locally       |

The hosted MCP needs five more, all server-only, all documented in
`apps/web/.env.example`. Unset, `/api/mcp` refuses to serve rather than serving
something half-working — which is the right state for a checkout that is only
working on the package:

| Variable                          | Purpose                                              |
| --------------------------------- | ---------------------------------------------------- |
| `SUPABASE_SERVICE_ROLE_KEY`       | Reads a connection for a user holding no browser session; bypasses RLS by design |
| `TOKEN_ENCRYPTION_KEY`            | Encrypts stored tokens at rest; never stored in the database |
| `ARTIST_MCP_WEB_MS_CLIENT_ID`/`_SECRET`     | Web OAuth client for connecting Microsoft from the browser. Deliberately the same registration the package uses — see the note in `.env.example` |
| `ARTIST_MCP_WEB_GOOGLE_CLIENT_ID`/`_SECRET` | Web OAuth client for Google, which is a separate registration from the package's desktop one |
| `OAUTH_REDIRECT_HOSTS` (optional)  | Comma-separated hosts an OAuth client may redirect to. Unset means ChatGPT's and Claude's (`chatgpt.com`, `claude.ai`, `claude.com`); loopback is always allowed. A client whose callback is elsewhere cannot register or be approved — see `apps/web/src/lib/oauth-redirects.ts` |

Only the `NEXT_PUBLIC_` pair may carry that prefix. Never commit `.env.local`
or real values.

The provider secrets for the *package's* clients are not here: an installed copy
signs in on the user's machine, and nothing in this app can read that account.
The web OAuth clients above serve hosted users only. `GOOGLE_DESKTOP_CLIENT_SECRET`
is the exception and is not
really a secret — it is served to anyone who asks, because every install needs
it and PKCE is what makes it harmless. Without it, `/api/client-config` returns
503 and `artist-mcp connect google` cannot complete.

`GOOGLE_REFRESH_TOKEN_DAYS` is served from the same endpoint and is set to `7`
while the Google OAuth consent screen is in **Testing** publishing status:
Google expires refresh tokens issued by an app in that state after seven days,
and an installed copy cannot read a console setting. The install records the
resulting date with the connection, so `artist-mcp status` can warn before it
lapses and a failed refresh can say whether it expired on schedule or was
withdrawn — the two look identical in Google's own `invalid_grant`.

Clear it when the app is verified. It is served rather than compiled in
precisely so that is one environment change rather than a release every install
has to take. Existing connections keep the date they were given, which stays
correct: a token issued under Testing still dies on day seven. See #94.

The MCP package reads four optional overrides during development:
`ARTIST_MCP_TOKENS` to point the token store somewhere other than
`~/.artist-mcp/tokens.json`, `ARTIST_MCP_SITE` to fetch client configuration
from a site other than production — a local `pnpm dev` at
`http://localhost:3000`, say — and
`ARTIST_MCP_AGENTS_DIR` to read playbooks from a directory instead of the
bundled pack, and `ARTIST_MCP_CONFIG` to point at a Claude Desktop config other
than the real one — the suite uses it so testing `status` never touches a
developer's own install.

## Run the app

From the repository root:

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000). The root command starts all
workspace development tasks through Turborepo.

Local pages intentionally show no deployment metadata. Their installation
commands use the checked-out source instead of npm:

```bash
pnpm --filter @manudota/artist-mcp build
node apps/mcp/dist/index.js init --local
node apps/mcp/dist/index.js agents install
```

The build is not optional: `apps/mcp/dist/` is generated and untracked, so a
fresh checkout has no `dist/index.js` to run at all. The tarball still carries
one — `files` in `package.json` is an allowlist that overrides `.gitignore`, and
`prepublishOnly` rebuilds before every publish.

`init --local` writes an absolute Node entry point into Claude Desktop, so a
restart continues to run this checkout rather than silently switching to npm
`latest`.

Production documentation uses `@manudota/artist-mcp` without a tag, which
resolves to npm `latest`. The `@staging` channel still publishes and is
installed the same way with the tag added; there is no staging website to show
it any more. The page's `DEPLOY_ENV=staging` presentation is kept but deployed
nowhere — see *Staging is parked* in [operations.md](operations.md).

## Validate changes

```bash
pnpm lint
pnpm build
node --test scripts/*.test.mjs
pnpm --filter @manudota/artist-mcp test
git diff --check
```

The build comes before the scripts' tests because `scripts/task-view.test.mjs`
imports the built package: the task view's refresh uses the shared CL Aufgaben
page rule from `@manudota/artist-mcp/task-pages`, not a copy of it.

If local Turbopack fails because the sandbox cannot bind an internal port, use
the supported webpack build for verification:

```bash
pnpm --dir apps/web exec next build --webpack
```

`pnpm test` runs all of this, exactly as CI does. The package suite
(`apps/mcp/test`) and the repository scripts' tests (`scripts/*.test.mjs`) stub
the providers, so they cannot show what Graph or Google actually does: for
provider behaviour, auth or database changes, repeat the relevant live flow and
record verified results in [scope.md](scope.md).

## Database

The migrations create `connections`, `mcp_keys`, the OAuth server tables, and
the functions that encrypt and decrypt stored tokens. Privileged functions are
restricted to `service_role`.

**Revoke from `public`, `anon` and `authenticated` — all three.** Postgres
grants EXECUTE to `PUBLIC` on new functions, *and* Supabase's default privileges
on this schema grant it explicitly to `anon` and `authenticated`. Those are
different grants that look alike, and revoking either alone leaves the function
callable. An earlier note here said the second revoke was a no-op; that was
wrong and it produced a real hole (`20260824130000` fixes it).
`scripts/hosted-custody.test.mjs` asserts all three for every custody function.

**What a migration says is not what the database enforces.** Supabase's default
privileges also grant every *table* privilege to `anon` and `authenticated`, so
a policy `for all to authenticated` is a write door for the browser, and an RLS
delete the policies refuse matches nothing rather than failing.
`scripts/db-privileges.test.mjs` applies every migration to a real Postgres, on
`scripts/fixtures/supabase-stub.sql`, and asserts what the browser's roles can
actually do; the `Database privileges` CI job runs it. Locally, against any
Postgres you can create a database in:

```bash
ARTIST_MCP_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres node --test scripts/db-privileges.test.mjs
```

Without the variable it skips. Add to its allowed lists only on purpose: an
addition there is a new way into somebody's data.

New tables need RLS enabled even with no policies, because PostgREST serves
every table in `public` — one without RLS is a public endpoint.

These tables hold real encrypted credentials for hosted accounts. See the
hosted credential storage section of [operations.md](operations.md).

The Graph edge function is gone: removed along with its source, its tests and
its CI job, so `supabase/` holds only `config.toml` and `migrations/`. An
installed copy calls the providers directly and there is nothing for it to
resolve; hosted users are served by `apps/web/src/app/api/mcp/route.ts`. A
reference to that function anywhere is stale.

See [operations.md](operations.md) before deploying migrations or a new npm
package.

## Shipping a change

Verify on `release`; promote only to ship. The branch workflow, the local-build
loop, the npm channels, publishing and patch notes are all in
[releases.md](releases.md).

## Workflow Markdown

`apps/mcp/agent-pack` is executable policy, not documentation: changing it means
regenerating `registry.json`, which the build does, and a test asserts the
committed copy matches. What is in the pack, how to change it safely, and what a
day of testing taught about editing it are in [agent-pack.md](agent-pack.md).

## Coding conventions

Read the closest `AGENTS.md` before editing. This project requires arrow
functions, named component prop types, direct React imports, canonical Tailwind
utilities, and lazy construction of SDK clients that need environment values.
Next.js behavior must be checked against the versioned documentation in
`apps/web/node_modules/next/dist/docs/`.
