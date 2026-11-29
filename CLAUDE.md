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

**If you find yourself adding writes, sends, or synchronization, stop.** The
writes that exist are five opt-in capabilities, `undo_write`, and the task
view's tick, and none of them is a precedent.

- **`calendar-create`** creates a single Google Calendar event; **`calendar-delete`**
  removes one. An event this tool created (the `artist` prefix on its id) goes
  in one call; any other event is shown first and removed only with a
  confirmation token. With both, an event this tool created can be rescheduled
  (a create then a delete), and any event can be edited in place with
  `edit_calendar_event`, behind a confirmation bound to its etag, with its
  pre-image recorded and nobody emailed. Invitations from others and whole
  recurring series are refused on every path. Google's scope allows all of it;
  only our code keeps these limits. Read
  [0001](docs/decisions/0001-opt-in-calendar-writes.md) and
  [0013](docs/decisions/0013-editing-any-calendar-event.md) before touching it.
- **Confirmation follows what a write can destroy**
  ([0009](docs/decisions/0009-confirm-by-reversibility.md)): a write this tool
  can undo commits in one call; one that overwrites or removes the musician's
  own content and cannot be undone keeps a preview and a token. That is now only
  `edit_calendar_event` and deleting an event this tool did not create.
- **OneNote writes all commit in one call.** An append, a row added with
  `append_row` (the server carries every existing row and checks them after the
  write — OneNote reads a to-do tag back on a `<span>` and drops one sent that
  way, so a table sent back as read loses every tick), a row changed with
  `update_row`, and a replace or insert, which records its pre-image before
  writing, carries `expect` (what the caller read there, re-checked against the
  page), and is reversed by `undo_write`. In a conversation the musician's
  request is the yes; the model asks first only for a change it derived itself
  or a target the request does not pin down, which `policy:patch` says and no
  code can check. Unattended, a replace or insert is never allowed.
- **`onenote-create`** creates a page and **`onenote-create-section`** an empty
  section, under `Notes.Create`, which cannot express an edit or a delete
  (verified as a 403 on both against a page the token had just created). Here
  the provider keeps the boundary, the inverse of the calendar. See
  [0003](docs/decisions/0003-onenote-writes.md).
- **`onenote-edit`** holds `Notes.ReadWrite.CreatedByApp`, which Microsoft
  enforces against this app's own pages (a `401` on a page the musician wrote).
  An element-level replace captures a pre-image before every write — no
  capture, no write. Tables are replaced whole, since OneNote supports no update
  to a row or a cell; that widens what one change can destroy and amends
  `policy:patch`'s smallest-fragment rule
  ([0006](docs/decisions/0006-replacing-a-whole-table.md)).
- **No page is ever deleted**: a Graph page delete leaves nothing in the
  recycle bin. `undo_write` may remove only a row, line or inserted paragraph
  this tool added, while the write log holds it by `write_id` and it still reads
  exactly as written. A row the musician wrote, or one of the tool's they have
  since touched, is never removed.

Message sending and synchronization stay out; the reasoning is in the decision
records.

Sources are read-only apart from those grants, and deliberately few. OneNote
holds the working unit; Gmail and Google Calendar are **supporting evidence
only** — they corroborate or fill gaps in a page and are never themselves a
working unit, which is what keeps the one-page-one-unit rule every role and
playbook depends on. Each new source means re-deciding it: Google Tasks was
left out because a task list is a rival system of record for the work itself.

## Verify on `release`; promote only to ship

Promotion is not a test loop. `pnpm test` runs exactly what CI runs, and
`init --local` runs the same code an npm install would, so almost everything is
checkable on `release` without touching `staging` or `main`. Each promotion round
trip costs two pull requests, four workflow runs, and an npm prerelease that can
never be reused.

Promote only for what cannot be checked locally: the published tarball (after
packaging changes, or before a stable release), through `staging`. There is no
staging website — verify `apps/web` locally, then promote `release` → `main`.
Otherwise batch verified work into one promotion. Full loop in
[docs/development.md](docs/development.md).

## Layout

```
apps/web        Next.js (App Router), Tailwind, shadcn/ui
apps/mcp        MCP server + install CLI, published as @manudota/artist-mcp
supabase/       migrations for hosted custody
docs/           the brief
```

## Things that bite

- **Notes are OneNote, not OneDrive files.** Scopes are `Notes.Read`, plus
  `Notes.Create` and `Notes.ReadWrite.CreatedByApp` behind grants. The API is
  `/me/onenote/*`, and pages are addressed by id — there is no path. A page is
  created by POSTing an XHTML document, not JSON; JSON gets a 400 that names
  neither problem.
- **`offline_access` is not optional.** Without it Microsoft returns no refresh
  token and everything dies after an hour.
- **Microsoft may rotate refresh tokens.** Always store the new one.
- **There are two custody models, and conflating them is the mistake.** The
  published package holds its own tokens on the user's machine, and nothing
  server-side can read them. The hosted server holds a named user's refresh
  tokens encrypted in `connections`, which a maintainer with the service role
  and the encryption key can decrypt; hosted users are told so before they
  connect. The authority is "Hosted credential storage" in
  [docs/operations.md](docs/operations.md). Hosted users are served by
  `apps/web/src/app/api/mcp/route.ts`, which builds the same `createServer` the
  package does.
