/**
 * The commands that manage this machine's provider connections. Microsoft is
 * the working unit, so `connect` with no provider means Microsoft; Google is
 * opt-in.
 */

import { access } from 'node:fs/promises';
import { forgetGoogleWrites, forgetMicrosoftWrites } from './audit.js';
import { resolveRegistry, setLocalAgentRoot } from './agents.js';
import { ENTRY_NAME, configPath, readConfig } from './config.js';
import { parseGrants, type WriteCapability } from './grants.js';
import { WRITE_SCOPES, connect } from './oauth.js';
import { PROVIDERS } from './oauth.js';
import { expiryAtConnect, expiryNotice, expiryState } from './expiry.js';
import { type ProviderName, clearProvider, loadTokens, readProvider } from './tokens.js';

const PROVIDER_NAMES = Object.keys(PROVIDERS) as ProviderName[];

const parseProvider = (input: string | undefined): ProviderName => {
  if (input === undefined) return 'microsoft';
  if ((PROVIDER_NAMES as string[]).includes(input)) return input as ProviderName;
  throw new Error(`Unknown provider "${input}". Expected one of: ${PROVIDER_NAMES.join(', ')}.`);
};

/** What each provider is for, so the consent screen is not a surprise. */
const PURPOSE: Record<ProviderName, string> = {
  microsoft: 'OneNote pages — the working unit',
  google: 'Gmail and Calendar — supporting evidence only',
};

export const runConnect = async (input?: string): Promise<void> => {
  const provider = parseProvider(input);

  // Every grant, not Google's: `scopesFor` filters by provider.
  const grants = await installedGrants();
  const relevant = grants.filter((name) => WRITE_SCOPES[name]?.provider === provider);

  const expiresAt = await connect(provider, grants);

  console.log(`\n${PROVIDERS[provider].label} connected — ${PURPOSE[provider]}.`);
  if (relevant.length === 0) {
    console.log('Read-only. Nothing is ever written back to your account.');
  } else {
    // Named, because what Microsoft consent covered depends on which OneNote
    // grants are held.
    const canEdit = relevant.includes('onenote-edit');
    const microsoft = canEdit
      ? 'creating OneNote pages and changing the ones it created. It cannot ' +
        'touch a page you wrote or one another app created — Microsoft refuses ' +
        'those — and it never deletes a page. A change it makes to its own ' +
        'page overwrites what was there, and OneNote keeps no version: what it ' +
        'replaced is kept in this install\'s write log, and undo_write puts it back.'
      : 'creating OneNote pages. No page can be changed or deleted by this ' +
        'tool, including the ones it creates — the permission it holds cannot ' +
        'express that.';

    console.log(
      `This install was granted ${relevant.join(', ')}, so consent included ` +
        (provider === 'microsoft'
          ? microsoft
          : 'creating calendar events. Nothing else is ever written back: not ' +
            'mail, and no event is changed except by the reschedule you granted.'),
    );
  }

  // Said at the one moment the user is certainly reading.
  const lapses = expiryAtConnect(provider, expiresAt);
  if (lapses !== undefined) console.log(`\n${lapses}`);

  if (provider === 'microsoft' && (await readProvider('google')) === undefined) {
    console.log('\nTo add Gmail and Calendar as evidence: artist-mcp connect google');
  }
};

/** Reconnect whatever has lapsed, and do nothing when nothing has. */
export const runReconnect = async (): Promise<void> => {
  const { providers } = await loadTokens();
  const lapsed = PROVIDER_NAMES.filter((name) => {
    const entry = providers[name];
    return entry !== undefined && expiryState(entry).kind === 'lapsed';
  });

  if (lapsed.length === 0) {
    console.log('Nothing has lapsed. Run `artist-mcp status` to see what is connected.');
    // Not an error: "nothing to do" is the answer, and exiting non-zero would
    // make a scheduled check look like a failure every time it worked.
    return;
  }

  for (const provider of lapsed) {
    console.log(`\n${PROVIDERS[provider].label} lapsed — reconnecting.`);
    await runConnect(provider);
  }
};

/**
 * Removing the stored token does not revoke the grant at the provider; say so.
 */
export const runDisconnect = async (input?: string): Promise<void> => {
  const provider = parseProvider(input);
  const config = PROVIDERS[provider];

  // Before the connection check, so a log left by an older version is cleared
  // by running it again.
  const forgotten =
    provider === 'google' ? await forgetGoogleWrites() : await forgetMicrosoftWrites();
  if (forgotten > 0) {
    console.log(
      `Removed ${forgotten} ${provider === 'google' ? 'calendar' : 'OneNote'} ` +
        `${forgotten === 1 ? 'entry' : 'entries'} from this machine's write log.`,
    );
  }

  if ((await readProvider(provider)) === undefined) {
    console.log(`No ${config.label} connection on this machine. Nothing to do.`);
    return;
  }

  await clearProvider(provider);

  console.log(`Removed the ${config.label} connection from this machine.`);
  console.log(
    `The grant itself still exists in your ${config.label} account. To withdraw it ` +
      'entirely, remove this app there too.',
  );
};

/**
 * `--allow-writes <list>`, read from the entry `init` wrote, never from this
 * process's arguments: the grant belongs to the install.
 */
