
// Keep this file import-free so the events layer never pulls the clinical engine into a server route.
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

export const MCP_KNOWLEDGE_TOOL_NAMES = ['search_knowledge', 'get_article'] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number] | (typeof MCP_KNOWLEDGE_TOOL_NAMES)[number];

// Drop unknown words so a counter cannot become a log.
// Never include a value, date, row id, unit or file name.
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
  'malformed',
  // A correction older than the 90-day limit.
  'too-old',
  // The connection's hourly write allowance is spent.
  'allowance',
  // A confirmation that was missing, early, replayed or from another connection.
  'confirm',
  // A report carrying something that reads as a health value.
  'health-value',
  // A report carrying an email address, phone number or link with a query string.
  'contact',
  // No record, or one this version cannot read.
  'no-record',
  // The specific refusal reason is on the `mcp_import` row.
  'import',
  'other',
] as const;

export type McpRefusalReason = (typeof MCP_REFUSAL_REASONS)[number];

export function isRefusalReason(value: unknown): value is McpRefusalReason {
  return typeof value === 'string' && (MCP_REFUSAL_REASONS as readonly string[]).includes(value);
}
