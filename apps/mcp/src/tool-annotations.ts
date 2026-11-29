import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { OPERATIONS, type Operation } from "./dispatch.js";

/**
 * What each tool tells a client about itself, so the client can decide what to
 * put in front of a person before it runs.
 *
 * Until this existed no tool said anything, and the MCP defaults for an
 * unannotated tool are "may write, may destroy": a client could not tell
 * `list_notes` from `delete_calendar_event`. The confirmation token a few of
 * the writes carry is a protocol between the model and itself — the model is
 * handed the token in the preview and echoes it back — so the only gate that a
 * person actually stands behind is the client's own approval step, and these
 * hints are what that step reads.
 *
 * Derived from `OPERATIONS` rather than listed tool by tool, so a read cannot
 * be marked as a write or the other way round by an edit to this file alone:
 * the effect is the one the dispatcher's boundary test already guards.
 * Hints, not enforcement — a client may ignore them, and nothing here changes
 * what a tool can do.
 */

/** Tools that read the playbook pack, not a provider. */
const PACK_READS = new Set(["list_agent_workflows", "load_agent_workflow"]);

/**
 * Writes that only add: a new event, page or section, and nothing the musician
 * had is changed or removed. Every other write can overwrite or take away —
 * a replace on a page, an edit or a delete of an event, a reschedule (which
 * deletes the original), an undo — and is marked destructive.
 */
const ADDITIVE = new Set<Operation>([
  "create_calendar_event",
  "create_onenote_page",
  "create_onenote_section",
]);

/**
 * Only what differs from the MCP defaults (not read-only, destructive, not
 * idempotent, open world), plus `readOnlyHint` and `destructiveHint` on every
 * write, since those two are what an approval step looks at. The tool list is
 * paid on every request; the full set of four on all 23 tools cost about 2,400
 * characters a request, most of it restating defaults.
 */
const READ: ToolAnnotations = { readOnlyHint: true };

/**
 * What an unknown tool is described as: the MCP default made explicit, so a
 * tool added without a decision here is gated as hard as a delete rather than
 * waved through as a read. `tool-annotations.test.mjs` fails on any such tool.
 */
export const UNCLASSIFIED: ToolAnnotations = { readOnlyHint: false, destructiveHint: true };

export const isClassified = (name: string): boolean =>
  PACK_READS.has(name) || Object.hasOwn(OPERATIONS, name);

export const annotationsFor = (name: string): ToolAnnotations => {
  if (PACK_READS.has(name)) return { ...READ, openWorldHint: false };
  if (!Object.hasOwn(OPERATIONS, name)) return UNCLASSIFIED;

  const op = name as Operation;
  if (OPERATIONS[op].effect === "read") return READ;
  return { readOnlyHint: false, destructiveHint: !ADDITIVE.has(op) };
};
