# artist-mcp

An npm-published MCP server that reads a user's OneNote notes, signing in to
Microsoft and Google on the user's own machine, plus a small web app for sign-in
and the install instructions.

**Scope, what shipped, and the open gaps are [docs/scope.md](docs/scope.md). Read it before
starting work.** It is the source of truth for scope and for what is actually
done — a ticked box means done *and verified*, and blocked items say why.
Update it as you go rather than at the end.

Scope is deliberately narrow. The workflow layer is defined in
`apps/mcp/agent-pack`: one OneNote page is one working unit, Markdown roles and
project types are loaded at runtime, and every result stays in chat.

**If you find yourself adding writes, sends, or synchronization, stop.** That
rule stands, with four exceptions, and none of them is a precedent.

An install granted `--allow-writes calendar-create` may create a single Google
Calendar event, and one granted `calendar-delete` may remove an event. An event
this tool created (the `artist` prefix on its id) goes in one call; **any other
event is shown first and removed only with a confirmation token**. An install
holding *both* may reschedule an event this tool created (a create then a
delete), and may **edit any event in place** with `edit_calendar_event`, always
behind a confirmation bound to the event's etag, with its pre-image recorded and
nobody emailed. Invitations from others and whole recurring series are refused.
Until [0013](docs/decisions/0013-editing-any-calendar-event.md) the prefix kept
the musician's events unreachable; now the confirmation is what protects them,
and it is still only our code — Google's scope allows all of it. Read
[0001](docs/decisions/0001-opt-in-calendar-writes.md) and 0013 before touching
that path. **Confirmation follows what a write can destroy**: every write
this tool can undo commits in one call, and a write that overwrites or removes
the musician's own content and cannot yet be undone keeps a preview and a token
— now only `edit_calendar_event` and deleting an event this tool did not create,
which wait on [0022](docs/decisions/0022-google-requires-mcp-for-agents.md).
Every OneNote write commits in one call since
[0019](docs/decisions/0019-retiring-the-previews.md) retired
`preview_onenote_edit`: an append ([0015](docs/decisions/0015-recovery-replaces-confirmation.md)),
a row added with `append_row`, because the server carries every existing row and
checks them after the write ([0017](docs/decisions/0017-appending-a-table-row.md))
— OneNote reads a to-do tag back on a `<span>` and drops one sent that way, so a
table sent back as read loses every tick — a row changed with `update_row`
([0018](docs/decisions/0018-undo-and-unattended-row-updates.md)), and a replace
or insert, which records its pre-image before writing, carries `expect` (what
the caller read there, re-checked against the page) instead of a token, and is
reversed by `undo_write`. In a conversation the musician's request is the yes;
the model asks first only for a change it derived itself or a target the request
does not pin down, which `policy:patch` says and no code can check. Unattended,
a replace or insert is still never allowed. See
[0009](docs/decisions/0009-confirm-by-reversibility.md) before adding a preview
back or taking the last one away.

An install granted `onenote-create` may create a new OneNote page. That capability alone cannot edit or delete any page, including
one it created, and that is not a rule this repository keeps — the scope is
`Notes.Create`, which cannot express an edit or a delete, verified as a 403 on
both against a page the token had just created itself. This is the inverse of
the calendar situation, where no insert-only scope exists and the boundary had
to become our code. Read
[docs/decisions/0003-onenote-writes.md](docs/decisions/0003-onenote-writes.md)
before touching that path.

An install granted `onenote-create-section` may create a new, empty section
in a notebook, under the same `Notes.Create` boundary: it cannot rename or
delete one. Hosted users who already held `onenote-create` were given it by
migration rather than asked again, which is a one-off for an invite-only
deployment and not a precedent. See
[docs/decisions/0011-creating-sections.md](docs/decisions/0011-creating-sections.md).

