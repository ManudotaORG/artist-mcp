/**
 * An in-memory stand-in for the service-role client, covering only what the
 * OAuth token route and `userForRequest` ask of it. The SQL functions are
 * modelled on what they do in `supabase/migrations`: each matches a row by
 * exactly the hash it is given, which is why the hashing that keeps a forged
 * row out lives in Node and is what the tests drive.
 *
 * Every hash a function receives is recorded in `asked`, so a test can show the
 * app never looked a credential up in its legacy form.
 */

const state = () => {
  globalThis.__fakeSupabase ??= { clients: [], codes: [], tokens: [], asked: [] };
  return globalThis.__fakeSupabase;
};

const one = (data) => ({ data, error: null });

const rpcs = {
  resolve_oauth_token: (db, { p_token_hash }) => {
    db.asked.push(p_token_hash);
    const row = db.tokens.find((t) => t.token_hash === p_token_hash && t.expires_at > Date.now());
    return one(row ? row.user_id : null);
  },
  redeem_oauth_code: (db, { p_code_hash, p_client_id }) => {
    db.asked.push(p_code_hash);
    const row = db.codes.find(
      (c) => c.code_hash === p_code_hash && c.client_id === p_client_id && !c.redeemed,
    );
    if (!row) return one([]);
    row.redeemed = true;
    return one([row]);
  },
  issue_from_code: (db, p) => {
    db.tokens.push({
      token_hash: p.p_token_hash,
      refresh_hash: p.p_refresh_hash,
      client_id: p.p_client_id,
      user_id: p.p_user_id,
      expires_at: Date.parse(p.p_access_expires_at),
    });
    return one(null);
  },
  rotate_oauth_refresh: (db, p) => {
    db.asked.push(p.p_refresh_hash);
    const row = db.tokens.find(
      (t) => t.refresh_hash === p.p_refresh_hash && t.client_id === p.p_client_id,
    );
    if (!row) return one([{ outcome: 'invalid', grant_user_id: null }]);
    Object.assign(row, {
      token_hash: p.p_token_hash,
      refresh_hash: p.p_new_refresh_hash,
      expires_at: Date.parse(p.p_access_expires_at),
    });
    return one([{ outcome: 'rotated', grant_user_id: row.user_id }]);
  },
};

/** `from(table)`: the client lookup and the secret rehash in `clientOk`. */
const table = (db, name) => {
  if (name !== 'oauth_clients') throw new Error(`fake: no table ${name}`);
  return {
    select: () => ({
      eq: (_col, value) => ({
        maybeSingle: async () => one(db.clients.find((c) => c.client_id === value) ?? null),
      }),
    }),
    update: (values) => ({
      eq: async (_col, value) => {
        const row = db.clients.find((c) => c.client_id === value);
        if (row) Object.assign(row, values);
        return one(null);
      },
    }),
  };
};

export const supabaseAdmin = () => {
  const db = state();
  return {
    rpc: async (name, params) => {
      const fn = rpcs[name];
      if (!fn) throw new Error(`fake: no function ${name}`);
      return fn(db, params);
    },
    from: (name) => table(db, name),
  };
};
