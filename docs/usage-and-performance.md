# Usage and performance: Vercel and Supabase

What artist-mcp costs and how it performs on its two hosts, measured before
anything was changed. Each finding gives what was measured, what the provider's
docs recommend, whether it applies here, the expected saving, and the risk.
Changes considered and not made are recorded with the reason, so they are not
proposed again from the same advice.

First measured 2026-11-28. The window is 2026-10-29 to 2026-11-27 (30 days)
unless a line says otherwise. Sizes and counts only; no task text or token was
read.

## Summary

**artist-mcp is close to free on both hosts, and no change here moves either
bill.** Over 30 days the Vercel project used **$0.45** of metered usage, of
which **$0.02** was billed after the Pro plan's included credit. The team's bill
for the period is $31.54, and almost all of it is the Pro seat ($19.35), an
additional seat ($0.74 billed) and other projects in the team (builds $8.72
billed, ISR writes $1.23, mostly `swarm-arena-race` and `relaunch-vienna-6pts`).
The Supabase database is **13 MB**, of which our tables are under 2 MB.

So this review changes its question from "where is the money" to "what is
cheap to do right". One change is worth making for latency and tidiness rather
than for cost (the proxy matcher). Everything else is recorded as not worth it,
with the reason.

## How it was measured

| Source | Command or page | Notes |
| --- | --- | --- |
| Vercel usage, per project | `vercel usage --scope highnets-projects --from 2026-10-29 --to 2026-11-27 --group-by project` | The CLI here (58.11) names it `vercel usage`, not `vercel billing usage`. It reports USD, not units |
| Vercel plan | `vercel api /v2/teams/highnets-projects` | `plan: pro`, `status: active` |
| Vercel per-route metrics | `vercel metrics vercel.function_invocation.* --group-by route` | **Refused**: needs Observability Plus, which is disabled on the team |
| Vercel request logs | `vercel logs -p artist-mcp --environment production --json` | Returns only the last few hours (50 lines, 17:46–20:52 UTC on 2026-11-28); used as a sample, not a count |
| Vercel deployments and builds | `vercel api /v6/deployments`, `vercel inspect --logs` | 27 production deployments in 30 days |
| Vercel project settings | `vercel api /v9/projects/artist-mcp` | |
| Supabase project | `supabase projects list` | eu-west-2, Postgres 17.6.1, `ACTIVE_HEALTHY` |
| Supabase database | `supabase inspect db {db-stats,table-stats,index-stats,bloat,vacuum-stats,outliers,calls,traffic-profile,role-stats} --linked` | CLI 2.113 renamed several of the commands in the brief: `table-sizes` → `table-stats`, `index-usage`/`unused-indexes` → `index-stats`, `seq-scans` is a column of `table-stats`, `cache-hit` is in `db-stats`. Statistics cover 110 days since the last reset |
| Supabase advisors | `supabase db advisors --linked --type all` | |

The checkout was linked only for the inspect and advisor commands and unlinked
straight after; `supabase projects list` reports `"linked": false`.

**Not yet measured**, because both need a dashboard sign-in: Vercel usage in
units rather than dollars, and Supabase's egress and MAU from the
organization usage page. Vercel's spend management settings were not
readable through the API paths tried; the owner read them from the dashboard
(V7).

## Vercel

### V1. What the project costs

| Item (artist-mcp, 30 days) | Usage | Billed |
| --- | ---: | ---: |
| Build CPU minutes | $0.3080 | $0.0140 |
| Fluid Provisioned Memory | $0.0705 | $0.0050 |
| Fluid Active CPU | $0.0521 | $0.0042 |
| Function Invocations | $0.0107 | $0.0009 |
| Fast Origin Transfer | $0.0054 | $0.0004 |
| CDN Requests, additional CPU | $0.0007 | $0.0000 |
| Fast Data Transfer, CDN requests | $0.0000 | $0.0000 |
| **Total** | **$0.4475** | **$0.0245** |

At Pro's $0.60 per million, $0.0107 of invocations is about **18,000 function
invocations in 30 days**, proxy runs included. Provisioned Memory costs more
than Active CPU, which is what the brief predicted from `/api/mcp` and
`/aufgaben` waiting on Microsoft Graph — but the two together are $0.12 a month.

