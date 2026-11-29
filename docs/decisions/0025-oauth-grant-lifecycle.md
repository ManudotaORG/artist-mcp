# 0025 — How long an OAuth grant lives, and what ends it

Status: **accepted 2026-11-29, built in #294, not yet applied to production.**
From finding 3 of the 2026-11-29 adversarial review (recorded in
[scope.md](../scope.md)), and the reviewer's second pass over #294. The owner set
the constraint every choice here answers to: **no hosted user, the musician included,
may lose access because of this change.**

## What was wrong

A refresh token lived forever, and nothing could revoke one. Disconnecting
every provider left the grants in place, so a connected client got full access
back the day a provider was reconnected. The refresh path deleted the old row
and inserted the new one in two requests, so a failed insert lost the grant.
Replaying a redeemed authorization code was refused but revoked nothing.

## The decisions

1. **A sliding lifetime of 180 days, and no absolute cap.** Every refresh
   restarts it, so a grant in use never runs out. It is a column default, so
   existing grants get their 180 days from when the migration is applied, and
   code that does not know the column still sets it.
2. **Rotation in one function** (`rotate_oauth_refresh`). A failure leaves the
   old token valid.
3. **Reuse detection, with a two-minute window for the client's own retries.**
   A rotated refresh token presented again:
   - **within two minutes, while what it was exchanged for is unused:** that
     undelivered child is discarded and a fresh pair is issued in the same
     family. This is the lost-response case: the client never saw the answer,
     and it keeps its grant;
   - **within two minutes, after the child was used:** refused, nothing revoked;
   - **after two minutes:** the whole family is revoked and the reuse logged. By
     then the real client holds a newer token, so the replay is a copy.
4. **A replayed authorization code revokes the grant issued from it**, as RFC
   6749 §4.1.2 asks.
5. **Revocation by the person:** a Connected apps list with REVOKE on the
   dashboard, and the last disconnect revokes every app.
6. **A temporary fallback** for the window between deploying the web code and
   applying the migration: when the functions do not exist yet (`PGRST202`), the
   token route uses the old path. It goes once the migration is verified in
   production; tracked in its own issue.

## Accepted risk: a grant lasts as long as it is used

There is no absolute cap. Whoever holds a stolen refresh token keeps access for
as long as they keep refreshing and nobody presents an older token in the same
family. A cap, say a year from consent, would end the musician's connection on a
schedule even while they use it daily, which is what the owner ruled out.

What limits the risk instead:
- Reuse detection ends a stolen line as soon as the real client refreshes after
  the thief has. Each side presents a token the other has already spent.
- The person can revoke an app from the dashboard at any time.
- A thief inside the two-minute window can race the real client, but the next
  retry from the real client discards the thief's undelivered-looking child, and
  a replay after the window revokes the family.

Revisit if hosted ever serves people who are not individually known to the
maintainer, or if a client supports re-consent without friction.

## How it was verified

- `scripts/db-privileges.test.mjs` runs against a real Postgres. It covers:
  - a grant seeded before the migration;
  - rotation;
  - a failed write leaving the old token working;
  - the lost-response retry;
  - a retry after the client moved on;
  - a late replay revoking only its family;
  - expiry;
  - a replayed code revoking its grant;
  - disconnect.
- End to end on a local Supabase stack, before the reviewer's second pass:
  - a grant refreshed before and after the migration;
  - a late replay revoking (401 afterwards);
  - dashboard REVOKE ending the client's next refresh.
- **Not observed:** ChatGPT's real retry behaviour against the window.
