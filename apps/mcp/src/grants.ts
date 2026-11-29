/**
 * Which writes an install may perform. Google has no insert-only Calendar
 * scope, so this file and the operation table, not the scopes, separate
 * creating from deleting. See 0001.
 */

/** Every grantable capability. An unknown name is refused, never ignored. */
export const WRITE_CAPABILITIES = {
  'calendar-create': 'add a single event to a Google Calendar',
  'calendar-delete':
    'remove a calendar event, after showing it to you first unless artist-mcp ' +
    'created it. With calendar-create it can also change an event, after ' +
    'showing you the change. Invitations from others and whole recurring ' +
    'series are refused, and nobody is emailed.',
  // `Notes.Create` cannot edit or delete any page (a 403 on both, verified), so
  // this boundary is the provider's.
  'onenote-create':
    'add a new page to a OneNote section. ' +
    'It cannot change or delete any page, including the ones it made.',
  // The same `Notes.Create` boundary: it can create a section, not rename or
  // delete one.
  'onenote-create-section':
    'add a new section to a OneNote notebook. ' +
    'It cannot rename or delete any section, including the ones it made.',
  // `Notes.ReadWrite.CreatedByApp`: Microsoft refuses pages this app did not
  // create (401 40003). One capability covers append and replace, because no
  // scope separates them.
  'onenote-edit':
    'add to or change a page that artist-mcp itself created, reporting each change ' +
    'with how to undo it. It cannot touch a page you wrote, and it never deletes a page.',
} as const;

export type WriteCapability = keyof typeof WRITE_CAPABILITIES;

export const isWriteCapability = (value: unknown): value is WriteCapability =>
  typeof value === 'string' && Object.keys(WRITE_CAPABILITIES).includes(value);

const KNOWN = Object.keys(WRITE_CAPABILITIES) as WriteCapability[];

/** Strict: an empty flag is refused rather than read as granting nothing. */
export const parseGrants = (raw: string | undefined): WriteCapability[] => {
  if (raw === undefined) return [];

  // Commas or whitespace: cmd.exe, which runs `npx` on Windows, splits a comma
  // into a space.
  const named = raw
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');

  if (named.length === 0) {
    throw new Error(
      `--allow-writes needs at least one capability. Available: ${KNOWN.join(', ')}.`,
    );
  }

  const unknown = named.filter((name) => !KNOWN.includes(name as WriteCapability));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown write capability: ${unknown.join(', ')}. Available: ${KNOWN.join(', ')}.`,
    );
  }

  return [...new Set(named as WriteCapability[])];
};

/**
 * A parameter, never module state: the hosted route serves many users from one
 * process. Gated at registration, because a tool that exists is one a model
 * will try.
 */
export const isGranted = (
  grants: readonly WriteCapability[],
  capability: WriteCapability,
): boolean => grants.includes(capability);

export const describeGrants = (grants: readonly WriteCapability[]): string => {
  if (grants.length === 0) {
    return 'Writes: none. This install can only read.';
  }
  const lines = grants.map((name) => `  - ${name}: ${WRITE_CAPABILITIES[name]}`);
  return `Writes granted to this install:\n${lines.join('\n')}`;
};
