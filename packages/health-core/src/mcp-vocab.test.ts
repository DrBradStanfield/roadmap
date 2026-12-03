import { describe, expect, it } from 'vitest';
import { isRefusalReason, MCP_KNOWLEDGE_TOOL_NAMES, MCP_REFUSAL_REASONS, MCP_TOOL_NAMES } from './mcp-vocab';
import { EVENT_REASONS, MCP_OAUTH_REASONS } from './product-events';

// US-32 AC29: the connector's counter words moved out of product-events.ts
// unchanged. These pins hold every word, in order, so a stored row's word
// still means what it meant before the move.
describe('US-32 — the MCP vocabulary module', () => {
  it('keeps the tool names word for word', () => {
    expect(MCP_TOOL_NAMES).toEqual(['read_record', 'get_plan', 'add_measurement', 'add_lab_values', 'correct_value', 'update_profile', 'report_feedback', 'import_documents', 'file_results']);
    expect(MCP_KNOWLEDGE_TOOL_NAMES).toEqual(['search_knowledge', 'get_article']);
  });

  it('keeps the refusal reasons word for word', () => {
    expect(MCP_REFUSAL_REASONS).toEqual([
      'unknown-metric', 'core-metric', 'invalid-value', 'unknown-unit', 'out-of-range', 'invalid-date', 'future-date',
      'slot-occupied', 'not-found', 'not-active', 'value-changed', 'malformed', 'too-old', 'allowance', 'confirm',
      'health-value', 'contact', 'no-record', 'import', 'other',
    ]);
  });

  it('is the list the event allow-list pairs with mcp_tool_call', () => {
    expect(EVENT_REASONS.mcp_tool_call).toBe(MCP_REFUSAL_REASONS);
    expect(EVENT_REASONS.mcp_authorize_refused).toBe(MCP_OAUTH_REASONS);
    expect(EVENT_REASONS.mcp_connect_failed).toBe(MCP_OAUTH_REASONS);
  });

  it('counts a word only when the list names it', () => {
    expect(isRefusalReason('health-value')).toBe(true);
    expect(isRefusalReason('redirect-uri')).toBe(false);
    expect(isRefusalReason(7)).toBe(false);
  });
});
