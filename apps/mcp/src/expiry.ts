/**
 * What a connection's age means, and what to say about it. Pure and shared, so
 * oauth.ts and connect.ts cannot describe one connection differently. The limit
 * arrives with the connection (see `statedExpiry`); nothing here knows Google's
 * seven days.
 */

import type { ProviderName, StoredTokens } from './tokens.js';

/** Where a provider's own page for withdrawing an app's access lives. */
const CONNECTED_APPS: Record<ProviderName, string> = {
  google: 'https://myaccount.google.com/connections',
  microsoft: 'https://account.live.com/consent/Manage',
};

/** The one command that fixes any of this, per provider. */
export const reconnectCommand = (provider: ProviderName): string =>
  `artist-mcp connect ${provider}`;

export type ExpiryState =
  /** The provider stated no limit, so there is nothing to say. */
  | { kind: 'unlimited' }
  /** Stated a limit, still inside it. */
  | { kind: 'valid'; daysLeft: number; expiresAt: string }
  /** Stated a limit, and it has passed. */
  | { kind: 'lapsed'; daysAgo: number; expiresAt: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Time remaining rounds up (eleven hours left is "1 day", never "0 days"); time
 * elapsed rounds down.
 */
const daysLeftFrom = (from: number, to: number): number => Math.max(1, Math.ceil((to - from) / DAY_MS));
const daysSince = (from: number, to: number): number => Math.floor((to - from) / DAY_MS);

export const expiryState = (tokens: StoredTokens, now: Date = new Date()): ExpiryState => {
  const { expiresAt } = tokens;
  if (expiresAt === undefined) return { kind: 'unlimited' };

  const at = Date.parse(expiresAt);
  // An unparseable date is treated as no limit: a connection wrongly declared
  // dead is worse than a missing warning.
  if (Number.isNaN(at)) return { kind: 'unlimited' };

  const ms = now.getTime();
  return ms >= at
    ? { kind: 'lapsed', daysAgo: daysSince(at, ms), expiresAt }
    : { kind: 'valid', daysLeft: daysLeftFrom(ms, at), expiresAt };
};

/**
 * The line `status` prints, or nothing while the limit is comfortably far off.
 */
export const expiryNotice = (
  provider: ProviderName,
  tokens: StoredTokens,
  now: Date = new Date(),
): string | undefined => {
  const state = expiryState(tokens, now);

  if (state.kind === 'lapsed') {
    // Under a day is "today" rather than "0 days ago", which reads as a bug.
    const when = state.daysAgo === 0 ? 'today' : `${state.daysAgo} day${state.daysAgo === 1 ? '' : 's'} ago`;
    return `LAPSED ${when}. Reconnect: ${reconnectCommand(provider)}`;
  }

  if (state.kind === 'valid' && state.daysLeft <= 2) {
    return (
      `expires in ${state.daysLeft} day${state.daysLeft === 1 ? '' : 's'}. ` +
      `Reconnect any time: ${reconnectCommand(provider)}`
    );
  }

  return undefined;
};

/** What to say at the end of a successful connect. */
export const expiryAtConnect = (
  provider: ProviderName,
  expiresAt: string | undefined,
  now: Date = new Date(),
): string | undefined => {
  if (expiresAt === undefined) return undefined;

  const state = expiryState({ refreshToken: '', scope: '', connectedAt: '', expiresAt }, now);
  if (state.kind !== 'valid') return undefined;

  return (
    `This connection lapses in ${state.daysLeft} days, on ${state.expiresAt.slice(0, 10)}. ` +
    `That is a limit ${provider === 'google' ? 'Google' : 'the provider'} applies to this ` +
    `app, not a fault, and reconnecting takes one command: ${reconnectCommand(provider)}`
  );
};

/**
 * Why a refresh was rejected, inferred from the connection's recorded expiry.
 * Google answers `invalid_grant` the same whether a token lapsed or was
 * revoked, so this is worded as an inference.
 */
export const explainRefreshFailure = (
  provider: ProviderName,
  tokens: StoredTokens,
  now: Date = new Date(),
): string => {
  const state = expiryState(tokens, now);
  const fix = `Reconnect with: ${reconnectCommand(provider)}`;

  if (state.kind === 'lapsed') {
    return (
      `This connection reached the ${state.expiresAt.slice(0, 10)} limit this app is ` +
      `subject to, so it most likely expired on schedule rather than anything ` +
      `going wrong. ${fix}`
    );
  }

  if (state.kind === 'valid') {
    return (
      `This is earlier than the ${state.expiresAt.slice(0, 10)} limit this connection ` +
      `was given, so something withdrew it rather than it lapsing — check whether ` +
      `the app was removed at ${CONNECTED_APPS[provider]}. ${fix}`
    );
  }

  return fix;
};
