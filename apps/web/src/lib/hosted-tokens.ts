import 'server-only';

import { GraphError } from '@manudota/artist-mcp/client';
import { postToken } from '@manudota/artist-mcp/oauth';
import { webClient } from '@/lib/connect';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Server-side token custody, for clients that cannot run a local process. The
 * access token is cached, so refreshing is hourly rather than per request, and
 * a lease lets one request refresh while the others wait for its result, so
 * concurrent requests never spend one refresh token twice. Microsoft may rotate
 * refresh tokens; whatever comes back is stored.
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

const need = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new GraphError(`${name} is not set on this deployment.`, false);
  }
  return value;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

    const cached = async (): Promise<string | null> => {
      const { data, error } = await db
        .rpc('connection_access_token', {
          p_user_id: userId,
          p_key: need('TOKEN_ENCRYPTION_KEY'),
          p_provider: provider,
        })
        .abortSignal(readSignal());
      if (error) throw new GraphError(`Could not read the stored token: ${error.message}`, false);
      return data as string | null;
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
      const { data: exists } = await db
        .rpc('connection_refresh_token', {
          p_user_id: userId,
          p_key: need('TOKEN_ENCRYPTION_KEY'),
          p_provider: provider,
        })
        .abortSignal(readSignal());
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
      const { data: refreshToken, error: readError } = await db
        .rpc('connection_refresh_token', {
          p_user_id: userId,
          p_key: need('TOKEN_ENCRYPTION_KEY'),
          p_provider: provider,
        })
        .abortSignal(readSignal());
      if (readError) {
        throw new GraphError(`Could not read the stored token: ${readError.message}`, false);
      }
      if (refreshToken === null) {
        throw new GraphError(`No ${config.label} connection for this account.`, true);
      }

      // A confidential client authenticates on every exchange, so both
      // providers get the web client's secret.
      const tokens = await postToken(
        config,
        {
          grant_type: 'refresh_token',
          refresh_token: refreshToken as string,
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

      const { error: writeError } = await db.rpc('store_refreshed_tokens', {
        p_user_id: userId,
        p_key: need('TOKEN_ENCRYPTION_KEY'),
        p_access_token: tokens.access_token,
        p_expires_at: new Date(Date.now() + lifetime * 1000).toISOString(),
        p_refresh_token: rotated,
        p_provider: provider,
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
