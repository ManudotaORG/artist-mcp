/**
 * Module hooks that let a test load `apps/web` server code directly: `@/x`
 * resolves to `apps/web/src/x.ts`, `server-only` to nothing, and the
 * service-role client to `fake-supabase-admin.mjs`, an in-memory stand-in a
 * test seeds through `globalThis.__fakeSupabase`.
 *
 * Registered with `module.register` from the test that needs it.
 */

const SRC = new URL('../../apps/web/src/', import.meta.url);
const FAKE_ADMIN = new URL('./fake-supabase-admin.mjs', import.meta.url).href;
const EMPTY = 'data:text/javascript,export {};';

export const resolve = async (specifier, context, next) => {
  if (specifier === 'server-only') return { url: EMPTY, shortCircuit: true };
  if (specifier === '@/lib/supabase/admin') return { url: FAKE_ADMIN, shortCircuit: true };
  if (specifier.startsWith('@/')) {
    return { url: new URL(`${specifier.slice(2)}.ts`, SRC).href, shortCircuit: true };
  }
  return next(specifier, context);
};
