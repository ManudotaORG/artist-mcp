/**
 * Module hooks that let a test load `apps/web` server code directly: `@/x`
 * resolves to `apps/web/src/x.ts`, `server-only` to nothing, and the
 * service-role client to `fake-supabase-admin.mjs`, an in-memory stand-in a
 * test seeds through `globalThis.__fakeSupabase`.
 *
 * Registered with `module.register` from the test that needs it. With
 * `data: { stubOAuth: true }`, the package's `postToken` is replaced by
 * `fake-oauth.mjs`, which answers from `globalThis.__fakeExchange`.
 */

const SRC = new URL('../../apps/web/src/', import.meta.url);
const FAKE_ADMIN = new URL('./fake-supabase-admin.mjs', import.meta.url).href;
const FAKE_OAUTH = new URL('./fake-oauth.mjs', import.meta.url).href;
const EMPTY = 'data:text/javascript,export {};';

let stubOAuth = false;
export const initialize = (data) => {
  stubOAuth = Boolean(data?.stubOAuth);
};

export const resolve = async (specifier, context, next) => {
  if (specifier === 'server-only') return { url: EMPTY, shortCircuit: true };
  if (specifier === '@/lib/supabase/admin') return { url: FAKE_ADMIN, shortCircuit: true };
  if (specifier === '@manudota/artist-mcp/oauth') {
    // The fake re-exports the real module, found as apps/web finds it.
    if (context.parentURL === FAKE_OAUTH) return next(specifier, { ...context, parentURL: SRC.href });
    if (stubOAuth) return { url: FAKE_OAUTH, shortCircuit: true };
  }
  if (specifier.startsWith('@/')) {
    return { url: new URL(`${specifier.slice(2)}.ts`, SRC).href, shortCircuit: true };
  }
  return next(specifier, context);
};