- **Write grants are a parameter, never state.** `createServer(call, grants)`
  takes them, because one stdio process serves one user while the hosted route
  serves many from one process — a grant held in a module and set per request
  would let one user's capability reach another's session, and would pass every
  test that runs one user at a time. Hosted reads each user's capabilities from
  `write_grants_for`; a feature that ships to one custody model ships to both.

  `dispatchWith` checks no grant: a grant is enforced by which tools
  `createServer` registers. Anything that calls the dispatcher from outside a
  tool — today the task view's tick and undo
  ([0023](docs/decisions/0023-ticking-from-the-task-view.md)) — must check the
  grant itself, first.
- **`/me/onenote/pages` dies on accounts with many sections.** Graph answers the
  whole request with 400 and error `20266`, with no partial result. Enumerate
  `/me/onenote/sections` and fetch `~/sections/{id}/pages` per section instead.
  Do not "simplify" it back.
- **Graph explains its 4xx in the response body.** Throw the body away and every
  failure looks identical.
- **Revoke from `public, anon, authenticated`.** Postgres grants EXECUTE to
  `PUBLIC` on a new function, and Supabase's default privileges grant it to
  `anon` and `authenticated` separately; either revoke alone leaves it callable.
  `scripts/db-privileges.test.mjs` checks it.
- **Supabase grants every table privilege to `anon` and `authenticated`** on
  this project. A policy `for all to authenticated` is a write door for the
  browser, and an RLS delete the policies refuse matches nothing and raises
  nothing, so a security-invoker function can succeed while deleting none.
  `scripts/db-privileges.test.mjs` asks a real Postgres what is in force.
- **Google needs a client secret; Microsoft does not.** Google refuses the token
  exchange for a Desktop client without one, and the client types needing none
  cannot use a loopback redirect. It is served from `/api/client-config`, openly,
  and cached with the tokens. Do not "fix" this by publishing it in the package
  or by gating the endpoint — it reaches every user either way, and PKCE is what
  makes it harmless.
- **`apps/web` is a Next.js version with breaking changes** against what you may
  remember. See `apps/web/AGENTS.md`; read `node_modules/next/dist/docs/` before
  writing code there.
- **`apps/mcp` must not import from other workspace packages** — it ships to npm
  standalone.
- **Workflow Markdown is executable policy.** Regenerate
  `agent-pack/registry.json` and verify checksums when it changes. The pack
  describes *what a tool requires*, not what a session must remember to do, so
  that it stays true whether or not an install was granted a write.
- **The operation table in `dispatch.ts` is security code.** Google publishes no
  insert-only Calendar scope, so that table and the grant check are what separate
  creating an event from deleting one. `test/operation-boundary` fails on any
  edit to it, deliberately, and `test/grants` guards `WRITE_CAPABILITIES` the
  same way. Each tool's MCP annotations are derived from the table in
  `tool-annotations.ts`; a tool missing from it is described as a destructive
  write, and `test/tool-annotations` fails on it.
- **The hosted write switch grants every capability there is.** It is derived
  from `WRITE_CAPABILITIES`, so a new capability is covered by consent already
  given — **adding one requires a migration clearing `write_grants`**, as
  `20260828120000_reset_write_grants.sql` does. Without it, users find a tool
  they never agreed to, since registration is gated on the grant and not on the
  token's scope.
- **A rule the tool applies beats a rule the description states.** A tool
  description is re-sent with every request and obeyed only when the model
  remembers it; a tool's own output arrives once, when the situation is real.
  Move a rule into what a tool returns where you can — but output is paid per
  call, so it only wins when the calls that pay for it are the calls that use
  it. Measure that separately, with
  `pnpm --filter @manudota/artist-mcp context-budget`; the tool list, not the
  briefing, is where most of a session's context goes.
- **A rule in a role is not in force.** Roles arrive in the briefing as a
  one-line summary; only project types and the policies in the `ALWAYS` array
  behind `alwaysInFull` in `server.ts` load in full. Read "Editing the pack" in
  [docs/agent-pack.md](docs/agent-pack.md) before touching the pack — that, plus
  a headline is a rule, a tool description outranks a playbook, and extracting a
  concern means deleting it where it came from in the same edit.
- **`init` writes absolute paths into the Claude Desktop entry.** Moving the
  checkout or the playbook directory leaves it launching something that no
  longer exists; re-run `init` after moving either. `status` names the missing
  path.
- **A re-run of the editable install adds, and never changes.** An unedited
  playbook in a user's directory has been accepted, so refreshing it would
  silently alter rules in force on a file they own. Deleting a copy and
  re-running is the way back to the shipped version. See `docs/agent-pack.md`.
- **A local playbook directory must never fall back silently.** An unreachable
  remote registry falls back to the bundle; a broken local directory does not,
  because quietly running different rules misreports what is in force.

  Hosted depends on that layer: `route.ts` points `ARTIST_MCP_AGENTS_DIR` at
  `vendor/artist-pack`, the custom pack vendored from a private repository at a
  recorded commit, and a directory that cannot be read takes hosted down for
  everyone. `scripts/vendored-pack.test.mjs` guards it, including that the route
  and `next.config.ts` name the same directory — a path the trace does not upload
  works locally and throws in production. Pack resolution is process-wide: that
  directory is what **every** hosted caller gets.