- **Docs**: optimise Active CPU first on Fluid compute; Provisioned Memory
  is billed for the whole time an instance is up.
- **Applies?** In principle. In practice there is nothing to win: halving both
  would save about $0.06 a month of usage and nothing billed.
- **Not done**: `maxDuration` and memory size stay as they are. Lowering
  `maxDuration` below 60 would bring back the timeouts `map_notes` and the task
  refresh were tuned against (see scope.md), for no saving.

### V2. Hot routes

The per-route breakdown the brief asked for (Active CPU per invocation from
Observability → Functions) **needs Observability Plus**, which the team has
turned off. The only per-route evidence is the log sample: of 50 log lines over
three hours, 41 were `/api/mcp` (29 proxy runs, 12 function runs), and the rest
were `/`, `/aufgaben`, `/sign-in` and one `/api/oauth/token`. No `/.well-known`
request appears.

- **Not done**: turning Observability Plus back on costs more a month than this
  project's whole usage. Re-enable it only for a performance problem, not for
  cost.

### V3. The proxy runs on routes that have no cookie session

`apps/web/src/proxy.ts` matches everything except `_next/static`,
`_next/image` and `favicon.ico`. In the log sample, 29 of 36 proxy runs (81%)
were for `/api/mcp`.

What the proxy costs on those routes, checked in the installed
`@supabase/auth-js` 2.112.3 (`GoTrueClient._getUser`): with no session cookie
and no custom `Authorization` header, `getUser()` returns
`AuthSessionMissingError` **without a network call**. ChatGPT sends no Supabase
cookie, and the proxy does not forward the bearer header to the client. So the
brief's "and a Supabase Auth call" does not happen on `/api/mcp`; what is spent
is one proxy invocation with its CPU and memory, and the time it adds before
the route starts.

Which routes read the cookie session (`@/lib/supabase/server`): `/`,
`/aufgaben` (page and actions), `/oauth/authorize` (page and actions), the
server actions in `src/app/actions.ts`, `/api/auth/[provider]` and its
callback, and `/auth/confirm`. None of `/api/mcp`, `/api/oauth/register`,
`/api/oauth/token`, `/api/well-known/*`, `/api/client-config` or the
`/.well-known/*` rewrites does. `/oauth/authorize` is a page, not under
`/api/oauth`, so excluding `/api/oauth` does not touch it.

- **Docs**: scope the matcher to the paths that need it; every match is an
  invocation.
- **Applies?** Yes.
- **Expected saving**: about 80% of proxy runs. In money, a few thousand
  invocations a month, well under a cent. The real gain is one less hop before
  each MCP call, which has not been measured (V2).
- **Risk**: low and checkable — a page that needs a refreshed session falling
  outside the matcher. The excluded paths are all bearer- or anonymous-only.
- **Status**: proposed as its own pull request into `release`.

### V4. Cache headers on the OAuth discovery documents

Both documents are built from `getSiteUrl()` and constants, so they are static
for a deployment. A `Cache-Control: public, s-maxage=…` would let the CDN
answer them.

- **Applies?** Technically. But no discovery request appears in the log sample,
  and clients fetch them when a connector is set up or a token is refused, not
  per call.
- **Not done**: the saving rounds to zero, and a cached document outlives a
  change to the issuer URL. Revisit if V3's sample or a dashboard shows them in
  volume.

### V5. Builds

- 27 production deployments in 30 days, each 15–37 s. Build CPU for the
  project: $0.31 usage, $0.014 billed. Standard elastic machine (4 cores, 8 GB).
- Build cache: **226.8 MB** on the latest deployment, against the 5 GB limit.
  Creating it took 18 s and uploading 3.6 s, after the deployment was already
  live. That deployment skipped the cache because Node moved from 24.x to
  26.x, as expected.
- **Automatic skipping of unaffected projects is off**
  (`enableAffectedProjectsDeployments` is unset). Every one of the 27 deploys
  changed something the site serves: 23 touched `apps/web`, `apps/mcp` or the
  lockfile, three were `vendor/artist-pack` syncs, and one was a release-please
  version bump of `apps/mcp/src/server.ts`. **None was docs-only**, because
  docs land on `release` and reach `main` batched.