const recordedGrants = (args: unknown): WriteCapability[] => {
  if (!Array.isArray(args)) return [];
  const at = args.indexOf('--allow-writes');
  const value = at === -1 ? undefined : args[at + 1];
  if (typeof value !== 'string') return [];
  try {
    return parseGrants(value);
  } catch {
    // A malformed entry is reported by `status`; connecting with the read
    // scopes still works.
    return [];
  }
};

/**
 * What this install was granted, read from the Claude Desktop entry, not from
 * argv.
 */
const installedGrants = async (): Promise<WriteCapability[]> => {
  try {
    const config = await readConfig(configPath());
    const servers = (config.mcpServers ?? {}) as Record<string, { args?: unknown }>;
    return recordedGrants(servers[ENTRY_NAME]?.args);
  } catch {
    return [];
  }
};

const recordedWrites = (args: unknown): string => {
  if (!Array.isArray(args)) return 'none — this install can only read';
  const at = args.indexOf('--allow-writes');
  const value = at === -1 ? undefined : args[at + 1];
  if (typeof value !== 'string' || value.trim() === '') {
    return 'none — this install can only read';
  }
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');
};

/** `--agents <dir>`, read back out of the entry `init` wrote. */
const recordedAgentsDir = (args: unknown): string | undefined => {
  if (!Array.isArray(args)) return undefined;
  const at = args.indexOf('--agents');
  const value = at === -1 ? undefined : args[at + 1];
  return typeof value === 'string' && value !== '' ? value : undefined;
};

const isPresent = async (path: string): Promise<boolean> => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * Check what `init` wrote, not only what `connect` did: `init` records absolute
 * paths, and a moved checkout or playbook directory leaves an entry launching
 * nothing. Resolved through `resolveRegistry`, the same call the server loads
 * from.
 */
const describeInstall = async (): Promise<void> => {
  const path = configPath();

  let entry: { command?: unknown; args?: unknown } | undefined;
  try {
    const config = await readConfig(path);
    const servers = (config.mcpServers ?? {}) as Record<string, unknown>;
    entry = servers[ENTRY_NAME] as typeof entry;
  } catch (err) {
    // An unreadable config is not an absent one, and saying "not installed"
    // would send the user to re-run init against a file init will refuse too.
    console.log(`Install    config unreadable — ${err instanceof Error ? err.message : err}`);
    return;
  }

  if (entry === undefined) {
    console.log(`Install    no "${ENTRY_NAME}" entry in ${path}`);
    console.log('           Run: artist-mcp init');
    return;
  }

  // Which of the two an entry is cannot be told from inside a chat, and they
  // fail in the same way when crossed, so it leads the line.
  const args = Array.isArray(entry.args) ? entry.args : [];
  const local = entry.command !== 'npx';
  const build = local ? 'local build' : `published package (${args[1] ?? 'unversioned'})`;

  if (local) {
    const target = typeof args[0] === 'string' ? args[0] : undefined;
    if (target === undefined || !(await isPresent(target))) {
      console.log(`Install    ${build} — MISSING: ${target ?? 'no path recorded'}`);
      console.log('           The checkout has moved since init ran. Re-run: artist-mcp init --local');
      return;
    }
    console.log(`Install    ${build} — ${target}`);
  } else {
    console.log(`Install    ${build}`);
  }

  // Before the playbook lines, which return early. A grant that only printed on
  // some installs would be worse than not printing it at all.
  console.log(`Writes     ${recordedWrites(entry.args)}`);

  const agentsDir = recordedAgentsDir(entry.args);
  if (agentsDir === undefined) {
    console.log('Playbooks  the shipped, checksummed ones');
    return;
  }

  // A local pack that cannot be read is never reported as fine.
  try {
    setLocalAgentRoot(agentsDir);
    const { entries, localRoot } = await resolveRegistry();
    const mine = entries.filter((item) => item.source === 'local').length;
    console.log(`Playbooks  ${mine} of ${entries.length} from ${localRoot ?? agentsDir}`);
    if (mine === 0) {
      console.log('           That directory holds no playbooks — the shipped ones are in force.');
    }
  } catch (err) {
    // The resolver's own message already names the path and the command, so
    // repeating the advice here would only make a short report longer.
    console.log(`Playbooks  UNREADABLE: ${agentsDir}`);
    console.log(`           ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    setLocalAgentRoot(undefined);
  }
};

export const runStatus = async (): Promise<void> => {
  await describeInstall();

  const { providers } = await loadTokens();
  const connected = PROVIDER_NAMES.filter((name) => providers[name] !== undefined);

  if (connected.length === 0) {
    console.log('Nothing connected on this machine. Start with: artist-mcp connect');
    return;
  }

  let anyLapsed = false;

  for (const name of PROVIDER_NAMES) {
    const entry = providers[name];
    const label = PROVIDERS[name].label.padEnd(10);

    if (entry === undefined) {
      console.log(`${label} not connected`);
      continue;
    }

    console.log(`${label} connected ${entry.connectedAt.slice(0, 10)} — ${entry.scope}`);

    // Only when there is something to say.
    const notice = expiryNotice(name, entry);
    if (notice !== undefined) {
      console.log(`${' '.repeat(11)}${notice}`);
      if (expiryState(entry).kind === 'lapsed') anyLapsed = true;
    }
  }

  if (anyLapsed) {
    console.log('\nOr reconnect everything that lapsed at once: artist-mcp reconnect');
  }
};
