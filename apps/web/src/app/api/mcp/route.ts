/**
 * The hosted MCP endpoint, Streamable HTTP. Every request is one named user's,
 * resolved from the credential it presents, and the dispatcher is built per
 * request around that user; there is no default account.
 */

import { join } from 'node:path';
import { getSiteUrl } from '@/lib/siteUrl';
import { createServer } from '@manudota/artist-mcp/server';
import { hostedTokens } from '@/lib/hosted-tokens';
import { userForRequest } from '@/lib/mcp-auth';
import { writeGrantsFor } from '@/lib/write-grants';
import { hostedAudit, hostedWriteLog } from '@/lib/write-audit';
import { dispatchWith } from '@manudota/artist-mcp/dispatch';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';

/**
 * Where next.config traced the playbook pack in, unless the environment says
 * otherwise.
 */
process.env.ARTIST_MCP_PACK_ROOT ??= join(process.cwd(), '..', 'mcp', 'agent-pack');

/**
 * The vendored pack (`vendor/artist-pack`), the same for every caller: pack
 * resolution is process-wide. A directory that cannot be read throws rather
 * than serving the bundle; `vendored-pack.test.mjs` keeps a packaging slip from
 * reaching a deploy.
 */
process.env.ARTIST_MCP_AGENTS_DIR ??= join(process.cwd(), '..', '..', 'vendor', 'artist-pack');

/**
 * Replace the bundled pack, so the vendored directory is the whole answer and
 * no bundled rule stays in force by accident.
 */
process.env.ARTIST_MCP_PACK_MODE ??= 'replace';

// The tools reach the network and pdf.js needs the Node runtime.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const READ_BUDGET_MS = 52_000;

/**
 * Stateless, one transport per request: on Vercel the next call may land on
 * another instance.
 */
const unauthorized = () =>
  new Response(JSON.stringify({ error: 'A connection key is required.' }), {
    status: 401,
    headers: {
      'content-type': 'application/json',
      // The pointer a client follows to discover where to sign in; without it
      // the 401 is a dead end.
      'www-authenticate': `Bearer realm="artist-mcp", resource_metadata="${getSiteUrl()}/.well-known/oauth-protected-resource"`,
    },
  });

const handle = async (request: Request): Promise<Response> => {
  const userId = await userForRequest(request);
  // Before the transport, so an unauthenticated caller learns nothing about the
  // server.
  if (userId === null) return unauthorized();

  // Read per request and passed in, never held between requests.
  const server = await createServer(
    // paceKey: OneNote's limit is per user. budgetMs: reads near maxDuration
    // are reported as out of time rather than ended with a bare 504. readLog:
    // this user's own write log.
    dispatchWith(hostedTokens(userId), hostedAudit(userId), {
      paceKey: userId,
      budgetMs: READ_BUDGET_MS,
      readLog: hostedWriteLog(userId),
    }),
    await writeGrantsFor(userId),
  );

  const transport = new WebStandardStreamableHTTPServerTransport({
    // Undefined disables session management. Not an oversight — see above.
    sessionIdGenerator: undefined,
    // Vercel buffers streamed responses, so SSE buys nothing here.
    enableJsonResponse: true,
  });

  await server.connect(transport);

  try {
    return await transport.handleRequest(request);
  } finally {
    // The server does not outlive the call that created it.
    await transport.close();
  }
};

export { handle as GET, handle as POST, handle as DELETE };
