/**
 * An in-memory stand-in for the service-role client, covering only what the
 * OAuth token route and `userForRequest` ask of it. The SQL functions are
 * modelled on what they do in `supabase/migrations`: each matches a row by
 * exactly the hash it is given, which is why the hashing that keeps a forged
 * row out lives in Node and is what the tests drive.
 *
 * Every hash a function receives is recorded in `asked`, so a test can show the
 * app never looked a credential up in its legacy form.
 *
 * For sealing (0024 A and C): connections hold base64 as the `*_stored`
 * functions return it, and a "legacy" value is base64 of `pgp:` and the
 * plaintext, which `legacy_open` alone opens and records in `legacyOpened`.
 */

const state = () => {
  globalThis.__fakeSupabase ??= { clients: [], codes: [], tokens: [], asked: [] };
  const db = globalThis.__fakeSupabase;
  db.connections ??= [];
  db.audit ??= [];
  db.legacyOpened ??= [];
  return globalThis.__fakeSupabase;
};

const one = (data) => ({ data, error: null });

const connection = (db, p) =>
  db.connections.find((c) => c.user_id === p.p_user_id && c.provider === p.p_provider);

const rpcs = {
  connection_stored: (db, p) => {
    const c = connection(db, p);
    return one(c ? [{ refresh_token: c.refresh_token, access_token: c.access_token }] : []);
  },
  try_lock_refresh: (db, p) => {
    const c = connection(db, p);
    if (!c || c.locked) return one(false);
    c.locked = true;
    return one(true);
  },
  release_refresh_lock: (db, p) => {
    const c = connection(db, p);
    if (c) c.locked = false;
    return one(null);
  },
  reseal_connection: (db, p) => {
    const c = connection(db, p);
    if (!c || c.refresh_token !== p.p_expected) return one(false);
    c.refresh_token = p.p_refresh_token;
    return one(true);
  },
  store_refreshed_sealed: (db, p) => {
    const c = connection(db, p);
    if (c) {
      c.access_token = p.p_access_token;
      if (p.p_refresh_token !== null) c.refresh_token = p.p_refresh_token;
      c.locked = false;
    }
    return one(null);
  },
  legacy_open: (db, { p_value }) => {
    const text = Buffer.from(p_value, 'base64').toString('utf8');
    if (!text.startsWith('pgp:')) return { data: null, error: { code: '39000', message: 'Wrong key or corrupt data' } };
    db.legacyOpened.push(p_value);
    return one(text.slice(4));
  },
  record_write: (db, p) => {
    db.audit.push({
      at: new Date(Date.now() + db.audit.length).toISOString(),
      user_id: p.p_user_id,
      operation: p.p_operation,
      summary: p.p_summary,
      target: p.p_target,
      source_page: p.p_source_page,
      pre_image: p.p_pre_image,
      write_id: p.p_write_id,
      status: p.p_status,
      wrote: p.p_wrote,
    });
    return one(null);
  },
  writes_for: (db, p) =>
    one(
      db.audit
        .filter((r) => r.user_id === p.p_user_id && (!p.p_write_id || r.write_id === p.p_write_id))
        .toReversed()
        .map(({ user_id: _u, ...row }) => row),
    ),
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
    // A promise with `abortSignal`, as supabase-js's builder has.
    rpc: (name, params) => {
      const fn = rpcs[name];
      if (!fn) throw new Error(`fake: no function ${name}`);
      const result = Promise.resolve().then(() => fn(db, params));
      result.abortSignal = () => result;
      return result;
    },
    from: (name) => table(db, name),
  };
};
