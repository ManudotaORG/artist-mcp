import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OPERATIONS } from '../dist/dispatch.js';
import { WRITE_CAPABILITIES } from '../dist/grants.js';
import { createServer } from '../dist/server.js';
import { UNCLASSIFIED, annotationsFor, isClassified } from '../dist/tool-annotations.js';

/**
 * No tool said whether it reads, adds or destroys, so a client deciding what to
 * put in front of a person saw `list_notes` and `delete_calendar_event` alike.
 * These pin what each tool says against the effect the dispatcher's operation
 * table records, at full grants so every write tool is registered.
 */

const allTools = async () =>
  (await createServer(async () => ({}), Object.keys(WRITE_CAPABILITIES)))._registeredTools;

test('every registered tool is classified, and carries the annotations for it', async () => {
  const tools = await allTools();
  assert.ok(Object.keys(tools).length >= 20, 'expected the full tool list at full grants');
  for (const [name, tool] of Object.entries(tools)) {
    assert.ok(isClassified(name), `${name} has no entry: add it to OPERATIONS or the pack reads`);
    assert.deepEqual(tool.annotations, annotationsFor(name), `${name} was registered without its annotations`);
  }
});

test('a read says it is read-only, and a write never does', async () => {
  for (const name of Object.keys(await allTools())) {
    const effect = OPERATIONS[name]?.effect ?? 'read';
    assert.equal(annotationsFor(name).readOnlyHint, effect === 'read', name);
  }
});

test('only the writes that add are marked non-destructive', async () => {
  const additive = Object.keys(await allTools())
    .filter((name) => OPERATIONS[name]?.effect === 'write')
    .filter((name) => annotationsFor(name).destructiveHint === false)
    .sort();
  assert.deepEqual(additive, ['create_calendar_event', 'create_onenote_page', 'create_onenote_section']);

  for (const name of ['delete_calendar_event', 'edit_calendar_event', 'reschedule_calendar_event', 'edit_onenote_page', 'undo_write']) {
    assert.equal(annotationsFor(name).destructiveHint, true, name);
  }
});

test('an unknown tool is described as a destructive write, not as a read', () => {
  assert.deepEqual(annotationsFor('some_future_tool'), UNCLASSIFIED);
  assert.equal(UNCLASSIFIED.readOnlyHint, false);
  assert.equal(UNCLASSIFIED.destructiveHint, true);
});

test('the playbook tools touch no provider', () => {
  for (const name of ['list_agent_workflows', 'load_agent_workflow']) {
    assert.equal(annotationsFor(name).readOnlyHint, true);
    assert.equal(annotationsFor(name).openWorldHint, false);
  }
});

test('the annotations reach a client in tools/list', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const server = await createServer(async () => ({}), Object.keys(WRITE_CAPABILITIES));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  try {
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    assert.equal(byName.list_notes.readOnlyHint, true);
    assert.equal(byName.delete_calendar_event.destructiveHint, true);
    assert.equal(byName.create_onenote_page.destructiveHint, false);
  } finally {
    await client.close();
  }
});