**Editing is a separate grant, and it shipped.** `Notes.ReadWrite` would hand
back edit and delete over every page and put the boundary in our code again —
but it was not the only door. An install granted `onenote-edit` holds
`Notes.ReadWrite.CreatedByApp`, which Microsoft enforces against *this* app's
own pages, verified as `401` on a page the musician wrote, and under it an
element-level replace is both surgical and recoverable from a pre-image captured
before every write — no capture, no write.
[docs/decisions/0004-onenote-page-maintenance.md](docs/decisions/0004-onenote-page-maintenance.md)
was built and verified end to end on 2026-08-31, and that live run is what found
its last two defects; nothing else did.
[0006](docs/decisions/0006-replacing-a-whole-table.md) extends it to tables,
which is where a filled-in page actually keeps its content: OneNote supports no
update to a row or a cell, so the unit is the whole table, written as markup and
reported as rows. That widens what one change can destroy, and it
amends `policy:patch`'s smallest-fragment rule rather than quietly breaking it —
read it before touching either. **Deleting stays out** — no page is ever
deleted, because a Graph page delete leaves nothing in the recycle bin. The one
removal that exists is narrower and recoverable: `undo_write` may take away a
row, line or inserted paragraph this tool itself added, only while the write
log holds it by `write_id` and it still reads exactly as written, and records
what it removed ([0018](docs/decisions/0018-undo-and-unattended-row-updates.md),
[0019](docs/decisions/0019-retiring-the-previews.md)). A row Ruben
wrote, or one of the tool's he has since touched, is never removed.

Message sending and synchronization remain out, and the reasoning is in the
records rather than restated here.

Sources are read-only apart from those grants, and deliberately few. OneNote
holds the working unit; Gmail and Google Calendar are **supporting evidence
only** — they corroborate or fill gaps in a page and are never themselves a
working unit. That asymmetry
is the whole reason further sources did not dissolve the one-page-one-unit rule
that every role and playbook depends on. Each new source means re-deciding it,
not repeating it: Google Tasks was considered and left out, because a task list
is a rival system of record for the work itself rather than evidence about it.

## Verify on `release`; promote only to ship

Promotion is not a test loop. `pnpm test` runs exactly what CI runs, and
`init --local` runs the same code an npm install would, so almost everything is
checkable on `release` without touching `staging` or `main`. Each promotion round
trip costs two pull requests, four workflow runs, and an npm prerelease that can
never be reused.

