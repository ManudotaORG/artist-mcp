import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { OPERATIONS, type Operation } from "./dispatch.js";

/**
 * What each tool tells a client about itself, for the client's approval step:
 * the only gate a person stands behind, since a confirmation token is handed to
 * the model and echoed back by it. Derived from `OPERATIONS`, so this file
 * alone cannot mark a write as a read. Hints, not enforcement.
 */

/** Tools that read the playbook pack, not a provider. */
const PACK_READS = new Set(["list_agent_workflows", "load_agent_workflow"]);

/**
 * Writes that only add. Every other write can overwrite or remove, and is
 * marked destructive.
 */
const ADDITIVE = new Set<Operation>([
  "create_calendar_event",
  "create_onenote_page",
  "create_onenote_section",
]);

/**
 * Only what differs from the MCP defaults, plus `readOnlyHint` and
 * `destructiveHint` on every write: the tool list is paid on every request.
 */
const READ: ToolAnnotations = { readOnlyHint: true };

/**
 * An unknown tool is gated like a delete, not waved through as a read;
 * `tool-annotations.test.mjs` fails on it.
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