- **Not done, deliberately**: turning skipping on. The pack syncs are the
  reason. `vendor/artist-pack` sits outside `apps/web` and is not a workspace
  package, so Vercel's dependency graph would not see it, and a pack-only
  promotion — the only way an edit there reaches hosted (scope.md) — would be
  skipped, leaving every hosted caller on the old rules with a green deploy.
  It would have saved nothing in the last 30 days.
- Seen and left: the build warns that some project variables are missing from
  `turbo.json`. The site works, the `NEXT_PUBLIC_*` values are inferred by
  Turbo's framework detection, and server variables are read at runtime. Not a
  cost item; noted in case strict env mode ever bites.

### V6. Caching advice that does not apply

Every page and route is dynamic, and there is no `next/image`, ISR, `use cache`
or Data Cache. The project shows no ISR, image or blob usage. Vercel's caching
and image guidance has nothing to act on here.

### V7. Spend alerts

The plan is Pro. Spend management is per team, so its level is set against
the whole team, not against artist-mcp's few cents. Read from the dashboard by
the owner on 2026-11-28, since the API paths tried returned 404:

- **Budget: $200** at first, with alerts at **$100, $150 and $200**. The
  owner lowered it to **$100** the same day. The thresholds under the new
  amount are whatever the dashboard set; they were not re-read.
- **Pause at the limit: off**, by the owner's decision. Reaching the budget
  sends alerts and stops nothing.
- The team's bill for the 30 days measured here is $31.54, so $100 is about
  three times a normal month, and artist-mcp's share of that month is $0.02.

- **Docs**: set a spend amount with alert thresholds, and decide whether
  production should pause at the limit.
- **Applies?** Yes, and it is already in place.
- **Changed by the owner**: $200 to $100, which still clears a $30 month by
  a wide margin. No pause, because a pause would take hosted down for every
  caller in the team's projects at once.

## Supabase

### S1. Size and growth

| | |
| --- | --- |
| Database size | 13 MB |
| Our tables | 1.9 MB in total, largest `write_audit` 656 kB (363 rows) and `task_view_pages` 448 kB (29 rows) |
| Total index size | 336 kB |
| WAL | 80 MB |
| Cache hit rate | 1.00 for tables and indexes |
| Connections in use | 5 of 60 per role at the time (4 `supabase_admin`, 1 `postgres`) |

`write_audit` is **about 0.65% of the 100 MB** at which 0019's decision 4 clears
old pre-images. At this rate (363 rows since 2026-11-23) that is years away;
nothing to do now.

### S2. Sequential scans and indexes

Every table has fewer than 400 rows, and Postgres correctly prefers a
sequential scan over an index on a table that fits in a page or two.
`oauth_tokens` (9 rows, 17,788 seq scans) and `connections` (6 rows, 9,634)
are the busiest, which is the per-request token check and the refresh-token
write-back. Total execution time of our three busiest RPCs is about 63 s over
110 days, roughly 0.6 ms a call.

`index-stats` marks four indexes unused: `write_audit_pkey`,
`write_audit_user_at`, `oauth_codes_expires_at_idx`, `connections_pkey`.

- **Not done**: no index added, none dropped. A new index cannot beat a seq
  scan on nine rows, and EXPLAIN ANALYZE on a table that small would show the
  planner ignoring it. The unused ones are unused because the tables are tiny;
  `write_audit_user_at` is what `writes_for` will need as the log grows, and the
  primary keys are constraints, not tuning.
- `pgrst.db_plan_enabled` stays off; nothing here needed a plan from the Data
  API.

### S3. Per-request writes

`traffic-profile` shows `oauth_tokens` at 18,677 tuple writes for 9 rows, which
is `last_used_at` set on every MCP request inside the token check. That write
is deliberate (`20260824150000_oauth_server.sql`: it is what says a token is
safe to revoke), and `connections`' 1,829 writes are refresh-token rotation,
which must be written back. Dead tuples stay below the autovacuum threshold.

- **Not done**: throttling `last_used_at` to once a minute would cut WAL a
  little and change what the column promises. Not worth it at this size.

### S4. Advisors

