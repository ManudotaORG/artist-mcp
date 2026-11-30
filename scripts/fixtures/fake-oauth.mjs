/**
 * The package's OAuth module with `postToken` replaced: each exchange is
 * recorded in `globalThis.__fakeExchange.seen` and answered with its
 * `reply`. Everything else is the real module.
 */
export * from '@manudota/artist-mcp/oauth';

export const postToken = async (_config, params) => {
  const fake = globalThis.__fakeExchange;
  fake.seen.push(params.refresh_token);
  return fake.reply;
};
