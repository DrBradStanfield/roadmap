/**
 * The hosted connector's closed words: its tool names and why a refused call
 * was refused (US-32), split out of product-events.ts. Like the OAuth words in
 * mcp-oauth-events.ts, this file imports nothing.
 */

/**
 * The hosted connector's tool names, as a counter may name them. They live in
 * this leaf, not in `mcp-tools.ts`: the events layer must not drag the tool
 * layer (and the whole clinical engine under it) into a server route. A test
 * in mcp-tools.test.ts asserts the two lists are the same.
 */
export const MCP_TOOL_NAMES = [
  'read_record',
  'get_plan',
  'add_measurement',
  'add_lab_values',
  'correct_value',
  'update_profile',
  'report_feedback',
  'import_documents',
  'file_results',
] as const;

/** The hosted server's knowledge tools (US-41 AC12), counted only while their switch is on. Not in `MCP_TOOLS`. */
export const MCP_KNOWLEDGE_TOOL_NAMES = ['search_knowledge', 'get_article'] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number] | (typeof MCP_KNOWLEDGE_TOOL_NAMES)[number];

/**
 * Why a refused call was refused (US-32 AC29). Closed, so a counter can never
 * become a log: no value, date, row id, unit or file name can reach it, and an
 * unrecognised word is dropped rather than passed through.
 *
 * The first eleven are the record layer's own `EditRejectionReason`, which
 * already decides them and until now threw them away. `mcp-tools.ts` holds a
 * typed rejection conversion that keeps the two in step. The rest are the tool layer's
 * and the hosted surface's own refusals. This file imports nothing, so the
 * eleven are written out rather than derived.
 */
export const MCP_REFUSAL_REASONS = [
  'unknown-metric',
  'core-metric',
  'invalid-value',
  'unknown-unit',
  'out-of-range',
  'invalid-date',
  'future-date',
  'slot-occupied',
  'not-found',
  'not-active',
  'value-changed',
  /** Arguments that did not fit the tool's schema. */
  'malformed',
  /** A correction older than the 90-day rule. */
  'too-old',
  /** The connection's hourly write allowance is spent. */
  'allowance',
  /** A two-phase confirm that was missing, early, replayed or from elsewhere. */
  'confirm',
  /** A report carrying something that reads as a health value. */
  'health-value',
  /** A report carrying an email address, a phone number or a link with a query string. */
  'contact',
  /** No record, or one this version cannot read. */
  'no-record',
  /** An import refusal, whose own reason is on the `mcp_import` row. */
  'import',
  /** Refused for a reason this vocabulary does not name yet. */
  'other',
] as const;

export type McpRefusalReason = (typeof MCP_REFUSAL_REASONS)[number];

/** A word only counts if the vocabulary above names it. */
export function isRefusalReason(value: unknown): value is McpRefusalReason {
  return typeof value === 'string' && (MCP_REFUSAL_REASONS as readonly string[]).includes(value);
}