| Level | Finding | Decision |
| --- | --- | --- |
| WARN security | `forget_my_google_writes`, `forget_my_onenote_writes`, `forget_my_task_view` are SECURITY DEFINER and executable by `authenticated` | **Intended** (0019, 0020): the user's own disconnect calls them. Left |
| WARN security | Leaked password protection is off | Sign-in is by magic link, not password, so there is no password to check. Left |
| WARN performance | `auth_rls_initplan` on the policies `own connections` and `mcp_keys.own keys` | Applies in form: `auth.uid()` should be `(select auth.uid())` so it is evaluated once. In effect nothing: the app reaches these tables through SECURITY DEFINER RPCs with the service role, which bypasses RLS, and the tables hold 6 and 4 rows. A candidate for the next migration that touches those tables, not a migration of its own |

### S5. Supabase advice that does not apply

- **Connection pooling** (Supavisor settings, pool size): the app opens no
  direct Postgres connections, only supabase-js over HTTP.
- **Storage** scaling and image transformation: Storage is not used.
- **Compute upgrade for performance**: a 13 MB database with a 100% cache
  hit rate is not compute-bound. See S6 for the free one.

### S6. Plan, spend cap and compute

Read from the dashboard by the owner on 2026-11-28: the organization is on
**Pro**, with the **spend cap on**. The dashboard offers this project a **free
upgrade to Micro**, "double the memory at no extra cost", which means it runs
on Nano today.

- **Docs** (compute-and-disk): Pro includes $10 a month of compute credits,
  which covers one Micro instance in full. Micro has 1 GB of memory against
  Nano's 0.5 GB. Changing compute size restarts the database, which takes a
  few minutes.
- **Applies?** Yes. Nothing here is short of memory today, but Postgres,
  PostgREST and Auth share that 0.5 GB, and the upgrade costs nothing.
- **Expected saving**: none in money, and it adds none. The gain is headroom.
- **Risk**: a few minutes in which hosted MCP calls, sign-in and the task
  view fail. A quiet hour avoids most of it. The change is made in the
  dashboard and can be reversed the same way.
- **Done** by the owner on 2026-11-28, in the dashboard. Checked straight
  after: Postgres restarted at 21:17:57 UTC, `shared_buffers` is 256 MB and
  `effective_cache_size` 768 MB (a 1 GB instance's defaults),
  `max_connections` 60, the project `ACTIVE_HEALTHY`, and database size and
  hit rates unchanged. Hosted reached the database again: a token request for
  an unknown client was refused `invalid_client` (a lookup, not a 500) in
  0.5 s, and `/sign-in` and the discovery document answered 200.
- **Spend cap**: left on. It stops overage on usage items such as egress and
  disk, and compute is billed separately from it, so it neither blocks nor
  charges for the Micro upgrade.

## Changes

| Change | Status |
| --- | --- |
| Narrow the proxy matcher (V3) | Shipped in #288, promoted in #290 and deployed 2026-11-28 21:22 UTC. Verified on hosted: in the logs, `/api/mcp` and `/.well-known` no longer run the proxy while `/` and `/sign-in` still do, and the owner signed in and refreshed `/aufgaben`. `/oauth/authorize` was checked with a throwaway client registered for the purpose (`artist-mcp proxy check`, loopback redirect): signed in, the consent screen ran the proxy and showed the session, and Allow issued one authorization code, which was never exchanged, so no token exists for that client. ChatGPT's own reconnect was not tried. `scripts/proxy-matcher.test.mjs` guards the matcher |
| Vercel spend alerts (V7) | Budget lowered by the owner from $200 to $100 on 2026-11-28, with no pause at the limit |
| Supabase spend (S6) | Already in place: Pro plan with the spend cap on. Not changed |
| Supabase compute to Micro (S6) | Done by the owner on 2026-11-28, and checked (S6) |
| Everything else above | Not made, reasons recorded in place |

Before-and-after usage for the proxy change cannot be compared per route
without Observability Plus. The comparison available is the team usage report
for the artist-mcp project, `Function Invocations` and `Fluid Active CPU`, over
two equal windows either side of the deploy, plus the log sample's share of
`serverless-middleware` lines for `/api/mcp`, which should fall to zero.
