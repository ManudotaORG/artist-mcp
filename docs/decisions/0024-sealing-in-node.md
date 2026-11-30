# 0024 — Encrypt in Node, and make credentials unforgeable without an app secret

Status: **proposed 2026-11-29; the open questions answered the same day** (see the
end). **Phase 1 built 2026-11-29:** credentials are an HMAC under a key derived
from `TOKEN_ENCRYPTION_KEY` (`apps/web/src/lib/credential-hash.ts`), and `mcp_keys`
is dropped. **The sha256 fallback for user credentials is gone (2026-11-29),**
ahead of the planned 2026-12-14 cutoff, because the fallback itself was the
service-role path B closes: a row forged as `sha256(token)` authenticated. Every
legacy access token and code had expired, and the owner revoked the 8 legacy
grants rather than allowlist them (one reconnect each; the musician's ChatGPT
grant was already HMAC'd and kept). Client secrets are still accepted in the
legacy form, with no cutoff: authenticating as a client yields nothing without
a code or refresh token, both HMAC'd, and the service role could make any client
public anyway. **Phase 1 of A and C built 2026-11-30:** `sealed.ts` (AES-256-GCM, the
key ring, associated data per row), byte-storing functions beside the old ones
(`20261130120000_sealed_storage.sql`), connections, task pages and the write
log's `summary`, `pre_image` and `wrote` sealed on write, legacy values opened
through `legacy_open` and resealed on read (write-log rows stay plaintext
until the sweep), the Vercel failure log reduced to ids, and the local
`writes.log` 0600. Deployed and verified live the same day. **Phase 2 built
2026-11-30:** `scripts/seal-sweep.mjs` (counts by default, `--apply` seals)
reseals what read-repair has not reached, drops old access tokens, seals the
write-log rows recorded before, and counts what is left, OAuth credentials
included; run the same day, it left nothing in the old form. **Phase 3 built,
deployed and applied 2026-11-30:** `20261130140000_drop_pgp_functions.sql` drops the seven
functions that took the key, `legacy_open`, and the read-repair beside it; a
test asserts no function in `public` has a key parameter or calls
`pgp_sym_*`. The web code no longer reads the old form, the write log reads
plain text as unopenable, and the sweep and rollback scripts are removed. The
sha256 fallback for **client secrets** stays: all ten registered clients,
the musician's ChatGPT among them, still hold one.
Prompted by findings 6 and 8 of the 2026-11-29 adversarial review (recorded in
[scope.md](../scope.md)), and by two reproductions made while sizing them that
show the review understated the problem.

## Why

Hosted custody encrypts three things with `pgp_sym_encrypt` and one key,
`TOKEN_ENCRYPTION_KEY`: a connection's refresh and access tokens, and the task
view's snapshot of the CL Aufgaben pages. The write log (`write_audit`) holds
page HTML, table rows and event content in plaintext. The review raised two
points about this:

- **6. The key travels to Postgres on every call.** Seven SQL functions take it
  as an argument (`set_connection`, `connection_refresh_token`,
  `connection_access_token`, `store_refreshed_tokens`, `store_task_pages`,
  `store_task_page`, `task_view_for`), called from nine places in
  `hosted-tokens.ts`, `task-view.ts` and the provider callback. Production was
  checked read-only on 2026-11-29: `log_parameter_max_length_on_error = 0` and
  `log_statement = ddl`, so the key is not logged today. But
  `log_parameter_max_length = -1`, so turning on slow-query or statement logging
  for any reason would write the key into the logs in full. On a stack with
  `log_parameter_max_length_on_error = -1`, a failed decrypt was shown to log it
  verbatim.
- **8. Equally sensitive data is protected differently.** The task snapshot is
  encrypted; the write log, holding the same pages and more, is not. The review's
  framing was that a leaked service-role key alone reads `write_audit` but not
  the tokens.

**That framing is wrong, and the truth is worse.** Two things were reproduced on
a local Supabase stack:

1. **A service-role key alone reaches every hosted user's data through the app.**
   With nothing but that key, a row was inserted into `mcp_keys` over PostgREST
   for another user, with the hash of a key the attacker chose (201). `/api/mcp`
   then accepted that key as the victim (`initialize` 200), and from there the
   app decrypts the victim's tokens with the key *it* holds. The same works with
   an `oauth_tokens` row. A credential is a `sha256` of a random string, so
   anyone who can write the table can mint one.
2. **Ciphertext is not bound to its row.** Copying user B's `refresh_token`
   ciphertext into user A's row made `connection_refresh_token(A)` return B's
   token. `pgp_sym_encrypt` has no associated data, so nothing ties a ciphertext
   to the user it belongs to.

So encryption at rest today defends exactly one case: someone holding the
database's contents (a dump, a backup, a read replica, provider-side access)
and **neither** secret. It does nothing against a leaked service-role key,
which is the more likely leak, since it is the key every server-side request
uses. Encrypting `write_audit` alone would only add to that one case.

## What this proposes

Three changes that together make a leaked service-role key yield ciphertext
and metadata, and nothing that decrypts or authenticates:

**A. Seal and open in Node; the database only stores bytes.** AES-256-GCM in a
small module, `apps/web/src/lib/sealed.ts`. No SQL function takes a key any more.

- Format: a 4-byte magic `AMC1`, a key id, a 12-byte random IV, the ciphertext
  and a 16-byte tag. The magic tells a sealed value from a legacy PGP message,
  which starts `0xC3` or `0x8C`, so both can be read during the change.
- Associated data binds each value to where it belongs, for example
  `connections.refresh_token:<user_id>:<provider>` and
  `task_view_pages.tasks:<user_id>:<page_id>`. A value copied into another row
  fails to open, which closes reproduction 2.
- A key ring: `TOKEN_ENCRYPTION_KEYS="k2:<base64>,k1:<base64>"`, first is
  current. Rotation means adding a key in front, re-sealing with the sweep
  (below), then removing the old one. Today there is no key id and no rotation
  path at all.

**B. Credentials are an HMAC under an app secret, not a bare `sha256`.**
`mcp_keys.key_hash`, `oauth_tokens.token_hash` and `refresh_hash`,
`oauth_codes.code_hash`, `oauth_refresh_rotated` and client secrets are stored
as `HMAC-SHA256(credential_pepper, value)`. Someone who can write the tables
but does not hold the pepper cannot make a row the app will accept, which
closes reproduction 1. The pepper is derived from the master key with HKDF
under a fixed label rather than added as a sixth secret (an open question
below).

**C. The write log is sealed like everything else.** `summary`, `pre_image` and
`wrote` are sealed with associated data `write_audit:<user_id>:<write_id>`.
`write_id`, `operation`, `target`, `status` and the timestamps stay plaintext,
because `writes_for`, the forget functions and undo filter on them and they
name ids, not content. Two smaller fixes go with it:
- `hostedAudit` stops logging the whole entry to Vercel when a record fails, and
  logs the write id and the operation only.
- Locally, `writes.log` is created 0600 in a 0700 directory, like
  `tokens.json`. Today it is 0644 and protected only because `tokens.ts` made
  the directory first. It stays unencrypted on the user's own machine, the same
  threat model as the token file beside it.

**What this does not change:** anyone holding the whole Vercel environment
(service-role key and master key together) still reads everything. That is the
hosted custody model the consent screen describes, and it is accepted rather
than fixed here. Supabase Vault and pgsodium were considered and rejected: both
keep the key or its handle inside the database, and the service role can read
through them, which is the case this exists to close. A cloud KMS with envelope
encryption would narrow the Vercel case too, and can come later on the same
format, since the key id can name a KMS key.

## No one loses access

The musician and the other two hosted users stay connected throughout. Every step
reads both the old form and the new one:

| Phase | What ships | Why nothing breaks |
|---|---|---|
| **1. Dual read** | `sealed.ts` and the HMAC. New writes are sealed and HMAC'd. Reads open sealed values in Node, and pass a legacy value to the existing SQL function and re-seal it on the spot (read-repair). Credential lookup tries the HMAC first, then the legacy `sha256`. | Old rows still open and old credentials still authenticate. Microsoft tokens and every OAuth grant re-seal and re-hash on their next refresh, within an hour of use. |
| **2. Sweep** | A maintainer script, run once. It re-seals what read-repair has not reached: Google refresh tokens, which Google does not reissue, and write-log rows nobody has read. It reports how many legacy credentials remain. | It only rewrites a row into the form phase 1 already reads. |
| **3. Close** | A migration that drops the PGP functions and the `sha256` fallback. A test asserts no function in `public` has a key parameter and nothing calls `pgp_sym_*`. | Ships only once the sweep reports zero legacy rows and zero legacy credentials in use. |

The fallback in phase 1 was the remaining weakness: while it stood, someone
with the service role could still insert a `sha256` row. For credentials it was
closed the day phase 1 shipped, by revoking the grants that had not converted
(see Status); phase 3 still owes it for sealed values.

## Size

| Piece | Size |
|---|---|
| `sealed.ts`: seal, open, key ring, associated data, HKDF for the pepper, with unit tests | S |
| Migration, phase 1: functions that store and return bytes instead of taking a key, beside the legacy ones | M |
| `hosted-tokens.ts` (4 calls), the provider callback (1), `task-view.ts` (4): seal and open around each call | M |
| HMAC with legacy fallback in `mcp-auth.ts`, the token route, `approve()` and registration | S |
| `write-audit.ts`: seal on record, open in `writes_for`; quieter failure log; `audit.ts` file modes | S |
| Sweep script, dry-run first, reporting counts | S |
| Phase 3 migration and its assertions in `db-privileges.test.mjs` | S |
| End-to-end on local Supabase: connect, refresh, task view, a write and its undo, a credential minted with the service role refused | M |

**Overall L**, as three pull requests matching the phases: roughly two to three
days of focused work for phase 1, under a day for phases 2 and 3, plus the wait
between them. `apps/mcp` is untouched. Sealing is a hosted concern, and the
package must not import from `apps/web`.

## Not decided here

- **`mcp_keys` may simply go.** Production holds 4 rows and none has been used
  since 2026-08-24; hosted users connect through OAuth. Dropping the table and
  `resolve_mcp_key` removes one credential system and half of finding 1, and is
  smaller than migrating it.
- **The pepper: derived or separate?** Deriving it from the master key with
  HKDF adds no secret to manage. A separate secret lets a leaked master key and
  a leaked pepper be rotated independently. The recommendation is to derive it
  now and separate it if a KMS ever holds the master key.
- **Ordering against 0022.** A Google disconnect already deletes calendar rows
  from the write log. Sealing them changes nothing there, but phase 2's sweep
  should run after any 0022 migration that rewrites those rows.

## How it would be verified

- `sealed.ts` round-trips. A value opened under the wrong associated data fails,
  so a swap fails, and a tampered byte fails.
- `db-privileges.test.mjs`: after phase 3, no function takes a key, and no
  credential row inserted with a bare `sha256` resolves.
- On local Supabase, the two reproductions above are run again and both fail:
  the service-role-minted key gets 401, and the swapped ciphertext fails to open.
- A grant made before phase 1 keeps working through phases 1, 2 and 3, the same
  check #294 made for its migration.
- Production after the sweep: count rows still in legacy form; expect zero
  before phase 3.

## Open questions for the owner, answered 2026-11-29

Answered by the owner with the reviewer, who agreed with the diagnosis and
added that the swap only becomes a separate attack once minting is closed, so
the HMAC and the associated data belong to one design:

1. **The HMAC first, on its own.** It closes the worst path, a service-role key
   impersonating any user, and it is the smallest piece. Sealing in Node (A and
   C) follows.
2. **Drop `mcp_keys`.** None of its 4 rows was used after 2026-08-24.
3. **Derive the pepper** with HKDF from one master key, with a distinct label
   per purpose and the key id in the ring. Both secrets live in the same Vercel
   environment, so a separate pepper adds little and complicates rotation.

The questions as first asked:

1. Build all three phases, or start with B alone (the HMAC)? B is what closes
   the service-role path, and it is the smallest piece.
2. Drop `mcp_keys` rather than migrate it?
3. Derive the pepper, or add it as a separate secret?
