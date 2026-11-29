/**
 * Keeps OneNote requests under Microsoft's per-minute limit (120 a minute and
 * 400 an hour per app per user, each request in a `$batch` counted). A request
 * that would exceed the budget waits for a slot.
 *
 * Per user, never per process: the hosted route serves many users from one
 * process. The dispatcher binds each access token to a pacing key
 * (`bindPaceKey`); a token with no key falls back to its own hash, which can
 * only under-count. Approximate on hosted, since serverless instances do not
 * share memory. The hourly limit is not paced.
 */

import { createHash } from 'node:crypto';
import { GraphError } from './client.js';

/** Headroom under Microsoft's 120: other callers on the same app count too. */
export const ONENOTE_PER_MINUTE = 100;
const WINDOW_MS = 60_000;

/**
 * Past this, saying so beats waiting: the hosted route dies at sixty seconds.
 */
export const MAX_PACE_WAIT_MS = 8_000;

export type Pacer = (token: string, count?: number) => Promise<void>;
export type BindPaceKey = (token: string, key: string) => void;

type PacerOptions = {
  limit?: number;
  windowMs?: number;
  maxWaitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

/** What a caller hears when the minute is spent and waiting would take too long. */
export const pacedMessage = (waitMs: number): string =>
  'artist-mcp is pacing OneNote requests for this account: the last minute has ' +
  `already used what OneNote allows, and the next request would have to wait about ` +
  `${Math.ceil(waitMs / 1000)} seconds. Nothing was refused by Microsoft. Try again in ` +
  'about a minute.';

/** Separate instances for tests; the default one below is what the API layer uses. */
export const createPacer = ({
  limit = ONENOTE_PER_MINUTE,
  windowMs = WINDOW_MS,
  maxWaitMs = MAX_PACE_WAIT_MS,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}: PacerOptions = {}): Pacer & { size: () => number; bind: BindPaceKey } => {
  const windows = new Map<string, number[]>();
  /** Token hash to pacing key, with when it was bound, so old ones can go. */
  const aliases = new Map<string, { key: string; at: number }>();

  const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');
  const keyFor = (token: string): string => {
    const hash = hashOf(token);
    return aliases.get(hash)?.key ?? `token:${hash}`;
  };
  const bind: BindPaceKey = (token, key) => {
    aliases.set(hashOf(token), { key: `user:${key}`, at: now() });
  };

  const pace = async (token: string, count = 1): Promise<void> => {
    // A batch larger than the whole budget could never be admitted; it is
    // admitted alone rather than waited on forever. Batches are 20 at most.
    const wanted = Math.min(Math.max(1, count), limit);
    const key = keyFor(token);

    for (;;) {
      const at = now();
      const stamps = (windows.get(key) ?? []).filter((t) => t > at - windowMs);

      if (stamps.length + wanted <= limit) {
        for (let i = 0; i < wanted; i++) stamps.push(at);
        windows.set(key, stamps);
        return;
      }

      // The oldest stamps leave the window first; wait until enough have.
      const freeAt = stamps[stamps.length + wanted - limit - 1] + windowMs;
      const wait = Math.max(1, freeAt - at);
      windows.set(key, stamps);
      if (wait > maxWaitMs) throw new GraphError(pacedMessage(wait), false);
      await sleep(wait);
    }
  };

  // Bounded memory on a long-lived hosted process.
  const prune = () => {
    const at = now();
    for (const [key, stamps] of windows) {
      if (!stamps.some((t) => t > at - windowMs)) windows.delete(key);
    }
    // An access token lives about an hour; a binding older than two is dead.
    for (const [hash, { at: boundAt }] of aliases) {
      if (boundAt < at - 2 * 60 * 60_000) aliases.delete(hash);
    }
  };

  return Object.assign(
    async (token: string, count?: number) => {
      if (windows.size > 1000 || aliases.size > 1000) prune();
      return pace(token, count);
    },
    { size: () => windows.size, bind },
  );
};

/**
 * The pacer every OneNote request goes through. `ARTIST_MCP_ONENOTE_PER_MINUTE`
 * overrides the budget.
 */
const defaultPacer = createPacer({
  limit: Number(process.env.ARTIST_MCP_ONENOTE_PER_MINUTE) || ONENOTE_PER_MINUTE,
});
export const paceOneNote: Pacer = defaultPacer;

/** Tie an access token to the user it belongs to, for the default pacer. */
export const bindPaceKey: BindPaceKey = defaultPacer.bind;
