import 'server-only';

import { GraphError } from '@manudota/artist-mcp/client';
import { postToken } from '@manudota/artist-mcp/oauth';
import { webClient } from '@/lib/connect';
import { isSealed, where } from '@/lib/sealed';
import { openStored, sealForStorage } from '@/lib/stored-value';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Server-side token custody, for clients that cannot run a local process. The
 * access token is cached, so refreshing is hourly rather than per request, and
 * a lease lets one request refresh while the others wait for its result, so
 * concurrent requests never spend one refresh token twice. Microsoft may rotate
 * refresh tokens; whatever comes back is stored.
 *
 * Tokens are sealed in Node, bound to the user and provider (0024 A). A
 * refresh token stored before that is opened through `legacy_open` and
 * resealed in place, which converts a Google connection, whose refresh token
 * is never reissued; an access token stored before is ignored and refreshed.
 */

type ProviderName = 'microsoft' | 'google';

/** Slightly longer than a token exchange should ever take, and self-expiring. */
const LEASE_SECONDS = 20;
const WAIT_STEP_MS = 250;
const WAIT_ATTEMPTS = 40; // 10s, comfortably past a normal exchange.

/**
 * How long a read of the stored connection may take before it is given up; the
 * lease claim counts as one, and an abandoned lease expires in `LEASE_SECONDS`.
 * Reads only: the exchange and the write that stores its result are never timed
 * out, since abandoning them could lose a rotated token.
 */
const READ_TIMEOUT_MS = 8_000;
const readSignal = () => AbortSignal.timeout(READ_TIMEOUT_MS);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Stored = { refresh_token: string; access_token: string | null };

/**
 * The token a request may spend, refreshing it only if nobody else already is.
 * Bound to one user: no argument could reach another's connection.
 */
export const hostedTokens =
  (userId: string) =>
  async (provider: ProviderName): Promise<string> => {
    const db = supabaseAdmin();

    // Where a request's time goes before any tool work starts.
    const lookupStartedAt = Date.now();
    const logLookup = (source: 'cached' | 'waited' | 'refreshed') =>
      console.warn(
        `[artist-mcp] hosted token provider=${provider} source=${source} ` +
          `elapsed=${Date.now() - lookupStartedAt}ms`,
      );

    // A refresh token is bound to the client that obtained it: hosted
    // connections come from the web flow, so they refresh as the web client
    // (the desktop client gets AADSTS70002 or "Unauthorized").
    const client = webClient(provider);
    if (client === null) {
      throw new GraphError(
        `This deployment has no web client for ${provider}, so it cannot refresh the connection.`,
        false,
      );
    }
    const config = client.config;

    const refreshAad = where.connection('refresh_token', userId, provider);
    const accessAad = where.connection('access_token', userId, provider);

    /** The row as stored, or null when there is no connection. */
    const stored = async (): Promise<Stored | null> => {
      const { data, error } = await db
        .rpc('connection_stored', { p_user_id: userId, p_provider: provider })
        .abortSignal(readSignal());
      if (error) throw new GraphError(`Could not read the stored token: ${error.message}`, false);
      const row = (Array.isArray(data) ? data[0] : data) as Stored | undefined;
      return row ?? null;
    };

    /**
     * A cached access token, if one is sealed. One stored the old way counts
     * as a miss: it would send the key on every request until it expired,
     * and the refresh it causes stores both tokens sealed.
     */
    const cached = async (): Promise<string | null> => {
      const row = await stored();
      if (row === null || row.access_token === null) return null;
      if (!isSealed(Buffer.from(row.access_token, 'base64'))) return null;
      return (await openStored(row.access_token, accessAad)).value;
    };

    /** The refresh token, resealed on the spot when it was stored the old way. */
    const refreshTokenOf = async (row: Stored): Promise<string> => {
      const opened = await openStored(row.refresh_token, refreshAad);
      if (opened.legacy) {
        // Only if it is still the value read: a refresh that rotated it in
        // between has already stored the new one sealed.
        const { error } = await db.rpc('reseal_connection', {
          p_user_id: userId,
          p_provider: provider,
          p_expected: row.refresh_token,
          p_refresh_token: sealForStorage(opened.value, refreshAad),
        });
        if (error)
          console.warn(
            `[artist-mcp] could not reseal a ${provider} refresh token: ${error.message}`,
          );
      }
      return opened.value;
    };

    const hit = await cached();
    if (hit !== null) {
      logLookup('cached');
      return hit;
    }

    // Whoever gets the lease does the exchange; everyone else waits for the
    // token it writes.
    const { data: locked, error: lockError } = await db
      .rpc('try_lock_refresh', {
        p_user_id: userId,
        p_provider: provider,
        p_seconds: LEASE_SECONDS,
      })
      .abortSignal(readSignal());
    if (lockError) throw new GraphError(`Could not claim a refresh: ${lockError.message}`, false);

    if (locked !== true) {
      // False means no row matched: someone holds the lease, or there is no
      // connection. Told apart, so a missing connection is not reported as a
      // timeout.
      const exists = await stored();
      if (exists === null) {
        throw new GraphError(`No ${config.label} connection for this account.`, true);
      }

      for (let i = 0; i < WAIT_ATTEMPTS; i += 1) {
        await sleep(WAIT_STEP_MS);
        const written = await cached();
        if (written !== null) {
          logLookup('waited');
          return written;
        }
      }
      // The holder crashed or is slow; its lease expires on its own.
      throw new GraphError(
        `Timed out waiting for a ${config.label} token refresh already in progress. Try again.`,
        false,
      );
    }

    try {
      const row = await stored();
      if (row === null) {
        throw new GraphError(`No ${config.label} connection for this account.`, true);
      }
      const refreshToken = await refreshTokenOf(row);

      // A confidential client authenticates on every exchange, so both
      // providers get the web client's secret.
      const tokens = await postToken(
        config,
        {
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          // No scope: a refresh token carries what it was granted, asking for
          // more is rejected, and hosted stores no scope to send back.
          client_id: client.clientId,
        },
        client.clientSecret,
      );

      if (tokens.access_token === undefined) {
        throw new GraphError(`${config.label} returned no access token.`, false);
      }

      // A shorter life is assumed when the provider does not say.
      const lifetime = typeof tokens.expires_in === 'number' ? tokens.expires_in : 300;

      // Written only when one came back and it actually changed. Google does
      // not always return one, and treating that as a revocation would delete a
      // connection that still works.
      const rotated =
        tokens.refresh_token !== undefined && tokens.refresh_token !== refreshToken
          ? tokens.refresh_token
          : null;

      const { error: writeError } = await db.rpc('store_refreshed_sealed', {
        p_user_id: userId,
        p_provider: provider,
        p_access_token: sealForStorage(tokens.access_token, accessAad),
        p_expires_at: new Date(Date.now() + lifetime * 1000).toISOString(),
        p_refresh_token: rotated === null ? null : sealForStorage(rotated, refreshAad),
      });

      // The exchange already happened, so a failure to store its result is
      // reported, not swallowed.
      if (writeError) {
        throw new GraphError(
          `Refreshed the ${config.label} connection but could not store it: ${writeError.message}`,
          true,
        );
      }

      logLookup('refreshed');
      return tokens.access_token;
    } catch (err) {
      // Without this a failed exchange blocks every later attempt until the
      // lease runs out.
      await db.rpc('release_refresh_lock', { p_user_id: userId, p_provider: provider });
      throw err;
    }
  };