Promote only for what cannot be checked locally: the published tarball (after
packaging changes, or before a stable release), through `staging`. There is no
staging website any more (#194) — verify `apps/web` locally, then promote
`release` → `main`. Otherwise batch verified work into one promotion. Full loop in
[docs/development.md](docs/development.md).

## Layout

```
apps/web        Next.js (App Router), Tailwind, shadcn/ui
apps/mcp        MCP server + install CLI, published as @manudota/artist-mcp
supabase/       migrations, and dormant schema from the hosted design
docs/           the brief
```

## Things that bite

- **Notes are OneNote, not OneDrive files.** Scope is `Notes.Read`, plus
  `Notes.Create` behind a grant. The API is `/me/onenote/*`, and pages are
  addressed by id — there is no path. A page is created by POSTing an XHTML
  document, not JSON; sending JSON is answered with a 400 that names neither
  problem.
- **`offline_access` is not optional.** Without it Microsoft returns no refresh
  token and everything dies after an hour.
- **Microsoft rotates refresh tokens.** Every exchange invalidates the old one.
  Miss the write-back and the connection dies silently on the *next* call.
- **There are two custody models, and conflating them is the mistake.** The
  published package holds its own tokens on the user's machine, and nothing
  server-side can read them. The hosted server holds a named user's refresh
  tokens encrypted in `connections`, which a maintainer with the service role
  and the encryption key can decrypt; hosted users are told so before they
  connect. `connections` and `mcp_keys` were dormant while custody sat only on
  user machines and have been live again since #55. This entry used to say
  tokens live on the user's machine "and nowhere else" — true of one model,
  false of the other, and the sentence a contributor reads first. The authority
  is "Hosted credential storage" in [docs/operations.md](docs/operations.md).
- **There is no edge function any more.** `supabase/functions/graph/` served
  installs before 1.0.0, when every operation went through it; 1.0.0 moved that
  onto the user's own machine. It was removed once 0.x stopped mattering, along
  with its tests, its CI job and its `[functions.graph]` config. Hosted users
  are served by `apps/web/src/app/api/mcp/route.ts`, which builds the same
  `createServer` the published package does.

  It said "not deployed" here for a while, which was true of production and not
  of staging, and reading it literally is what sent someone deploying it. The
  entry is kept as a headstone: if you find a reference to that function, it is
  stale.
- **Write grants are a parameter, never state.** `createServer(call, grants)`
  takes them, because one stdio process serves one user while the hosted route
  serves many from one process — a grant held in a module and set per request
  would let one user's capability reach another's session, and would pass every
  test that runs one user at a time. Giving hosted users writes meant deciding
  the hosted case on its own terms, since the local justification rests on
  filesystem permissions on the user's own machine and does not transfer to a
  service holding many people's decryptable tokens. That case has been decided:
  hosted reads its per-user capabilities from `write_grants_for` and passes
  them, so a hosted user who granted them gets the same write tools a local
  install does. Parity is the intent — a feature that ships to one custody
  model ships to both. See #98.

  **The one hosted write that is not a tool is the task view's tick**
  ([0023](docs/decisions/0023-ticking-from-the-task-view.md)). Its server
  actions call `dispatchWith` directly, and `dispatchWith` checks no grant —
  a grant is enforced by which tools `createServer` registers, and an action
  is not a tool. So each tick and undo action checks `onenote-edit` itself,
  first, through `writeGrantsFor`. Anything else that reaches the dispatcher
  from outside `createServer` has to do the same.
- **`/me/onenote/pages` dies on accounts with many sections.** Graph answers the
  whole request with 400 and error `20266`, so listing goes from working to
  broken with no partial result. Enumerate `/me/onenote/sections` and fetch
  `~/sections/{id}/pages` per section instead. Do not "simplify" it back.
- **Graph explains its 4xx in the response body.** Throw the body away and every
  failure looks identical — the 20266 outage read as an auth or rate-limit
  problem until the body was surfaced.
- **Postgres grants EXECUTE to PUBLIC on new functions.** Revoking from `anon`
  and `authenticated` alone is a no-op — revoke from `PUBLIC`.
- **Supabase grants every table privilege to `anon` and `authenticated`.** A
  policy `for all to authenticated` is therefore a write door for the browser:
  it let a user mint their own `mcp_keys` row until `20261129120000`. And an
  RLS delete the policies refuse matches nothing and raises nothing, so a
  security-invoker function that deletes custody rows can succeed while
  deleting none. `scripts/db-privileges.test.mjs` asks a real Postgres; the
  text checks in `hosted-custody.test.mjs` cannot see either.
- **Google needs a client secret; Microsoft does not.** Google refuses the token
  exchange for a Desktop client without one, and the client types needing none
  cannot use a loopback redirect. It is served from `/api/client-config`, openly,
  and cached with the tokens. Do not "fix" this by publishing it in the package
  or by gating the endpoint — it reaches every user either way, and PKCE is what
  makes it harmless. Re-check with `scripts/spike-pkce.mjs` if a provider changes
  its rules.
- **`apps/web` is a Next.js version with breaking changes** against what you may
  remember. See `apps/web/AGENTS.md`; read `node_modules/next/dist/docs/` before
  writing code there.
- **`apps/mcp` must not import from other workspace packages** — it ships to npm
  standalone.
- **Workflow Markdown is executable policy.** Regenerate
  `agent-pack/registry.json` and verify checksums when it changes. The pack
  describes *what a tool requires*, not what a session must remember to do, so
  that it stays true whether or not an install was granted a write.
- **The operation table in `dispatch.ts` is security code.** Since Google
  publishes no insert-only Calendar scope, the scopes no longer separate
  creating an event from deleting one — that table and the grant check do.
  `test/operation-boundary` fails on any edit to it, deliberately. The OneNote
  rows are the exception that proves the rule: `Notes.Create` separates create
  from edit at the provider, so those rows record a boundary rather than
  keeping one. `WRITE_CAPABILITIES` has the same kind of guard in
  `test/grants` — it did not until #117, so a capability could be added with
  the suite staying green.
  Each tool's MCP annotations (`readOnlyHint`, `destructiveHint`) are derived
  from the same table in `tool-annotations.ts`, so a client's approval step
  sees a read as a read; a tool missing from it is described as a destructive
  write, and `test/tool-annotations` fails on it.
- **The hosted write switch grants every capability there is.** One question,
  derived from `WRITE_CAPABILITIES` rather than listed, so it cannot come to
  mean less than its label. The edge is that a new capability is covered by
  consent already given — so **adding one requires a migration clearing
  `write_grants`**, the way `20260828120000_reset_write_grants.sql` does.
  Without it, users find a tool they never agreed to in their list, since
  registration is gated on the grant and not on the token's scope.
- **A rule the tool applies beats a rule the description states.** A tool
  description is re-sent with every request and obeyed only when the model
  remembers it; a tool's own output is sent once, when the situation is real,
  and holds whether or not anyone remembered. Where a rule can be moved into
  what a tool returns, that is cheaper and stronger at the same time, which is
  rare enough to look for deliberately.

  Three so far. The house markup for a OneNote table left `policy:patch` for
  `preview_onenote_edit`'s output, where it arrived one call before the markup
  was composed; since 0019 removed that tool it rides with the one refusal about
  a table written wrong, and the border attribute is simply added. `read_note`
  returns the element ids an edit needs, which deleted a whole discovery call —
  it and the preview fetched the same page and differed only in
  `includeIDs=true`. And `list_events` used to tell the reader
  to call `list_calendars` before reporting an absence; the empty result now
  names the calendars it did not search, so the rule cannot be skipped.

  **The qualifier, which cost a regression to learn: output is paid per call,
  so this only wins when the calls that pay for it are the calls that use it.**
  Check that second, and separately from whether the move worked. The table
  markup passes — it is sent only when a table is being written wrong. The calendar absence passes — it fires only on an empty result. The
  element index failed it: a survey of ten pages paid about 977 tokens a read
  for ids that only an edit spends, which was worse than the round trip it had
  removed. It is capped now, tables exempt. A saving measured only on the path
  that benefits is not measured.

  Measure before assuming where the cost is:
  `pnpm --filter @manudota/artist-mcp context-budget`. The tool list is roughly
  seventeen times the briefing over a twenty-turn session at full grants, and
  more than a quarter of it is write tooling — which is not where anyone looked
  first, including twice in
  [docs/decisions/0007](docs/decisions/0007-the-token-carries-the-payload.md).
- **A rule in a role is not in force.** Roles arrive in the briefing as a
  one-line summary; only project types and the policies in the `ALWAYS` array
  behind `alwaysInFull` in `server.ts` — not a field in the pack — load in full.
  Three bugs came from rules sitting where no session could see them.
  Read "Editing the pack" in
  [docs/agent-pack.md](docs/agent-pack.md) before touching the
  pack — that one, plus a headline is a rule, a tool description outranks a
  playbook, and extracting a concern means deleting it where it came from in the
  same edit.
- **`init` writes absolute paths into the Claude Desktop entry.** Moving the
  checkout or the playbook directory leaves it launching something that no longer
  exists. Re-run `init` after moving either. `status` now checks what `init`
  wrote and names the missing path, so this surfaces in the terminal rather than
  as a workflow tool failing later on a directory the user has forgotten.
- **A re-run of the editable install adds, and never changes.** An unedited
  playbook in a user's directory has been accepted, not left awaiting updates, so
  refreshing it would silently alter rules in force on a file they own. Tracking
  seed hashes to make that possible was considered and rejected — see
  `docs/agent-pack.md`. Deleting a copy and re-running is the explicit
  way back to the shipped version.
- **A local playbook directory must never fall back silently.** An unreachable
  remote registry falls back to the bundle; a broken local directory does not.
  The user said which rules govern their work, and quietly running different
  ones misreports what is in force. See `docs/agent-pack.md`.

  **Hosted now depends on that layer**, so the cost of the strictness landed
  somewhere new. `route.ts` points `ARTIST_MCP_AGENTS_DIR` at
  `vendor/artist-pack` — the custom pack, vendored in from a private repository
  at a recorded commit — and a directory that cannot be read takes hosted down
  for everyone rather than substituting the bundle. `scripts/vendored-pack.test.mjs`
  is the guard; it also asserts the route and `next.config.ts` name the same
  directory, because a path the trace does not upload works locally and throws
  in production. Unlike tokens and write grants, pack resolution is
  process-wide: what is in that directory is what **every** hosted caller gets.
